import { health } from "@/server/health";

/** For the container health check and the uptime monitor: 200 when healthy, 503 when the database or the workers are not. */
export async function GET() {
  const result = await health();
  return Response.json(result, { status: result.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
