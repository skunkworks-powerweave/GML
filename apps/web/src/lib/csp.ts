// The Content-Security-Policy, built per request by proxy.ts (which explains
// each directive and why the policy cannot live in Caddy).
//
// DEVELOPMENT ONLY: 'unsafe-eval' and ws:. React's development build uses
// eval() to rebuild server error stacks in the browser, and `next dev`'s hot
// reload opens a websocket. With the production policy both were blocked, so
// under `next dev` pages rendered but never hydrated. Next's own guide
// (node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md)
// allows 'unsafe-eval' in development for exactly this. Only NODE_ENV ===
// "development" gets it: `next start`, the production image and every other
// value get the strict policy. tests/behaviour/csp.test.ts pins both sides.
//
// upgrade-insecure-requests ONLY WHEN THE SITE IS SERVED OVER HTTPS. The
// directive makes the browser fetch every http: URL the page asks for over
// https instead -- including the target of a redirect. Behind TLS that is the
// point. On a plain-http origin there is no https to upgrade to. On a LAN
// address (the demo opened from a phone) every script, stylesheet and font
// went to https and failed, so no page ran. On http://localhost, which
// Chromium otherwise leaves alone, a redirect was still upgraded: every Link
// prefetch the proxy answered with a redirect (a locked menu's /dashboard and
// /inbox, sent to /settings?password=required) was followed to
// https://localhost:<port> and failed with ERR_SSL_PROTOCOL_ERROR (found in
// spec 172 W7). So the caller says whether the origin is secure, by
// isSecureOrigin() -- the rule the session cookie's Secure attribute follows
// (lib/supabase/cookies.ts) -- and the directive is sent only then.
// Production (APP_URL https) keeps it. tests/behaviour/csp.test.ts pins both.

// Relative, not "@/": tests/behaviour/csp.test.ts imports this module with no
// path-alias hook installed.
import { SCORM_SANDBOX } from "./scorm/sandbox";

/** `secureOrigin`: isSecureOrigin(APP_URL, x-forwarded-proto) for the request. */
export function buildCsp(nonce: string, secureOrigin: boolean): string {
  const isDev = process.env.NODE_ENV === "development";
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://*.supabase.co";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${supabase}`, // i18n-ignore: a CSP directive, sent to browsers, never shown
    `media-src 'self' blob: ${supabase}`, // i18n-ignore: a CSP directive, sent to browsers, never shown
    `connect-src 'self' ${supabase} wss://*.supabase.co${isDev ? " ws:" : ""}`, // i18n-ignore: a CSP directive, sent to browsers, never shown
    "font-src 'self' data:", // i18n-ignore: a CSP directive, sent to browsers, never shown
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    ...(secureOrigin ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

/**
 * The policy for SCORM package files, and ONLY for them
 * (app/api/scorm/content/.../route.ts, which proxy.ts's matcher excludes so
 * that buildCsp's policy is not sent alongside -- both would be enforced).
 *
 * Authoring tools emit inline <script> and handlers, and several eval(), so
 * script-src permits both; a nonce is impossible (the markup is the
 * package's, not ours) and would make browsers ignore 'unsafe-inline'.
 * Everything is 'self': a package is self-contained, and nothing in it may
 * load from or report to another host. Workers from the package or blob: are
 * allowed; a SERVICE worker is refused by the route itself.
 * upgrade-insecure-requests follows `secureOrigin` as in buildCsp.
 */
export function buildScormContentCsp(secureOrigin: boolean): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", // i18n-ignore: a CSP directive, sent to browsers, never shown
    "media-src 'self' data: blob:", // i18n-ignore: a CSP directive, sent to browsers, never shown
    "font-src 'self' data:", // i18n-ignore: a CSP directive, sent to browsers, never shown
    "connect-src 'self'",
    "worker-src 'self' blob:", // i18n-ignore: a CSP directive, sent to browsers, never shown
    "frame-src 'self'",
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    `sandbox ${SCORM_SANDBOX}`,
    ...(secureOrigin ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}
