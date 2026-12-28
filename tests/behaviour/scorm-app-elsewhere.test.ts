// The cookie of the lesson window (WP 7.5) opens that lesson and nothing else on
// the website. A live, valid cookie is sent to every route handler and every
// page there is, and each answers exactly as it answers a stranger. The real
// auth.ts and proxy.ts, against Postgres and a fake Supabase Auth. All text is
// invented.

import "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { appProvider, closeAppDb, phone, request, resetRequest, type AppProvider } from "./_app-api.ts";
import { needsDatabase } from "./_harness.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";

const skip = needsDatabase();
const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { NextRequest } = webRequire("next/server") as typeof import("next/server");
const SRC = resolve(fileURLToPath(import.meta.url), "../../..", "apps/web/src");
const APP = join(SRC, "app");

const walk = (dir: string, name: RegExp) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => name.test(f))
    .sort();
const ROUTES = walk(APP, /(^|\/)route\.tsx?$/);
const PAGES = walk(APP, /(^|\/)page\.tsx$/).filter((f) => !f.startsWith("scorm-app/"));
const load = (file: string) => import(pathToFileURL(join(APP, file)).href) as Promise<Record<string, any>>;

let p: AppProvider;
let w: RttWorld;
/** The module her window is open on, its cookie, and her website sign-in. */
let module_ = "";
let cookie = "";
let web: Record<string, string> = {};

before(async () => {
  if (skip) return;
  p = await appProvider();
  w = await rttWorld("scelse");
  const { insertPackage } = await import("../../apps/web/src/lib/scorm/store.ts");
  module_ = randomUUID();
  await insertPackage(drizzle(w.c), {
    id: module_,
    rttSubjectId: await w.subject({ zoneId: w.zoneId }),
    title: `Module ${w.T}`,
    manifestIdentifier: "x",
    launchPath: "index.html",
    launchQuery: "",
    masteryScore: null,
    launchData: null,
    uploadedByUserId: w.admin.id,
    totalBytes: 1,
    files: [{ path: "index.html", objectKey: `${module_}/0`, sizeBytes: 1 }],
  });
  const s = await p.signedIn(w.teacher.id);
  const ticket = await phone.scormTicket(s.accessToken, module_);
  assert.equal(ticket.status, 200, ticket.raw);
  const { GET } = await import("../../apps/web/src/app/api/scorm/open/route.ts");
  const opened = await GET(new Request(`http://app.test${ticket.body.path}`));
  cookie = /^gml_scorm=([^;]+)/.exec(opened.headers.getSetCookie()[0]!)![1]!;
  resetRequest({ "x-real-ip": "198.19.0.3" });
  const { signInWithPassword } = await import("../../apps/web/src/auth.ts");
  assert.equal((await signInWithPassword(s.user.email, s.user.password)).error, null);
  web = { ...request.cookies };
});
after(async () => {
  if (skip) return;
  await w.cleanup();
  await p.close();
  await closeAppDb();
});

/** What a browser holding these cookies sends; the next-headers stub reads the same jar. */
function holding(cookies: Record<string, string>): Record<string, string> {
  resetRequest({ "x-real-ip": "198.19.0.4" });
  request.cookies = { ...cookies };
  const header = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  return header ? { cookie: header } : {};
}

const valueFor = (name: string): string | string[] => (name.startsWith("...") ? ["index.html"] : name === "entity" ? "sessions" : name === "kind" ? "baseline" : module_);
function address(file: string): { path: string; params: Record<string, string | string[]> } {
  const params: Record<string, string | string[]> = {};
  const parts = file.split("/").slice(0, -1).flatMap((part) => {
    if (part.startsWith("(")) return [];
    const name = /^\[(.+)\]$/.exec(part)?.[1];
    if (!name) return [part];
    const value = valueFor(name);
    params[name.replace("...", "")] = value;
    return [value].flat();
  });
  return { path: `/${parts.join("/")}`, params };
}

/** Times differ between two calls; nothing else may. */
const steady = (text: string) => text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "T").replace(/"(\w*(?:ms|Ms|ts|uptime))":\s*[\d.]+/g, '"$1":0');
const thrown = (err: unknown) => {
  const e = err as { digest?: unknown; name?: string; message?: string };
  return typeof e.digest === "string" && e.digest.startsWith("NEXT_") ? e.digest : `threw ${e.name}: ${e.message}`;
};

