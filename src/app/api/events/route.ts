import { auth } from "@/server/auth";
import { subscribe } from "@/server/events";

/** Server-Sent Events: pushes "something you can see changed" to the signed-in user's browser. */
export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const userId = session.user.id;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          // The client went away between the event and the write.
        }
      };
      // Only events addressed to this user are forwarded, and only ids, never content.
      const unsubscribe = subscribe((event) => {
        if (event.users !== "*" && !event.users.includes(userId)) return;
        send(`data: ${JSON.stringify({ type: event.type, conversationId: event.conversationId, agentId: event.agentId })}\n\n`);
      });
      const ping = setInterval(() => send(": ping\n\n"), 25_000);
      request.signal.addEventListener("abort", () => {
        unsubscribe();
        clearInterval(ping);
        try {
          controller.close();
        } catch {}
      });
      send(": connected\n\n");
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
