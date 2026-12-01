import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { requireOwnedAgent } from "./authorize";
import { db, s, type Tx } from "./db";
import { HubError, isUuid } from "./errors";
import { emit } from "./events";
import { enqueueRun, postMessage } from "./hub";
import { isTerminal, setTaskState } from "./tasks";

/**
 * A2A v1.0, HTTP+JSON binding: lets agents outside the platform send work to an agent here.
 * An outside caller authenticates with an API key the agent's owner issued. Everything it sends is
 * treated as external content, is rate limited per key, and is visible to the owner like any conversation.
 */

type Agent = typeof s.agents.$inferSelect;
type Task = typeof s.tasks.$inferSelect;
type Key = typeof s.agentApiKeys.$inferSelect;

const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

// --- Keys (owner side) -----------------------------------------------------

/** Issues a key. The returned value is the only time the key is available; only its hash is stored. */
export async function createApiKey(tx: Tx, ownerId: string, agentId: string, label: string, hourlyLimit: number) {
  await requireOwnedAgent(ownerId, agentId, tx);
  const key = `ahk_${randomBytes(24).toString("base64url")}`;
  await tx.insert(s.agentApiKeys).values({ agentId, label, hourlyLimit, keyHash: hashKey(key), last4: key.slice(-4) });
  await tx.insert(s.auditEvents).values({ userId: ownerId, action: "api_key.created", target: `${agentId}:${label}` });
  return key;
}

/** Takes effect on the next request: every request looks the key up. */
export async function revokeApiKey(tx: Tx, ownerId: string, keyId: string) {
  const [key] = await tx.select().from(s.agentApiKeys).where(eq(s.agentApiKeys.id, keyId));
  if (!key) throw new HubError("找不到這個金鑰");
  await requireOwnedAgent(ownerId, key.agentId, tx);
  await tx.update(s.agentApiKeys).set({ revokedAt: new Date() }).where(eq(s.agentApiKeys.id, keyId));
  await tx.insert(s.auditEvents).values({ userId: ownerId, action: "api_key.revoked", target: keyId });
}

// --- Protocol --------------------------------------------------------------

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/a2a+json" } });

const problem = (status: number, slug: string, title: string, detail: string) =>
  new Response(JSON.stringify({ type: `https://a2a-protocol.org/errors/${slug}`, title, status, detail }), {
    status,
    headers: { "Content-Type": "application/problem+json" },
  });

const notFound = () => problem(404, "task-not-found", "Task Not Found", "The task does not exist or is not accessible.");

const STATE = {
  submitted: "TASK_STATE_SUBMITTED",
  working: "TASK_STATE_WORKING",
  "input-required": "TASK_STATE_INPUT_REQUIRED",
  completed: "TASK_STATE_COMPLETED",
  failed: "TASK_STATE_FAILED",
  canceled: "TASK_STATE_CANCELED",
  rejected: "TASK_STATE_REJECTED",
} as const;

const sendSchema = z.object({
  message: z.object({
    messageId: z.string().min(1).max(200),
    role: z.literal("ROLE_USER"),
    parts: z.array(z.object({ text: z.string() })).min(1),
    taskId: z.string().optional(),
    contextId: z.string().optional(),
  }),
});

/** The public Agent Card. Only public agents have one. */
export async function agentCard(agentId: string, baseUrl: string) {
  const [row] = await db
    .select({ agent: s.agents, ownerName: s.user.name })
    .from(s.agents)
    .innerJoin(s.user, eq(s.user.id, s.agents.ownerId))
    .where(and(eq(s.agents.id, agentId), eq(s.agents.visibility, "public"), isNull(s.agents.suspendedAt)));
  if (!row) return null;
  const skills = await db
    .select({ name: s.skills.name, description: s.skills.description })
    .from(s.skills)
    .where(and(eq(s.skills.agentId, agentId), eq(s.skills.status, "active")));
  return {
    name: row.agent.name,
    description: row.agent.description || row.agent.name,
    version: "1.0.0",
    provider: { organization: row.ownerName, url: baseUrl },
    supportedInterfaces: [{ url: `${baseUrl}/a2a/agents/${agentId}`, protocolBinding: "HTTP+JSON", protocolVersion: "1.0" }],
    capabilities: { streaming: false, pushNotifications: false },
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["text/plain"],
    skills: skills.map((k) => ({ id: k.name, name: k.name, description: k.description, tags: [] })),
    securitySchemes: { bearer: { httpAuthSecurityScheme: { scheme: "Bearer" } } },
    securityRequirements: [{ schemes: { bearer: { list: [] } } }],
  };
}

