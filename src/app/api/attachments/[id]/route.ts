import { auth } from "@/server/auth";
import { HubError, isUuid } from "@/server/errors";
import { readAttachment } from "@/server/social";

// Only these are sent with their real type, so the browser can show them in an <img>.
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** Serves a message attachment to someone who may read the conversation it belongs to. */
export async function GET(request: Request, context: RouteContext<"/api/attachments/[id]">) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const { id } = await context.params;
  try {
    if (!isUuid(id)) throw new HubError("not found");
    const file = await readAttachment(session.user.id, id);
    return new Response(new Uint8Array(file.data), {
      headers: {
        // Uploaded files are never rendered as documents on this origin: always a download, never sniffed.
        "Content-Type": IMAGE_TYPES.has(file.mimeType) ? file.mimeType : "application/octet-stream",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    if (error instanceof HubError) return new Response("Not found", { status: 404 });
    throw error;
  }
}
