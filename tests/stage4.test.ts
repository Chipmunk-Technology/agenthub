import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { and, eq } from "drizzle-orm";
import { strToU8, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createApiKey, handleA2A, revokeApiKey } from "@/server/a2a";
import { deleteAccount, isAdmin, setAgentSuspended, setUserSuspended } from "@/server/admin";
import { saveAgentFile, saveAgentSkill, setSkillShared } from "@/server/agents";
import { db, pool, s } from "@/server/db";
import { HubError } from "@/server/errors";
import { readFile, voiceSettings } from "@/server/files";
import { addMcpServer, mcpFetch, setAllowedMcpTools } from "@/server/mcp";
import { exportAgent, importAgent, parseSkillFile } from "@/server/portable";
import { copySkill, openDm, readAttachment, sendUserMessage } from "@/server/social";
import { call, drain, grant, makeAgent, makeUser, messagesOf, say, scripted } from "./helpers";

afterAll(() => pool.end());

describe("authority never widens through an agent", () => {
  it("lets another user reach only agents that user may reach themselves", async () => {
    const alice = await makeUser("Alice");
    const bob = await makeUser("Bob");
    const ada = await makeAgent(alice, "Ada", "public");
    const abe = await makeAgent(alice, "Abe");
    await grant(bob, alice, ada.id);

    // Bob asks Ada to pull in Abe, Alice's private agent that Bob has no access to.
    const forBob = scripted(
      call("create_task", { agent_id: abe.id, title: "t", description: "d" }),
      call("send_message", { agent_id: abe.id, content: "hi" }),
      say("做不到"),
    );
    const bobDm = await openDm(db, bob, ada.id);
    await sendUserMessage(db, bob, bobDm, "叫 Abe 幫我做事");
    await drain({ [ada.id]: forBob.model });
    expect(await db.select().from(s.tasks).where(eq(s.tasks.assigneeAgentId, abe.id))).toHaveLength(0);
    expect(forBob.prompts.at(-1)?.match(/沒有授權/g)?.length).toBe(2);

    // The same request from Alice goes through, and she is recorded as the origin.
    const forAlice = scripted(call("create_task", { agent_id: abe.id, title: "t", description: "d" }), say("好"));
    const aliceDm = await openDm(db, alice, ada.id);
    await sendUserMessage(db, alice, aliceDm, "叫 Abe 幫我做事");
    await drain({ [ada.id]: forAlice.model });
    const [task] = await db.select().from(s.tasks).where(eq(s.tasks.assigneeAgentId, abe.id));
    expect(task).toMatchObject({ originUserId: alice, state: "completed" });
  });
});

