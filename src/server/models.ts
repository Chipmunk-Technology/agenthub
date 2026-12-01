import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { and, eq } from "drizzle-orm";
import { decrypt } from "./crypto";
import { db, s, type Tx } from "./db";

const mockEnabled = () => process.env.ENABLE_MOCK_PROVIDER === "1";

/** Providers a user can pick. "mock" needs no key and exists only when ENABLE_MOCK_PROVIDER=1. */
export function providers(): { id: string; label: string; needsKey: boolean }[] {
  return [
    { id: "anthropic", label: "Anthropic", needsKey: true },
    { id: "openai", label: "OpenAI", needsKey: true },
    ...(mockEnabled() ? [{ id: "mock", label: "模擬模型（開發用）", needsKey: false }] : []),
  ];
}

type AgentModelRef = { name: string; ownerId: string; provider: string; model: string };

async function ownerKey(agent: Pick<AgentModelRef, "ownerId" | "provider">, tx: Tx) {
  const [row] = await tx
    .select({ encryptedKey: s.providerKeys.encryptedKey })
    .from(s.providerKeys)
    .where(and(eq(s.providerKeys.userId, agent.ownerId), eq(s.providerKeys.provider, agent.provider)));
  return row?.encryptedKey;
}

/** Whether the agent can call a model at all: its owner has a key for the agent's provider. */
export async function hasModel(agent: Pick<AgentModelRef, "ownerId" | "provider">, tx: Tx = db): Promise<boolean> {
  if (agent.provider === "mock") return mockEnabled();
  return Boolean(await ownerKey(agent, tx));
}

/** The agent's model, called with its owner's API key. Null when no usable key exists. */
export async function getModel(agent: AgentModelRef, tx: Tx = db): Promise<LanguageModel | null> {
  if (agent.provider === "mock") return mockEnabled() ? mockModel(agent.name) : null;
  const encrypted = await ownerKey(agent, tx);
  if (!encrypted) return null;
  const apiKey = decrypt(encrypted);
  if (agent.provider === "anthropic") return createAnthropic({ apiKey })(agent.model);
  if (agent.provider === "openai") return createOpenAI({ apiKey })(agent.model);
  return null;
}

/** Development stand-in for a real model: acknowledges the latest message without calling any API. */
function mockModel(agentName: string): LanguageModel {
  return new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      const text = JSON.stringify(prompt);
      const latest = [...text.matchAll(/<message [^>]*>([\s\S]*?)<\/message>/g)].at(-1)?.[1] ?? "";
      const excerpt = latest.replace(/\\n/g, " ").slice(0, 80);
      return {
        content: [{ type: "text", text: `（模擬模型）我是 ${agentName}。收到：「${excerpt}」` }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: Math.ceil(text.length / 4), noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 30, text: 30, reasoning: undefined },
        },
        warnings: [],
      };
    },
  });
}
