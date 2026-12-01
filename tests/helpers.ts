import { randomUUID } from "node:crypto";
import type { LanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { and, eq } from "drizzle-orm";
import { createAgent } from "@/server/agents";
import { db, s } from "@/server/db";
import { claimRun, executeRun } from "@/server/runs";
import { decideGrant, requestAccess } from "@/server/social";

/** Shared fixtures for integration tests. Every test makes its own users and agents. */

export async function makeUser(name: string) {
  const id = randomUUID();
  await db.insert(s.user).values({ id, name, email: `${id}@example.com` });
  return id;
}

export function makeAgent(ownerId: string, name: string, visibility: "private" | "public" = "private") {
  return db.transaction(async (tx) => {
    const agent = await createAgent(tx, ownerId, {
      name,
      emoji: "🤖",
      description: "",
      provider: "mock",
      model: "mock",
      template: "assistant",
    });
    await tx.update(s.agents).set({ visibility }).where(eq(s.agents.id, agent.id));
    return { ...agent, visibility };
  });
}

/** Grantee requests access to the agent and its owner approves. */
export async function grant(granteeId: string, ownerId: string, agentId: string) {
  await requestAccess(db, granteeId, agentId, "請求協作");
  const [row] = await db
    .select()
    .from(s.agentGrants)
    .where(and(eq(s.agentGrants.agentId, agentId), eq(s.agentGrants.granteeUserId, granteeId)));
  await decideGrant(db, ownerId, row.id, "approved");
  return row.id;
}

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};
export const say = (text: string) => ({
  content: [{ type: "text" as const, text }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage,
  warnings: [],
});
export const call = (toolName: string, input: object) => ({
  content: [{ type: "tool-call" as const, toolCallId: randomUUID(), toolName, input: JSON.stringify(input) }],
  finishReason: { unified: "tool-calls" as const, raw: undefined },
  usage,
  warnings: [],
});

/** A model that replays fixed steps and records every prompt and tool list it was given. */
export function scripted(...steps: (ReturnType<typeof say> | ReturnType<typeof call>)[]) {
  const prompts: string[] = [];
  const toolNames: string[][] = [];
  let i = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      prompts.push(JSON.stringify(options.prompt));
      toolNames.push((options.tools ?? []).map((t) => t.name));
      return steps[Math.min(i++, steps.length - 1)];
    },
  });
  return { model, prompts, toolNames };
}

/** Runs the worker loop until the queue is empty. Agents not listed use their own (mock) model. */
export async function drain(models: Record<string, LanguageModel> = {}) {
  for (let n = 0; n < 200; n++) {
    const run = await claimRun();
    if (!run) return;
    await executeRun(run, { model: models[run.agentId] });
  }
  throw new Error("queue did not drain");
}

export const messagesOf = (conversationId: string) =>
  db.select().from(s.messages).where(eq(s.messages.conversationId, conversationId)).orderBy(s.messages.createdAt);