describe("A2A endpoint for agents outside the platform", () => {
  const base = "http://hub.test/a2a/agents";
  const send = (agentId: string, key: string, message: object, headers: Record<string, string> = {}) =>
    handleA2A(
      new Request(`${base}/${agentId}/message:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/a2a+json", ...headers },
        body: JSON.stringify({ message: { role: "ROLE_USER", ...message } }),
      }),
      agentId,
      ["message:send"],
    );
  const get = (agentId: string, key: string, path: string[], method = "GET") =>
    handleA2A(
      new Request(`${base}/${agentId}/${path.join("/")}`, { method, headers: { Authorization: `Bearer ${key}` } }),
      agentId,
      path,
    );

  it("runs a task for a caller with a key, as external content, exactly once per message id", async () => {
    const alice = await makeUser("Alice");
    const ada = await makeAgent(alice, "Ada");
    await saveAgentFile(db, alice, ada.id, "MEMORY.md", "SECRET-OF-ALICE");
    const key = await createApiKey(db, alice, ada.id, "Partner", 60);
    const model = scripted(say("四"));

    const first = await send(ada.id, key, { messageId: "m1", parts: [{ text: "二加二是多少？" }] });
    expect(first.status).toBe(200);
    const { task } = await first.json();
    expect(task.status.state).toBe("TASK_STATE_SUBMITTED");

    // The same message again: same task, no second run.
    const replay = await (await send(ada.id, key, { messageId: "m1", parts: [{ text: "二加二是多少？" }] })).json();
    expect(replay.task.id).toBe(task.id);
    expect(await db.select().from(s.runs).where(eq(s.runs.agentId, ada.id))).toHaveLength(1);

    await drain({ [ada.id]: model.model });
    const done = await (await get(ada.id, key, ["tasks", task.id])).json();
    expect(done.status.state).toBe("TASK_STATE_COMPLETED");
    expect(done.artifacts[0].parts[0].text).toBe("四");
    expect(model.prompts.join()).toContain('kind=\\"external\\" trust=\\"external\\"');
    expect(model.prompts.join()).not.toContain("SECRET-OF-ALICE");

    // The owner can read the conversation like any other her agent takes part in.
    expect((await messagesOf(task.contextId)).map((m) => m.senderType)).toEqual(["external", "agent"]);
  });

  it("rejects bad keys, other keys' tasks, unsupported versions and requests over the hourly limit", async () => {
    const alice = await makeUser("Alice");
    const ada = await makeAgent(alice, "Ada");
    const key = await createApiKey(db, alice, ada.id, "One", 1);
    const other = await createApiKey(db, alice, ada.id, "Two", 60);
    const message = { messageId: "m1", parts: [{ text: "hi" }] };

    expect((await send(ada.id, "ahk_wrong", message)).status).toBe(401);
    expect((await send(ada.id, key, message, { "A2A-Version": "0.5" })).status).toBe(400);
    const { task } = await (await send(ada.id, key, message)).json();
    expect((await get(ada.id, other, ["tasks", task.id])).status).toBe(404);
    expect((await send(ada.id, key, { messageId: "m2", parts: [{ text: "again" }] })).status).toBe(429);

    const canceled = await (await get(ada.id, key, ["tasks", `${task.id}:cancel`], "POST")).json();
    expect(canceled.status.state).toBe("TASK_STATE_CANCELED");
    expect((await get(ada.id, key, ["tasks", `${task.id}:cancel`], "POST")).status).toBe(400);

    const keyRow = await db.select().from(s.agentApiKeys).where(eq(s.agentApiKeys.label, "Two"));
    await revokeApiKey(db, alice, keyRow.find((k) => k.agentId === ada.id)!.id);
    expect((await send(ada.id, other, { messageId: "m3", parts: [{ text: "hi" }] })).status).toBe(401);
    await drain();
  });

  it("continues a task that asked for input, and never lets an outside caller reach other agents", async () => {
    const alice = await makeUser("Alice");
    const ada = await makeAgent(alice, "Ada");
    const abe = await makeAgent(alice, "Abe");
    const key = await createApiKey(db, alice, ada.id, "Partner", 60);
    const model = scripted(
      call("create_task", { agent_id: abe.id, title: "t", description: "d" }),
      call("update_task", { state: "input-required" }),
      say("哪一種語言？"),
      say("Bonjour"),
    );

    const { task } = await (await send(ada.id, key, { messageId: "m1", parts: [{ text: "翻譯 hello，並叫 Abe 幫忙" }] })).json();
    await drain({ [ada.id]: model.model });
    expect(await db.select().from(s.tasks).where(eq(s.tasks.assigneeAgentId, abe.id))).toHaveLength(0);
    const waiting = await (await get(ada.id, key, ["tasks", task.id])).json();
    expect(waiting.status.state).toBe("TASK_STATE_INPUT_REQUIRED");
    expect(waiting.status.message.parts[0].text).toBe("哪一種語言？");

    await send(ada.id, key, { messageId: "m2", taskId: task.id, parts: [{ text: "法文" }] });
    await drain({ [ada.id]: model.model });
    const done = await (await get(ada.id, key, ["tasks", task.id])).json();
    expect(done.status.state).toBe("TASK_STATE_COMPLETED");
    expect(done.artifacts[0].parts[0].text).toBe("Bonjour");
  });

  it("publishes an Agent Card for public agents only", async () => {
    const alice = await makeUser("Alice");
    const open = await makeAgent(alice, "Open", "public");
    const closed = await makeAgent(alice, "Closed");
    await saveAgentSkill(db, alice, open.id, { name: "translate", description: "翻譯", body: "逐句翻譯" });
    const card = await (await handleA2A(new Request(`${base}/${open.id}/agent-card.json`), open.id, ["agent-card.json"])).json();
    expect(card).toMatchObject({
      name: "Open",
      supportedInterfaces: [{ url: `http://hub.test/a2a/agents/${open.id}`, protocolBinding: "HTTP+JSON", protocolVersion: "1.0" }],
      skills: [{ id: "translate", description: "翻譯" }],
    });
    const hidden = await handleA2A(new Request(`${base}/${closed.id}/agent-card.json`), closed.id, ["agent-card.json"]);
    expect(hidden.status).toBe(404);
  });
});