async function answer(file: string, method: string, cookies: Record<string, string>): Promise<string> {
  const handler = (await load(file))[method] as (req: Request, ctx: unknown) => Promise<Response>;
  const { path, params } = address(file);
  const headers = new Headers(holding(cookies));
  const body = method === "GET" || method === "HEAD" ? undefined : "{}";
  if (body) headers.set("content-type", "application/json");
  try {
    // `of`: the lesson's own results route also asks whose page is speaking.
    const res = await handler(new NextRequest(`http://app.test${path}?of=${w.teacher.id}`, { method, headers, body }), { params: Promise.resolve(params) });
    const set = res.headers.getSetCookie().map((c) => c.split("=")[0]);
    return JSON.stringify([res.status, res.headers.get("location"), res.headers.get("content-type"), set, steady(await res.text()), request.cookieWrites.map((c) => c.name)]);
  } catch (err) {
    return thrown(err);
  }
}

test("to every route handler the lesson cookie is a stranger, but for the lesson's own two", { skip }, async () => {
  const differ: string[] = [];
  let asked = 0;
  for (const file of ROUTES) {
    const mod = await load(file);
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]) {
      if (typeof mod[method] !== "function") continue;
      asked++;
      const stranger = await answer(file, method, {});
      if ((await answer(file, method, { gml_scorm: cookie })) !== stranger) differ.push(`${method} ${file}`);
    }
  }
  assert.ok(asked > 80, `${asked} handlers asked`);
  assert.deepEqual(differ, ["POST api/scorm/app/[id]/attempts/route.ts", "GET api/scorm/app/[id]/content/[...path]/route.ts"]);
});

async function shown(file: string, cookies: Record<string, string>): Promise<string> {
  const Page = (await load(file)).default as (props: unknown) => unknown;
  const { params } = address(file);
  holding(cookies);
  try {
    const out = await Page({ params: Promise.resolve(params), searchParams: Promise.resolve({}) });
    return `page ${steady(JSON.stringify(out) ?? "")}`;
  } catch (err) {
    return thrown(err);
  }
}

test("to every page it is a stranger too, at the proxy and in the page itself", { skip }, async () => {
  const { auth } = await import("../../apps/web/src/auth.ts");
  const { default: proxy } = await import("../../apps/web/src/proxy.ts");
  holding({ gml_scorm: cookie });
  assert.equal(await auth(), null, "auth() does not know it");

  const at = async (path: string, cookies: Record<string, string>) => {
    const res = await proxy(new NextRequest(`http://app.test${path}`, { headers: holding(cookies) }));
    return JSON.stringify([res.status, res.headers.get("location"), res.headers.get("x-middleware-rewrite")?.replace(/^https?:\/\/[^/]+/, "") ?? null]);
  };
  const differ: string[] = [];
  for (const file of PAGES) {
    const { path } = address(file);
    if ((await at(path, { gml_scorm: cookie })) !== (await at(path, {}))) differ.push(`proxy ${path}`);
    if ((await shown(file, { gml_scorm: cookie })) !== (await shown(file, {}))) differ.push(`page ${path}`);
  }
  assert.ok(PAGES.length > 80, `${PAGES.length} pages asked`);
  assert.deepEqual(differ, []);

  // The comparison does see a sign-in: the same two calls with her website cookies.
  const lesson = "(authenticated)/scorm/[id]/page.tsx";
  assert.notEqual(await shown(lesson, web), await shown(lesson, {}));
  assert.notEqual(await at(`/scorm/${module_}`, web), await at(`/scorm/${module_}`, {}));
});

test("nothing but the lesson's own page and routes reads the cookie", { skip: false }, () => {
  const readers = walk(SRC, /\.tsx?$/).filter((f) => /gml_scorm|LAUNCH_COOKIE|launchViewer|@\/lib\/scorm\/launch/.test(readFileSync(join(SRC, f), "utf8")));
  assert.deepEqual(readers, [
    "app/api/app/v1/scorm/[id]/ticket/route.ts",
    "app/api/scorm/app/[id]/attempts/route.ts",
    "app/api/scorm/app/[id]/content/[...path]/route.ts",
    "app/api/scorm/open/route.ts",
    "app/scorm-app/[id]/page.tsx",
    "lib/scorm/launch.ts",
  ]);
});
