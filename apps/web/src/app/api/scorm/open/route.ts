// GET /api/scorm/open?ticket=... -- the first request of the browser window the
// phone app opens (WP 7.5; lib/scorm/launch.ts). The ticket is the credential: it
// works once, for 60 seconds. It is a query parameter so that the edge can blank
// it in its logs (docker/Caddyfile, query_secrets); nothing here writes it
// anywhere. Used, too late, unknown: one plain page, the same for all.

import { getTranslations } from "next-intl/server";
import { LOCALE_HTML_LANG, SUPPORTED_LOCALES } from "@/i18n/config";
import { LAUNCH_COOKIE, openTicket } from "@/lib/scorm/launch";
import { isSecureOrigin } from "@/lib/supabase/cookies";

export const dynamic = "force-dynamic";

const PRIVATE = { "Cache-Control": "no-store" };

/** Who she is cannot be known here, so it says what to do in all three languages. */
async function gone(): Promise<Response> {
  const lines = await Promise.all(
    SUPPORTED_LOCALES.map(async (locale) => `<p lang="${LOCALE_HTML_LANG[locale]}">${(await getTranslations({ locale, namespace: "rtt" }))("scorm.reopen")}</p>`),
  );
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>Goldenmile RTT LMS</title></head><body><main>${lines.join("")}</main></body></html>`;
  return new Response(html, { status: 410, headers: { ...PRIVATE, "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
}

export async function GET(req: Request) {
  const opened = await openTicket(new URL(req.url).searchParams.get("ticket") ?? "");
  if (!opened) return gone();
  const at = `/scorm-app/${opened.packageId}`;
  const secure = isSecureOrigin(process.env.APP_URL, req.headers.get("x-forwarded-proto")) ? "; Secure" : "";
  const headers = new Headers({ ...PRIVATE, Location: at });
  // Sent to the window's page and routes and nowhere else; the server holds it to this module. The paths do not
  // name the module on purpose: the next one opened replaces this cookie, because a path is no wall between
  // modules (a module's script, on our address, could otherwise use every lesson cookie the browser holds).
  // No Max-Age: it goes when the browser does; the server refuses it after 4 hours.
  for (const path of ["/scorm-app", "/api/scorm/app"]) {
    headers.append("Set-Cookie", `${LAUNCH_COOKIE}=${opened.cookie}; Path=${path}; HttpOnly; SameSite=Lax${secure}`);
  }
  return new Response(null, { status: 303, headers });
}

// Next answers HEAD with GET by itself, which would use the ticket up.
export function HEAD() {
  return new Response(null, { status: 405, headers: PRIVATE });
}