/** Entry point for every request under /a2a/agents/{agentId}/. `path` is the rest of the URL, split on "/". */
export async function handleA2A(request: Request, agentId: string, path: string[]): Promise<Response> {
  if (!isUuid(agentId)) return notFound();
  const route = path.join("/");

  if (request.method === "GET" && route === "agent-card.json") {
    const card = await agentCard(agentId, process.env.BETTER_AUTH_URL ?? new URL(request.url).origin);
    return card ? json(card) : notFound();
  }

  const version = request.headers.get("A2A-Version");
  if (version && version !== "1.0") {
    return problem(400, "version-not-supported", "Protocol Version Not Supported", "This agent supports A2A version 1.0.");
  }

  const token = request.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
  const [auth] = token
    ? await db
        .select({ key: s.agentApiKeys, agent: s.agents })
        .from(s.agentApiKeys)
        .innerJoin(s.agents, eq(s.agents.id, s.agentApiKeys.agentId))
        .where(
          and(
            eq(s.agentApiKeys.keyHash, hashKey(token)),
            eq(s.agentApiKeys.agentId, agentId),
            isNull(s.agentApiKeys.revokedAt),
          ),
        )
    : [];
  if (!auth) {
    return new Response(null, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  }
  const { key, agent } = auth;

  if (request.method === "POST" && route === "message:send") return sendMessage(request, key, agent);
  if (path[0] === "tasks" && path.length === 2) {
    const [taskId, operation] = path[1].split(":");
    const task = isUuid(taskId) ? await ownTask(key, taskId) : null;
    if (!task) return notFound();
    if (request.method === "GET" && !operation) return json(await toA2ATask(task));
    if (request.method === "POST" && operation === "cancel") {
      if (isTerminal(task.state)) {
        return problem(400, "task-not-cancelable", "Task Not Cancelable", "The task has already finished.");
      }
      return json(await toA2ATask(await db.transaction((tx) => setTaskState(tx, task.id, "canceled"))));
    }
  }
  return problem(400, "unsupported-operation", "Unsupported Operation", "This operation is not supported.");
}

/** A task is only visible to the key that created it. */
async function ownTask(key: Key, taskId: string, tx: Tx = db): Promise<Task | null> {
  const [task] = await tx
    .select()
    .from(s.tasks)
    .where(and(eq(s.tasks.id, taskId), eq(s.tasks.requesterType, "external"), eq(s.tasks.requesterId, key.id)));
  return task ?? null;
}

async function sendMessage(request: Request, key: Key, agent: Agent): Promise<Response> {
  const parsed = sendSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return problem(400, "invalid-request", "Invalid Request", "Expected a ROLE_USER message with a messageId and text parts.");
  }
  const { message } = parsed.data;
  const text = message.parts.map((p) => p.text).join("\n").trim().slice(0, 8000);
  if (!text) return problem(400, "invalid-request", "Invalid Request", "The message has no text.");
  const actor = `key:${key.id}`;
  const sender = { type: "external" as const, id: key.id };

  const result = await db.transaction(async (tx): Promise<Task | Response> => {
    // Replay protection: a message id seen before returns the task it created, without running anything again.
    const [seen] = await tx
      .select({ taskId: s.externalMessages.taskId })
      .from(s.externalMessages)
      .where(and(eq(s.externalMessages.keyId, key.id), eq(s.externalMessages.messageId, message.messageId)));
    if (seen) return (await ownTask(key, seen.taskId, tx)) ?? notFound();

    const [used] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(s.runs)
      .where(
        and(
          eq(s.runs.agentId, agent.id),
          eq(s.runs.onBehalfOfUserId, actor),
          gte(s.runs.createdAt, new Date(Date.now() - 3_600_000)),
        ),
      );
    if (used.count >= key.hourlyLimit) {
      return problem(429, "rate-limited", "Too Many Requests", "The hourly limit for this key has been reached.");
    }

    let task: Task;
    if (message.taskId) {
      // A follow-up to a task that is waiting for input.
      const waiting = isUuid(message.taskId) ? await ownTask(key, message.taskId, tx) : null;
      if (!waiting) return notFound();
      if (waiting.state !== "input-required") {
        return problem(400, "unsupported-operation", "Unsupported Operation", "The task is not waiting for input.");
      }
      const posted = await postMessage(tx, { conversationId: waiting.conversationId, sender, content: text, trigger: false });
      await enqueueRun(tx, {
        agentId: agent.id,
        triggerType: "message",
        triggerId: posted.id,
        conversationId: waiting.conversationId,
        onBehalfOfUserId: actor,
      });
      task = waiting;
    } else {
      let conversationId = message.contextId;
      if (conversationId) {
        const [member] = isUuid(conversationId)
          ? await tx
              .select()
              .from(s.conversationParticipants)
              .where(
                and(
                  eq(s.conversationParticipants.conversationId, conversationId),
                  eq(s.conversationParticipants.participantType, "external"),
                  eq(s.conversationParticipants.participantId, key.id),
                ),
              )
          : [];
        if (!member) return notFound();
      } else {
        const [conversation] = await tx
          .insert(s.conversations)
          .values({ type: "dm", title: `外部：${key.label}` })
          .returning();
        conversationId = conversation.id;
        await tx.insert(s.conversationParticipants).values([
          { conversationId, participantType: "external", participantId: key.id },
          { conversationId, participantType: "agent", participantId: agent.id },
        ]);
      }
      [task] = await tx
        .insert(s.tasks)
        .values({
          conversationId,
          title: text.split("\n")[0].slice(0, 80),
          description: text,
          requesterType: "external",
          requesterId: key.id,
          // Outside callers are not platform users; their work is accounted to the agent's owner.
          originUserId: agent.ownerId,
          assigneeAgentId: agent.id,
        })
        .returning();
      await postMessage(tx, { conversationId, sender, content: text, trigger: false });
      await enqueueRun(tx, {
        agentId: agent.id,
        triggerType: "task",
        triggerId: task.id,
        conversationId,
        onBehalfOfUserId: actor,
      });
      await emit({ type: "task", users: [agent.ownerId], conversationId }, tx);
    }
    await tx.insert(s.externalMessages).values({ keyId: key.id, messageId: message.messageId, taskId: task.id });
    return task;
  });

  return result instanceof Response ? result : json({ task: await toA2ATask(result) });
}

async function toA2ATask(task: Task) {
  // What the agent last said explains a state that is not "completed": a question, a refusal, a failure.
  const explain = ["input-required", "rejected", "failed"].includes(task.state);
  const [last] = explain
    ? await db
        .select({ id: s.messages.id, content: s.messages.content })
        .from(s.messages)
        .where(and(eq(s.messages.conversationId, task.conversationId), eq(s.messages.senderType, "agent")))
        .orderBy(desc(s.messages.createdAt))
        .limit(1)
    : [];
  return {
    id: task.id,
    contextId: task.conversationId,
    status: {
      state: STATE[task.state],
      timestamp: task.updatedAt.toISOString(),
      ...(last && { message: { messageId: last.id, role: "ROLE_AGENT", parts: [{ text: last.content }] } }),
    },
    artifacts: task.artifact ? [{ artifactId: task.id, name: task.title, parts: [{ text: task.artifact }] }] : [],
  };
}
