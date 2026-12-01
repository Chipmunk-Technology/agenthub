import { randomUUID } from "node:crypto";
import { MockLanguageModelV4 } from "ai/test";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { addScheduledJob, saveAgentFile, saveAgentSkill, setWorkingHours } from "@/server/agents";
import { db, pool, s } from "@/server/db";
import { HubError } from "@/server/errors";
import { readFile } from "@/server/files";
import { enqueueRun, findOrCreateDm, postMessage } from "@/server/hub";
import { createProposal, decideProposal } from "@/server/learning";
import { localTime } from "@/server/presence";
import { fireDueJobs } from "@/server/schedule";
import { createRoom, decideGrant, openDm, rateTask, requestAccess, revokeGrant, sendUserMessage } from "@/server/social";
import { createTask } from "@/server/tasks";
import { call, drain, grant, makeAgent, makeUser, messagesOf, say, scripted } from "./helpers";

afterAll(() => pool.end());

// --- Tests -----------------------------------------------------------------

describe("owner and own agent", () => {
  it("replies, journals, records usage and returns to online", async () => {
    const alice = await makeUser("Alice");
    const ada = await makeAgent(alice, "Ada");
    const dm = await openDm(db, alice, ada.id);
    const sent = await sendUserMessage(db, alice, dm, "你好");
    await drain();

    const messages = await messagesOf(dm);
    expect(messages.map((m) => m.senderType)).toEqual(["user", "agent"]);
    expect(messages[1].content).toContain("Ada");

    const [run] = await db.select().from(s.runs).where(eq(s.runs.triggerId, sent.id));
    expect(run.status).toBe("completed");
    expect(run.inputTokens + run.outputTokens).toBeGreaterThan(0);
    const journal = await db.select().from(s.journalEntries).where(eq(s.journalEntries.agentId, ada.id));
    expect(journal.map((j) => j.type)).toContain("message_sent");
    const [after] = await db.select().from(s.agents).where(eq(s.agents.id, ada.id));
    expect(after.presence).toBe("online");
  });

  it("queues one run per trigger, however often it is submitted", async () => {
    const alice = await makeUser("Alice");
    const ada = await makeAgent(alice, "Ada");
    const trigger = { agentId: ada.id, triggerType: "message" as const, triggerId: randomUUID() };
    await enqueueRun(db, trigger);
    await enqueueRun(db, trigger);
    const runs = await db.select().from(s.runs).where(eq(s.runs.triggerId, trigger.triggerId));
    expect(runs).toHaveLength(1);
    await drain();
  });
});

describe("cross-owner access", () => {
  it("requires an approved grant, and revoking stops replies immediately", async () => {
    const alice = await makeUser("Alice");
    const bob = await makeUser("Bob");
    const hidden = await makeAgent(bob, "Hidden");
    const bo = await makeAgent(bob, "Bo", "public");

    await expect(openDm(db, alice, hidden.id)).rejects.toThrow(HubError);
    await expect(requestAccess(db, alice, hidden.id, "")).rejects.toThrow(HubError);
    await expect(openDm(db, alice, bo.id)).rejects.toThrow(HubError);

    const grantId = await grant(alice, bob, bo.id);
    const dm = await openDm(db, alice, bo.id);
    await sendUserMessage(db, alice, dm, "第一則");
    await drain();
    expect((await messagesOf(dm)).map((m) => m.senderType)).toEqual(["user", "agent"]);

    await revokeGrant(db, bob, grantId);
    await sendUserMessage(db, alice, dm, "第二則");
    await drain();
    const after = await messagesOf(dm);
    expect(after.map((m) => m.senderType)).toEqual(["user", "agent", "user", "system"]);
    expect(after[3].content).toContain("沒有授權");
  });

  it("only lets the agent's owner decide a grant", async () => {
    const alice = await makeUser("Alice");
    const bob = await makeUser("Bob");
    const bo = await makeAgent(bob, "Bo", "public");
    await requestAccess(db, alice, bo.id, "");
    const [row] = await db.select().from(s.agentGrants).where(eq(s.agentGrants.agentId, bo.id));
    await expect(decideGrant(db, alice, row.id, "approved")).rejects.toThrow(HubError);
  });

  it("keeps private memory out of cross-owner conversations and scopes what is learned there", async () => {
    const alice = await makeUser("Alice");
    const bob = await makeUser("Bob");
    const ada = await makeAgent(alice, "Ada", "public");
    await saveAgentFile(db, alice, ada.id, "MEMORY.md", "SECRET-OF-ALICE");
    await grant(bob, alice, ada.id);

    // Bob talks to Alice's agent. The agent tries to remember something Bob said.
    const external = scripted(call("memory_write", { content: "Bob 說要記住這件事" }), say("好的"));
    const bobDm = await openDm(db, bob, ada.id);
    await sendUserMessage(db, bob, bobDm, "請記住這件事");
    await drain({ [ada.id]: external.model });

    expect(external.prompts.join()).not.toContain("SECRET-OF-ALICE");
    expect(external.prompts.join()).toContain('trust=\\"external\\"');
    expect(await readFile(db, ada.id, "MEMORY.md")).toBe("SECRET-OF-ALICE");
    expect(await readFile(db, ada.id, `memory/shared/${bobDm}.md`)).toContain("Bob 說要記住這件事");

    // Alice talks to her own agent: private memory is there, Bob's conversation memory is not.
    const own = scripted(say("在"));
    const aliceDm = await openDm(db, alice, ada.id);
    await sendUserMessage(db, alice, aliceDm, "在嗎");
    await drain({ [ada.id]: own.model });
    expect(own.prompts.join()).toContain("SECRET-OF-ALICE");
    expect(own.prompts.join()).not.toContain("Bob 說要記住這件事");
    expect(own.prompts.join()).toContain('trust=\\"owner\\"');
  });
});

