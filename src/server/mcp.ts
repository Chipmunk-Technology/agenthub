import { createMCPClient } from "@ai-sdk/mcp";
import type { ToolSet } from "ai";
import { eq } from "drizzle-orm";
import { createGuardedFetch } from "guarded-fetch";
import { requireOwnedAgent } from "./authorize";
import { decrypt, encrypt } from "./crypto";
import { db, s, type Tx } from "./db";
import { HubError } from "./errors";

/**
 * External tools over the Model Context Protocol. An owner connects a server to an agent and then
 * allows individual tools; only allowed tools ever reach the model.
 */

/** Tool names sent to model providers must be short and plain, so server names are restricted. */
const SERVER_NAME = /^[a-z0-9-]{1,20}$/;

/**
 * The server URL comes from a user, so in production requests go through a fetch that refuses private,
 * loopback and link-local destinations (SSRF). Outside production, local servers are allowed for development.
 */
export function mcpFetch(production = process.env.NODE_ENV === "production"): typeof fetch {
  return production ? (createGuardedFetch() as typeof fetch) : fetch;
}

function checkUrl(raw: string, production = process.env.NODE_ENV === "production"): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HubError("伺服器網址不正確");
  }
  if (url.protocol !== "https:" && (production || url.protocol !== "http:")) {
    throw new HubError("伺服器網址必須以 https:// 開頭");
  }
  return url.toString();
}

async function connect(url: string, auth: string | null) {
  try {
    return await createMCPClient({
      transport: {
        type: "http",
        url,
        headers: auth ? { Authorization: auth } : undefined,
        fetch: mcpFetch(),
        redirect: "error",
      },
    });
  } catch {
    throw new HubError("無法連接這個 MCP 伺服器，請檢查網址和授權");
  }
}

async function fetchToolList(url: string, auth: string | null) {
  const client = await connect(url, auth);
  try {
    const { tools } = await client.listTools();
    return tools.map((t) => ({ name: t.name, description: (t.description ?? "").slice(0, 500) }));
  } catch {
    throw new HubError("這個 MCP 伺服器沒有回傳工具清單");
  } finally {
    await client.close().catch(() => {});
  }
}

/** Connects a server to an agent. Its tools are listed but none is allowed until the owner picks them. */
export async function addMcpServer(
  tx: Tx,
  ownerId: string,
  agentId: string,
  input: { name: string; url: string; auth: string },
) {
  await requireOwnedAgent(ownerId, agentId, tx);
  if (!SERVER_NAME.test(input.name)) throw new HubError("名稱只可用小寫英文字母、數字和連字號，最多 20 字元");
  const url = checkUrl(input.url);
  const auth = input.auth.trim() || null;
  const availableTools = await fetchToolList(url, auth);
  const [server] = await tx
    .insert(s.mcpServers)
    .values({ agentId, name: input.name, url, encryptedAuth: auth ? encrypt(auth) : null, availableTools })
    .onConflictDoNothing()
    .returning();
  if (!server) throw new HubError("這個 Agent 已經有同名的 MCP 伺服器");
  await tx.insert(s.auditEvents).values({ userId: ownerId, action: "mcp.added", target: `${agentId}:${input.name}` });
}

async function ownedServer(tx: Tx, ownerId: string, serverId: string) {
  const [server] = await tx.select().from(s.mcpServers).where(eq(s.mcpServers.id, serverId));
  if (!server) throw new HubError("找不到這個 MCP 伺服器");
  await requireOwnedAgent(ownerId, server.agentId, tx);
  return server;
}

/** The owner's per-tool authorization. Tools the server no longer offers cannot be allowed. */
export async function setAllowedMcpTools(tx: Tx, ownerId: string, serverId: string, tools: string[]) {
  const server = await ownedServer(tx, ownerId, serverId);
  const offered = new Set(server.availableTools.map((t) => t.name));
  const allowedTools = [...new Set(tools)].filter((name) => offered.has(name));
  await tx.update(s.mcpServers).set({ allowedTools }).where(eq(s.mcpServers.id, serverId));
  await tx
    .insert(s.auditEvents)
    .values({ userId: ownerId, action: "mcp.tools_allowed", target: `${serverId}:${allowedTools.join(",")}` });
}

/** Re-reads the server's tool list. Tools that disappeared are dropped from the allowed set. */
export async function refreshMcpServer(tx: Tx, ownerId: string, serverId: string) {
  const server = await ownedServer(tx, ownerId, serverId);
  const availableTools = await fetchToolList(server.url, server.encryptedAuth ? decrypt(server.encryptedAuth) : null);
  const offered = new Set(availableTools.map((t) => t.name));
  await tx
    .update(s.mcpServers)
    .set({ availableTools, allowedTools: server.allowedTools.filter((name) => offered.has(name)) })
    .where(eq(s.mcpServers.id, serverId));
}

export async function removeMcpServer(tx: Tx, ownerId: string, serverId: string) {
  await ownedServer(tx, ownerId, serverId);
  await tx.delete(s.mcpServers).where(eq(s.mcpServers.id, serverId));
  await tx.insert(s.auditEvents).values({ userId: ownerId, action: "mcp.removed", target: serverId });
}

/**
 * The allowed external tools for one run, named `mcp_<server>_<tool>`, plus a function to close the connections.
 * A server that cannot be reached is skipped: the agent works without it rather than failing the run.
 */
export async function openMcpTools(
  agentId: string,
  onCall: (toolName: string) => void,
): Promise<{ tools: ToolSet; close: () => Promise<void> }> {
  const servers = await db.select().from(s.mcpServers).where(eq(s.mcpServers.agentId, agentId));
  const tools: ToolSet = {};
  const clients: { close: () => Promise<void> }[] = [];

  for (const server of servers) {
    if (server.allowedTools.length === 0) continue;
    try {
      const client = await connect(server.url, server.encryptedAuth ? decrypt(server.encryptedAuth) : null);
      clients.push(client);
      const offered = await client.tools();
      for (const name of server.allowedTools) {
        const tool = offered[name];
        if (!tool?.execute) continue;
        const execute = tool.execute;
        const exposed = `mcp_${server.name}_${name}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
        tools[exposed] = {
          ...tool,
          execute: (input, options) => {
            onCall(`${server.name}/${name}`);
            return execute(input, options);
          },
        };
      }
    } catch {
      // Unreachable server: continue without its tools.
    }
  }
  return { tools, close: async () => void (await Promise.allSettled(clients.map((c) => c.close()))) };
}
