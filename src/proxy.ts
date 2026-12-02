import { NextResponse, type NextRequest } from "next/server";

/**
 * Security headers that depend on runtime configuration (the fixed ones live in next.config.ts).
 *
 * Known deviation from a strict CSP (nonce- or hash-based script-src, which I believe ASVS 5.0 asks for at level 2; the requirement text could not be fetched, so its ID is not cited): scripts allow 'unsafe-inline'.
 * Next.js streams Suspense content with inline scripts, and nonces would force every page to render per
 * request, which Next.js documents as incompatible with Partial Prerendering / Cache Components (both in use).
 * Next's experimental SRI mode pins only external files, so it did not help: the first attempt left every
 * Suspense boundary hidden. What the policy still does: no script, style, font, image, form or connection to any
 * other origin; no plugins; no <base>; no framing. Upgrade when Next.js supports hashes for inline scripts.
 * Styles keep 'unsafe-inline' because React and Tailwind emit inline style attributes.
 *
 * CSP_MODE=report-only reports violations (to the browser console) without blocking: use it for a first
 * rollout of any change to this policy. Default is to enforce.
 */
export function proxy(request: NextRequest) {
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

  const response = NextResponse.next();
  response.headers.set(
    process.env.CSP_MODE === "report-only" ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy",
    policy,
  );
  // Microphone stays available to this origin for the meeting hall; everything else is off.
  response.headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=(), payment=(), usb=()");
  // Only over HTTPS, otherwise a browser would pin localhost development to HTTPS.
  if (https) response.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  void request;
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
