import { NextResponse, type NextRequest } from "next/server";
import { defaultLocale, hasLocale, LOCALE_COOKIE, negotiate, stripLocale, type Locale } from "./i18n/config";

/**
 * Two jobs on every page request: pick the language, and set the security headers that depend on runtime configuration
 * (the fixed ones live in next.config.ts).
 *
 * LANGUAGE. The default language has no prefix (/chat), the others do (/en/chat). Without a prefix the visitor's saved choice
 * (cookie) or browser language decides: the default is served in place (rewritten to /zh-Hant/chat), another language redirects
 * to its prefixed address. Server code may therefore redirect to plain paths such as "/login" and still end up in the right language.
 *
 * CONTENT-SECURITY-POLICY has no nonce: nonces force every page to render per request, which Next.js documents as incompatible
 * with Partial Prerendering / Cache Components (both in use). Known deviation from a strict CSP (nonce- or hash-based script-src,
 * which I believe ASVS 5.0 asks for at level 2; the requirement text could not be fetched, so its ID is not cited): scripts allow
 * 'unsafe-inline'. Next's experimental SRI mode pins only external files, so it did not help: the first attempt left every Suspense
 * boundary hidden. What the policy still does: no script, style, font, image, form or connection to any other origin; no plugins;
 * no <base>; no framing. Styles keep 'unsafe-inline' because React and Tailwind emit inline style attributes.
 * CSP_MODE=report-only reports violations without blocking: use it for a first rollout of any change to this policy.
 */

// Not pages: API, agent endpoints, well-known files, icons, the service worker and the manifest are served as they are.
const NOT_A_PAGE = /^\/(?:api|a2a|_next|icons|\.well-known)(?:\/|$)|^\/(?:sw\.js|manifest\.webmanifest|favicon\.ico)$/;

function route(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  if (NOT_A_PAGE.test(pathname)) return NextResponse.next();

  const { locale: prefixed, path } = stripLocale(pathname);

  // /zh-Hant/chat is the same page as /chat: keep one address for it.
  if (prefixed === defaultLocale) return NextResponse.redirect(new URL(`${path}${search}`, request.url), 308);

  const requestHeaders = new Headers(request.headers);
  if (prefixed) {
    requestHeaders.set("x-locale", prefixed);
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    // Remember the choice, so plain links and redirects (/login) come back to this language.
    // Not for the offline page: the service worker fetches every language's copy in the background, and that must not change the visitor's language.
    if (path !== "/offline" && request.cookies.get(LOCALE_COOKIE)?.value !== prefixed) response.cookies.set(LOCALE_COOKIE, prefixed, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
    return response;
  }

  const saved = request.cookies.get(LOCALE_COOKIE)?.value;
  const preferred: Locale = hasLocale(saved) ? saved : negotiate(request.headers.get("accept-language"));
  if (preferred !== defaultLocale) return NextResponse.redirect(new URL(`/${preferred}${pathname === "/" ? "" : pathname}${search}`, request.url));

  requestHeaders.set("x-locale", defaultLocale);
  const response = NextResponse.rewrite(new URL(`/${defaultLocale}${pathname === "/" ? "" : pathname}${search}`, request.url), { request: { headers: requestHeaders } });
  // Remember the first decision. Without this, a later request that carries no or a different Accept-Language (the client router's own fetches
  // are not always identical to the page request) could flip the language in the middle of a visit.
  if (!hasLocale(saved)) response.cookies.set(LOCALE_COOKIE, defaultLocale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  return response;
}

export function proxy(request: NextRequest) {
  const response = route(request);
  // A redirect has no page to protect.
  if (response.headers.has("location")) return response;

  const dev = process.env.NODE_ENV !== "production";
  const https = (process.env.BETTER_AUTH_URL ?? "").startsWith("https://");
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    // Self only: voice and video servers are added when the meeting hall adds them.
    "connect-src 'self'",
    "media-src 'self' blob:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");

  response.headers.set(process.env.CSP_MODE === "report-only" ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy", policy);
  // Microphone stays available to this origin for the meeting hall; everything else is off.
  response.headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=(), payment=(), usb=()");
  // Only over HTTPS, otherwise a browser would pin localhost development to HTTPS.
  if (https) response.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  return response;
}

export const config = {
  // Prefetch requests are included: without the rewrite, a prefetch of /chat would find no page.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