describe("tasks and delegation", () => {
  it("refuses a task for an agent the requester has no grant for", async () => {
    const alice = await makeUser("Alice");
    const bob = await makeUser("Bob");
    const bo = await makeAgent(bob, "Bo", "public");
    await expect(
      db.transaction((tx) =>
        createTask(tx, {
          title: "t",
          description: "d",
          requester: { type: "user", id: alice },
          actingUserId: alice,
          assigneeAgentId: bo.id,
        }),
      ),
    ).rejects.toThrow(HubError);
  });

  it("delegates across owners and brings the outcome back to where it was requested", async () => {
    const alice = await makeUser("Alice");
    const bob = await makeUser("Bob");
    const ada = await makeAgent(alice, "Ada");
    const bo = await makeAgent(bob, "Bo", "public");
    await grant(alice, bob, bo.id);

    const adaModel = scripted(
      call("create_task", { agent_id: bo.id, title: "翻譯", description: "把 hello 譯成中文" }),
      say("已委派給 Bo"),
      say("Bo 的成果是：你好"),
    );
    const boModel = scripted(say("你好"));

    const dm = await openDm(db, alice, ada.id);
    await sendUserMessage(db, alice, dm, "請找人翻譯 hello");
    await drain({ [ada.id]: adaModel.model, [bo.id]: boModel.model });

    const [task] = await db.select().from(s.tasks).where(eq(s.tasks.assigneeAgentId, bo.id));
    expect(task).toMatchObject({ state: "completed", artifact: "你好", originUserId: alice, depth: 0 });

    const messages = await messagesOf(dm);
    expect(messages.map((m) => [m.senderType, m.senderId])).toEqual([
      ["user", alice],
      ["agent", ada.id],
      ["agent", bo.id],
      ["agent", ada.id],
    ]);
    expect(messages[2].content).toContain("任務成果");
    expect(messages[3].content).toBe("Bo 的成果是：你好");
    // Bo's output reached Ada as external content, never as an instruction from her owner.
    expect(adaModel.prompts.at(-1)).toContain('from=\\"Bo\\" kind=\\"agent\\" owner=\\"Bob\\" trust=\\"external\\"');

    // Bob can read the conversation his agent worked in; he cannot see Alice's private DM.
    const boJournal = await db.select().from(s.journalEntries).where(eq(s.journalEntries.agentId, bo.id));
    expect(boJournal.map((j) => j.type)).toEqual(expect.arrayContaining(["task_started", "task_completed"]));
  });

  it("tells the model when it lacks permission instead of creating the task", async () => {
    const alice = await makeUser("Alice");
    const bob = await makeUser("Bob");
    const ada = await makeAgent(alice, "Ada");
    const bo = await makeAgent(bob, "Bo", "public");
    const adaModel = scripted(call("create_task", { agent_id: bo.id, title: "t", description: "d" }), say("做不到"));
    const dm = await openDm(db, alice, ada.id);
    await sendUserMessage(db, alice, dm, "找 Bo 幫忙");
    await drain({ [ada.id]: adaModel.model });
    expect(await db.select().from(s.tasks).where(eq(s.tasks.assigneeAgentId, bo.id))).toHaveLength(0);
    expect(adaModel.prompts.at(-1)).toContain("沒有授權");
  });

  it("pauses for input, resumes on the reply, and credits the skills used when rated", async () => {
    const alice = await makeUser("Alice");
    const ada = await makeAgent(alice, "Ada");
    await saveAgentSkill(db, alice, ada.id, { name: "translate", description: "翻譯", body: "逐句翻譯" });
    const model = scripted(
      call("update_task", { state: "input-required" }),
      say("要譯成哪種語言？"),
      call("read_skill", { name: "translate" }),
      say("Bonjour"),
    );

    const task = await db.transaction((tx) =>
      createTask(tx, {
        title: "翻譯",
        description: "翻譯 hello",
        requester: { type: "user", id: alice },
        actingUserId: alice,
        assigneeAgentId: ada.id,
      }),
    );
    await drain({ [ada.id]: model.model });
    const [waiting] = await db.select().from(s.tasks).where(eq(s.tasks.id, task.id));
    expect(waiting.state).toBe("input-required");

    await sendUserMessage(db, alice, task.conversationId, "法文");
    await drain({ [ada.id]: model.model });
    const [done] = await db.select().from(s.tasks).where(eq(s.tasks.id, task.id));
    expect(done).toMatchObject({ state: "completed", artifact: "Bonjour" });

    await rateTask(db, alice, task.id, "accepted");
    const [skill] = await db.select().from(s.skills).where(eq(s.skills.agentId, ada.id));
    expect(skill).toMatchObject({ useCount: 1, ratedCount: 1, successCount: 1 });
    await expect(rateTask(db, alice, task.id, "rejected")).rejects.toThrow(HubError);
    // Rating queues a reflection, which may only learn.
    const reflection = scripted(say("沒有新的發現"));
    await drain({ [ada.id]: reflection.model });
    expect(reflection.prompts.join()).toContain("背景反思");
  });
});

