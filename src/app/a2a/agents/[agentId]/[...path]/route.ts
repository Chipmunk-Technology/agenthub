import { handleA2A } from "@/server/a2a";

/**
 * A2A v1.0 HTTP+JSON endpoint of one agent:
 *   GET  agent-card.json     public Agent Card
 *   POST message:send        send a message (creates or continues a task)
 *   GET  tasks/{id}          task status and result
 *   POST tasks/{id}:cancel   cancel a task
 * A catch-all route, because ":" cannot appear in a folder name on every filesystem.
 */
async function handler(request: Request, context: RouteContext<"/a2a/agents/[agentId]/[...path]">) {
  const { agentId, path } = await context.params;
  return handleA2A(request, agentId, path);
}

export { handler as GET, handler as POST };
