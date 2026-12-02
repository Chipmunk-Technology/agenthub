import { eq, and } from "drizzle-orm";
import { strToU8, zipSync } from "fflate";
import { db, s } from "./db";
import { exportAgent } from "./portable";

/**
 * Everything the user can take with them: profile, their agents' workspaces (the same archive as the per-agent export),
 * the messages they sent, and the tasks they started. Model API keys are never exported.
 * Messages other people sent to them are not included: those belong to the senders.
 */
export async function exportUserData(userId: string) {
  const [profile] = await db
    .select({ name: s.user.name, email: s.user.email, timezone: s.user.timezone, createdAt: s.user.createdAt })
    .from(s.user)
    .where(eq(s.user.id, userId));
  const agents = await db.select({ id: s.agents.id }).from(s.agents).where(eq(s.agents.ownerId, userId));
  const sent = await db
    .select({ id: s.messages.id, conversationId: s.messages.conversationId, content: s.messages.content, createdAt: s.messages.createdAt })
    .from(s.messages)
    .where(and(eq(s.messages.senderType, "user"), eq(s.messages.senderId, userId)));
  const started = await db
    .select({
      id: s.tasks.id,
      title: s.tasks.title,
      description: s.tasks.description,
      state: s.tasks.state,
      artifact: s.tasks.artifact,
      createdAt: s.tasks.createdAt,
    })
    .from(s.tasks)
    .where(eq(s.tasks.originUserId, userId));

  const json = (value: unknown) => strToU8(JSON.stringify(value, null, 2));
  const entries: Record<string, Uint8Array> = {
    "profile.json": json({ ...profile, exportedAt: new Date() }),
    "messages-sent.json": json(sent),
    "tasks-started.json": json(started),
  };
  for (const agent of agents) {
    const { filename, data } = await exportAgent(userId, agent.id);
    entries[`agents/${agent.id}-${filename}`] = data;
  }
  return { filename: "agenthub-data.zip", data: zipSync(entries, { level: 0 }) };
}
