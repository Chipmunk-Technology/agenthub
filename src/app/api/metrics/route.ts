import { timingSafeEqual } from "node:crypto";
import { metrics } from "@/server/health";

/** Prometheus scrape target. Off (404) unless METRICS_TOKEN is set; then requires `Authorization: Bearer <token>`. */
export async function GET(request: Request) {
  // Read the request first: that is what makes this route render per request. Reading the environment before it would be
  // done once at build time and the answer (404, no token at build) baked in.
  const given = request.headers.get("authorization")?.replace(/^Bearer /i, "") ?? "";
  const token = process.env.METRICS_TOKEN;
  if (!token) return new Response("Not found", { status: 404 });
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return new Response("Unauthorized", { status: 401 });
  return new Response(await metrics(), { headers: { "Content-Type": "text/plain; version=0.0.4", "Cache-Control": "no-store" } });
}
