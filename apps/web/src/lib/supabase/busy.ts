// What the proxy answers while a session cannot be renewed or looked up: 503, "try again", and never the sign-in page.
//
// Nothing here says that anything was saved. An action (a form, the workbook's saver) gets an error: Next's router throws
// what a text/plain answer says, the saver then says "Not saved yet, we will try again" and keeps her text on the device
// (components/workbook/saver.ts). An interface gets 503, which its callers repeat; a 401 would tell them she signed out.
// A page view gets a small page of its own, without scripts, in all three languages: the proxy does not know hers.

import { NextResponse, type NextRequest } from "next/server";
import en from "@/i18n/locales/en.json";
import hi from "@/i18n/locales/hi.json";
import bo from "@/i18n/locales/bo.json";
import { RENEWAL } from "@/lib/supabase/renewal";

const LANGUAGES = [["en", en.login.busy], ["hi", hi.login.busy], ["bo", bo.login.busy]] as const;

export function busyAnswer(request: NextRequest): NextResponse {
  // By chance up to twice as long, so that a hall does not come back in the same second.
  const seconds = Math.ceil(RENEWAL.retryAfterSeconds * (1 + Math.random()));
  const headers = { "retry-after": String(seconds), "cache-control": "no-store" };
  if (request.headers.has("next-action")) return new NextResponse(en.login.busy.title, { status: 503, headers: { ...headers, "content-type": "text/plain" } });
  if (request.nextUrl.pathname.startsWith("/api/")) return NextResponse.json({ error: "unavailable" }, { status: 503, headers });
  const body = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="${seconds}">
<title>${en.login.busy.title}</title>
<style>body{margin:0;background:#fff;color:#1f2933;font:1rem/1.6 system-ui,sans-serif}main{max-width:32rem;margin:0 auto;padding:2rem 1rem}h1,h2{font-size:1.25rem;margin:0}p{margin:.25rem 0 1.5rem}a{display:inline-block;min-height:44px;line-height:44px;padding:0 1rem;border-radius:6px;background:#0b5d5a;color:#fff;text-decoration:none}</style>
</head>
<body>
<main>
${LANGUAGES.map(([lang, t], i) => `<section lang="${lang}"><h${i ? 2 : 1}>${t.title}</h${i ? 2 : 1}><p>${t.body}</p></section>`).join("\n")}
<a href="">${LANGUAGES.map(([lang, t]) => `<span lang="${lang}">${t.again}</span>`).join(" · ")}</a>
</main>
</body>
</html>`;
  return new NextResponse(body, { status: 503, headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
}