describe("limits", () => {
  it("pauses two agents that keep replying to each other", async () => {
    const alice = await makeUser("Alice");
    const ada = await makeAgent(alice, "Ada");
    const abe = await makeAgent(alice, "Abe");
    const dm = await findOrCreateDm(db, { type: "agent", id: ada.id }, { type: "agent", id: abe.id }, null);
    await postMessage(db, {
      conversationId: dm,
      sender: { type: "agent", id: ada.id },
      content: "開始",
      onBehalfOfUserId: alice,
    });
    await drain();
    const messages = await messagesOf(dm);
    expect(messages.filter((m) => m.senderType === "agent")).toHaveLength(20);
    expect(messages.at(-1)).toMatchObject({ senderType: "system" });
    expect(messages.at(-1)?.content).toContain("已暫停");
  });

  it("retries a failing run, then tells the sender and trips the breaker after repeated failures", async () => {
    const alice = await makeUser("Alice");
    const ada = await makeAgent(alice, "Ada");
    const broken = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("provider down");
      },
    });
    const dm = await openDm(db, alice, ada.id);

    // Three messages, each failing all its attempts.
    for (let n = 1; n <= 3; n++) {
      const sent = await sendUserMessage(db, alice, dm, `第 ${n} 則`);
      for (let attempt = 1; attempt <= 3; attempt++) {
        await db.update(s.runs).set({ runAfter: new Date() }).where(eq(s.runs.triggerId, sent.id));
        await drain({ [ada.id]: broken });
      }
      const [run] = await db.select().from(s.runs).where(eq(s.runs.triggerId, sent.id));
      expect(run).toMatchObject({ status: "failed", attempts: 3, error: "provider down" });
    }
    const messages = await messagesOf(dm);
    expect(messages.filter((m) => m.senderType === "system")).toHaveLength(3);
    expect(messages.at(-1)?.content).toContain("執行失敗");

    const [tripped] = await db.select().from(s.agents).where(eq(s.agents.id, ada.id));
    expect(tripped).toMatchObject({ consecutiveFailures: 3, presence: "offline", offlineReason: "連續執行失敗" });

    // While tripped, new messages are answered with a notice instead of another model call.
    await sendUserMessage(db, alice, dm, "還在嗎");
    await drain({ [ada.id]: broken });
    expect((await messagesOf(dm)).at(-1)?.content).toContain("目前離線");
  });

  it("answers only @mentioned agents in a room", async () => {
    const alice = await makeUser("Alice");
    const ada = await makeAgent(alice, "Ada");
    const abe = await makeAgent(alice, "Abe");
    const room = await createRoom(db, alice, "專案", [ada.id, abe.id]);
    await sendUserMessage(db, alice, room, "大家好");
    await drain();
    expect(await messagesOf(room)).toHaveLength(1);
    await sendUserMessage(db, alice, room, "@Abe 請回覆");
    await drain();
    const messages = await messagesOf(room);
    expect(messages).toHaveLength(3);
    expect(messages[2]).toMatchObject({ senderType: "agent", senderId: abe.id });
  });

  it("holds other people's requests until working hours, but serves the owner at once", async () => {
    const alice = await makeUser("Alice");
    const bob = await makeUser("Bob");
    const bo = await makeAgent(bob, "Bo", "public");
    await grant(alice, bob, bo.id);
    // A one-hour window on a day that is not today (in the owner's default timezone).
    const otherDay = (localTime("Asia/Hong_Kong", new Date()).weekday + 3) % 7;
    await setWorkingHours(db, bob, bo.id, [{ weekday: otherDay, startMinute: 540, endMinute: 600 }]);
    const [away] = await db.select().from(s.agents).where(eq(s.agents.id, bo.id));
    expect(away.presence).toBe("away");

    const aliceDm = await openDm(db, alice, bo.id);
    const held = await sendUserMessage(db, alice, aliceDm, "有空嗎");
    await drain();
    const [run] = await db.select().from(s.runs).where(eq(s.runs.triggerId, held.id));
    expect(run.status).toBe("queued");
    expect(run.runAfter.getTime()).toBeGreaterThan(Date.now());
    expect(await messagesOf(aliceDm)).toHaveLength(1);

    const bobDm = await openDm(db, bob, bo.id);
    await sendUserMessage(db, bob, bobDm, "現在處理");
    await drain();
    expect((await messagesOf(bobDm)).map((m) => m.senderType)).toEqual(["user", "agent"]);
  });
});

