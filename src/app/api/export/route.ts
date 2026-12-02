import { auth } from "@/server/auth";
import { exportUserData } from "@/server/data-export";

/** Downloads the signed-in user's own data as a zip. */
export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const { filename, data } = await exportUserData(session.user.id);
  return new Response(Buffer.from(data), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