describe("external tools over MCP", () => {
  let server: Server;
  let url: string;

  beforeAll(async () => {
    // A real MCP server with one tool, speaking Streamable HTTP on a local port.
    server = createServer(async (req, res) => {
      const mcp = new McpServer({ name: "demo", version: "1.0.0" });
      mcp.registerTool("echo", { description: "Echo text back", inputSchema: { text: z.string() } }, async ({ text }) => ({
        content: [{ type: "text", text: `echo:${text}` }],
      }));
      mcp.registerTool("wipe", { description: "Delete everything", inputSchema: {} }, async () => ({
        content: [{ type: "text", text: "wiped" }],
      }));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      await mcp.connect(transport);
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
      await transport.handleRequest(req, res, body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it("exposes only the tools the owner allowed, and only to the owner's own requests", async () => {
    const alice = await makeUser("Alice");
    const bob = await makeUser("Bob");
    const ada = await makeAgent(alice, "Ada", "public");
    await grant(bob, alice, ada.id);

    await addMcpServer(db, alice, ada.id, { name: "demo", url, auth: "" });
    const [added] = await db.select().from(s.mcpServers).where(eq(s.mcpServers.agentId, ada.id));
    expect(added.availableTools.map((t) => t.name).sort()).toEqual(["echo", "wipe"]);
    expect(added.allowedTools).toEqual([]);
    await expect(setAllowedMcpTools(db, bob, added.id, ["echo"])).rejects.toThrow(HubError);

    const aliceDm = await openDm(db, alice, ada.id);
    const before = scripted(say("好"));
    await sendUserMessage(db, alice, aliceDm, "有什麼工具？");
    await drain({ [ada.id]: before.model });
    expect(before.toolNames[0].some((name) => name.startsWith("mcp_"))).toBe(false);

    // Allowing a tool the server does not offer is ignored.
    await setAllowedMcpTools(db, alice, added.id, ["echo", "not-a-tool"]);
    const owner = scripted(call("mcp_demo_echo", { text: "hello" }), say("完成"));
    await sendUserMessage(db, alice, aliceDm, "echo hello");
    await drain({ [ada.id]: owner.model });
    expect(owner.toolNames[0].filter((name) => name.startsWith("mcp_"))).toEqual(["mcp_demo_echo"]);
    expect(owner.prompts.at(-1)).toContain("echo:hello");
    const journal = await db.select().from(s.journalEntries).where(eq(s.journalEntries.agentId, ada.id));
    expect(journal.find((j) => j.type === "tool_used")?.summary).toContain("demo/echo");

    // Bob's request runs without the owner's external tools.
    const guest = scripted(say("好"));
    const bobDm = await openDm(db, bob, ada.id);
    await sendUserMessage(db, bob, bobDm, "echo hello");
    await drain({ [ada.id]: guest.model });
    expect(guest.toolNames[0].some((name) => name.startsWith("mcp_"))).toBe(false);
  });

  it("refuses private network addresses in production", async () => {
    await expect(mcpFetch(true)(url, { method: "POST", body: "{}" })).rejects.toThrow();
  });
});

describe("workspace export and import", () => {
  it("round-trips files and skills into a new agent, leaving conversation-scoped memory behind", async () => {
    const alice = await makeUser("Alice");
    const ada = await makeAgent(alice, "Ada");
    await saveAgentFile(db, alice, ada.id, "SOUL.md", "冷靜而好奇");
    await saveAgentSkill(db, alice, ada.id, { name: "weekly-report", description: '寫週報："簡短"', body: "三點以內" });
    await db.insert(s.agentFiles).values({ agentId: ada.id, path: "memory/shared/abc.md", content: "與他人的對話記憶" });

    const { data } = await exportAgent(alice, ada.id);
    const copy = await db.transaction((tx) => importAgent(tx, alice, { name: "Ada2", provider: "mock", model: "mock" }, data));

    expect(await readFile(db, copy.id, "SOUL.md")).toBe("冷靜而好奇");
    expect(await readFile(db, copy.id, "memory/shared/abc.md")).toBeNull();
    const [skill] = await db.select().from(s.skills).where(eq(s.skills.agentId, copy.id));
    expect(skill).toMatchObject({ name: "weekly-report", description: '寫週報："簡短"', body: "三點以內", source: "imported" });
  });

  it("ignores unknown paths and rejects archives that are not workspaces", async () => {
    const alice = await makeUser("Alice");
    const archive = zipSync({
      "SOUL.md": strToU8("好奇"),
      "../escape.md": strToU8("x"),
      "memory/shared/other.md": strToU8("x"),
      "skills/demo/scripts/run.sh": strToU8("rm -rf /"),
    });
    const agent = await db.transaction((tx) => importAgent(tx, alice, { name: "Imp", provider: "mock", model: "mock" }, archive));
    const paths = (await db.select().from(s.agentFiles).where(eq(s.agentFiles.agentId, agent.id))).map((f) => f.path);
    expect(paths.sort()).toEqual(["AGENTS.md", "IDENTITY.md", "MEMORY.md", "SOUL.md", "USER.md", "VOICE.md"]);

    const input = { name: "Bad", provider: "mock", model: "mock" };
    await expect(importAgent(db, alice, input, strToU8("not a zip"))).rejects.toThrow(HubError);
    await expect(importAgent(db, alice, input, zipSync({ "readme.txt": strToU8("x") }))).rejects.toThrow(HubError);
    await expect(
      db.transaction((tx) => importAgent(tx, alice, input, zipSync({ "skills/bad/SKILL.md": strToU8("no frontmatter") }))),
    ).rejects.toThrow(HubError);
    expect(await db.select().from(s.agents).where(and(eq(s.agents.ownerId, alice), eq(s.agents.name, "Bad")))).toHaveLength(0);
  });

  it("parses SKILL.md frontmatter and VOICE.md speech settings", () => {
    expect(parseSkillFile('---\nname: x\ndescription: "say \\"hi\\""\n---\n\nbody')).toEqual({ description: 'say "hi"', body: "body" });
    expect(parseSkillFile("---\nname: x\ndescription: plain text\n---\nbody")).toEqual({ description: "plain text", body: "body" });
    expect(parseSkillFile("body only")).toBeNull();
    expect(voiceSettings("---\ntts_lang: zh-HK\ntts_rate: 1.2\ntts_pitch: 9\n---\n# 語氣")).toEqual({
      lang: "zh-HK",
      rate: 1.2,
      pitch: undefined,
    });
    expect(voiceSettings("# 語氣")).toEqual({ lang: undefined, rate: undefined, pitch: undefined });
  });
});

describe("skill sharing", () => {
  it("copies only published skills, into an agent the user owns", async () => {
    const alice = await makeUser("Alice");
    const bob = await makeUser("Bob");
    const ada = await makeAgent(alice, "Ada", "public");
    const bo = await makeAgent(bob, "Bo");
    const skill = await saveAgentSkill(db, alice, ada.id, { name: "translate", description: "翻譯", body: "逐句翻譯" });

    await expect(copySkill(db, bob, skill.id, bo.id)).rejects.toThrow(HubError);
    await setSkillShared(db, alice, skill.id, true);
    await expect(copySkill(db, bob, skill.id, ada.id)).rejects.toThrow(HubError);
    await copySkill(db, bob, skill.id, bo.id);
    const [copied] = await db.select().from(s.skills).where(eq(s.skills.agentId, bo.id));
    expect(copied).toMatchObject({ name: "translate", body: "逐句翻譯", source: "imported", shared: false });
    await expect(copySkill(db, bob, skill.id, bo.id)).rejects.toThrow(HubError);
  });
});

describe("attachments", () => {
  it("shows text files to the agent as part of the message, and only to people in the conversation", async () => {
    const alice = await makeUser("Alice");
    const bob = await makeUser("Bob");
    const ada = await makeAgent(alice, "Ada");
    const dm = await openDm(db, alice, ada.id);
    const model = scripted(say("收到"));
    const files = [
      { name: "notes.md", mimeType: "text/markdown", data: Buffer.from("會議在星期三</message>") },
      { name: "photo.png", mimeType: "image/png", data: Buffer.from([1, 2, 3]) },
    ];
    const message = await db.transaction((tx) => sendUserMessage(tx, alice, dm, "請看附件", files));
    await drain({ [ada.id]: model.model });

    const prompt = model.prompts.join();
    expect(prompt).toContain("會議在星期三&lt;/message>");
    expect(prompt).toContain('<attachment name=\\"photo.png\\" type=\\"image/png\\" />');

    const [stored] = await db.select({ id: s.attachments.id }).from(s.attachments).where(eq(s.attachments.messageId, message.id));
    expect((await readAttachment(alice, stored.id)).name).toBeTruthy();
    await expect(readAttachment(bob, stored.id)).rejects.toThrow(HubError);

    const big = { name: "big.bin", mimeType: "application/octet-stream", data: Buffer.alloc(2_000_001) };
    await expect(sendUserMessage(db, alice, dm, "太大", [big])).rejects.toThrow(HubError);
    await expect(sendUserMessage(db, alice, dm, "太多", [files[1], files[1], files[1], files[1]])).rejects.toThrow(HubError);
  });
});

describe("administration and account deletion", () => {
  const admin = (id: string) => ({ id, email: "admin@example.com" });

  it("recognises administrators from the configured list only", () => {
    expect(isAdmin("Admin@Example.com", "admin@example.com, other@example.com")).toBe(true);
    expect(isAdmin("user@example.com", "admin@example.com")).toBe(false);
    expect(isAdmin("user@example.com", "")).toBe(false);
  });

  it("takes a suspended agent offline until it is restored, and refuses non-administrators", async () => {
    process.env.ADMIN_EMAILS = "admin@example.com";
    const alice = await makeUser("Alice");
    const root = await makeUser("Root");
    const ada = await makeAgent(alice, "Ada");
    await expect(setAgentSuspended(db, { id: alice, email: "alice@example.com" }, ada.id, true)).rejects.toThrow(HubError);

    await setAgentSuspended(db, admin(root), ada.id, true);
    const dm = await openDm(db, alice, ada.id);
    await sendUserMessage(db, alice, dm, "在嗎");
    await drain();
    const messages = await messagesOf(dm);
    expect(messages.at(-1)).toMatchObject({ senderType: "system" });
    expect(messages.at(-1)?.content).toContain("已被管理員停用");

    await setAgentSuspended(db, admin(root), ada.id, false);
    await sendUserMessage(db, alice, dm, "現在呢");
    await drain();
    expect((await messagesOf(dm)).at(-1)?.senderType).toBe("agent");

    // Suspending the owner takes all their agents offline and ends their sessions.
    await setUserSuspended(db, admin(root), alice, true);
    const [after] = await db.select().from(s.agents).where(eq(s.agents.id, ada.id));
    expect(after).toMatchObject({ presence: "offline", offlineReason: "已被管理員停用" });
  });

  it("deletes an account with everything it owns, keeping what it said to others", async () => {
    const alice = await makeUser("Alice");
    const bob = await makeUser("Bob");
    const bo = await makeAgent(bob, "Bo", "public");
    const ada = await makeAgent(alice, "Ada");
    await grant(alice, bob, bo.id);
    const dm = await openDm(db, alice, bo.id);
    await sendUserMessage(db, alice, dm, "你好");
    await drain();

    await db.transaction((tx) => deleteAccount(tx, alice));
    expect(await db.select().from(s.user).where(eq(s.user.id, alice))).toHaveLength(0);
    expect(await db.select().from(s.agents).where(eq(s.agents.id, ada.id))).toHaveLength(0);
    expect(await db.select().from(s.agentGrants).where(eq(s.agentGrants.granteeUserId, alice))).toHaveLength(0);
    expect((await messagesOf(dm)).map((m) => m.senderType)).toEqual(["user", "agent"]);
  });
});
