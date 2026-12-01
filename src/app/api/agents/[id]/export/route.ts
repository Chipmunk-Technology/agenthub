import { auth } from "@/server/auth";
import { HubError, isUuid } from "@/server/errors";
import { exportAgent } from "@/server/portable";

/** Downloads an agent's workspace as a zip. Owner only. */
export async function GET(request: Request, context: RouteContext<"/api/agents/[id]/export">) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const { id } = await context.params;
  try {
    if (!isUuid(id)) throw new HubError("not found");
    const { filename, data } = await exportAgent(session.user.id, id);
    return new Response(Buffer.from(data), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof HubError) return new Response("Not found", { status: 404 });
    throw error;
  }
}
