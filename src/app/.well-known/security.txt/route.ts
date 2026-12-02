/**
 * RFC 9116 security.txt: where to report a vulnerability. Off (404) until SECURITY_CONTACT is set
 * to the address that will actually be read, for example security@example.com.
 */
export async function GET(request: Request) {
  // Touching the request makes this route render per request; otherwise the environment is read once at build time.
  const host = request.headers.get("host");
  void host;
  const contact = process.env.SECURITY_CONTACT;
  if (!contact) return new Response("Not found", { status: 404 });
  const base = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
  // The file must expire; renewing it is automatic because it is generated on each request.
  const expires = new Date(Date.now() + 180 * 24 * 3600_000).toISOString();
  const body = [
    `Contact: mailto:${contact}`,
    `Expires: ${expires}`,
    "Preferred-Languages: zh, en",
    `Canonical: ${base}/.well-known/security.txt`,
    "",
  ].join("\n");
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