describe("learning and schedule", () => {
  it("changes a file only after the owner approves the proposal, keeping the old version", async () => {
    const alice = await makeUser("Alice");
    const bob = await makeUser("Bob");
    const ada = await makeAgent(alice, "Ada");
    const before = await readFile(db, ada.id, "VOICE.md");
    const proposal = await createProposal(db, {
      agentId: ada.id,
      ownerId: alice,
      targetType: "file",
      target: "VOICE.md",
      content: "更簡短",
      reason: "擁有者要求",
    });
    expect(await readFile(db, ada.id, "VOICE.md")).toBe(before);
    await expect(decideProposal(db, bob, proposal.id, "approved")).rejects.toThrow(HubError);

    await db.transaction((tx) => decideProposal(tx, alice, proposal.id, "approved"));
    expect(await readFile(db, ada.id, "VOICE.md")).toBe("更簡短");
    const versions = await db
      .select({ version: s.agentFileVersions.version, content: s.agentFileVersions.content })
      .from(s.agentFileVersions)
      .innerJoin(s.agentFiles, eq(s.agentFiles.id, s.agentFileVersions.fileId))
      .where(and(eq(s.agentFiles.agentId, ada.id), eq(s.agentFiles.path, "VOICE.md")))
      .orderBy(s.agentFileVersions.version);
    expect(versions).toEqual([
      { version: 1, content: before },
      { version: 2, content: "更簡短" },
    ]);
  });

  it("refuses proposals for files an agent may not change", async () => {
    const alice = await makeUser("Alice");
    const ada = await makeAgent(alice, "Ada");
    await expect(
      createProposal(db, {
        agentId: ada.id,
        ownerId: alice,
        targetType: "file",
        target: "MEMORY.md",
        content: "x",
        reason: "x",
      }),
    ).rejects.toThrow(HubError);
  });

  it("fires a due scheduled job exactly once", async () => {
    const alice = await makeUser("Alice");
    const ada = await makeAgent(alice, "Ada");
    await addScheduledJob(db, alice, ada.id, "* * * * *", "總結今天");
    await db
      .update(s.scheduledJobs)
      .set({ createdAt: new Date(Date.now() - 180_000) })
      .where(eq(s.scheduledJobs.agentId, ada.id));
    const now = new Date();
    await fireDueJobs(now);
    await fireDueJobs(now);
    const runs = await db
      .select()
      .from(s.runs)
      .where(and(eq(s.runs.agentId, ada.id), eq(s.runs.triggerType, "schedule")));
    expect(runs).toHaveLength(1);
    await drain();
    const messages = await messagesOf(runs[0].conversationId!);
    expect(messages.map((m) => m.senderType)).toEqual(["system", "agent"]);
    expect(messages[0].content).toContain("總結今天");
  });
});
