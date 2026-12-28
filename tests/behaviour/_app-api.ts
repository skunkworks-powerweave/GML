// The phone app's API (/api/app/v1), driven as a phone drives it: the real
// routes, guard and auth.ts, against ./_fake_gotrue.ts for Supabase Auth and the
// test database for the rest.
//
// The people and the content come from _workbook-world.ts, which loads _ui.ts,
// whose hook puts a stub in the place of auth.ts. Here auth.ts IS what is
// tested, so the last hook registered (it is asked first) puts it back, and
// with it the login action the app's sign-in is compared with.
//
// Every answer that `phone` gets is read by its contract in
// packages/shared/src/api-contracts/app, so no test has to say so.

import "./_workbook-world.js";
import { closeAppDb, request, resetRequest, webRequire } from "./_auth-harness.ts";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { ZodTypeAny } from "zod";
import { connect } from "./_harness.js";
import { ensureAuthSessionsTable, fakeGoTrue } from "./_fake_gotrue.ts";
import { appError } from "../../packages/shared/src/api-contracts/app/common.ts";
import { sessionResponse, type SessionResponse } from "../../packages/shared/src/api-contracts/app/session.ts";
import { bootstrapResponse, type BootstrapResponse } from "../../packages/shared/src/api-contracts/app/bootstrap.ts";
import { versionResponse, type VersionResponse } from "../../packages/shared/src/api-contracts/app/versions.ts";
import { downloadResponse, playResponse } from "../../packages/shared/src/api-contracts/app/media.ts";
import { syncResponse, type SyncResponse } from "../../packages/shared/src/api-contracts/app/sync.ts";
import { rttHomeResponse, rttLessonResponse, rttSubjectResponse } from "../../packages/shared/src/api-contracts/app/rtt.ts";
import { rttDownloadResponse, rttMediaResponse, rttPlayResponse, type RttDownloadResponse, type RttMediaResponse, type RttPlayResponse } from "../../packages/shared/src/api-contracts/app/rtt-media.ts";
import { scormTicketResponse, type ScormTicketResponse } from "../../packages/shared/src/api-contracts/app/scorm.ts";
import {
  consentResponse, consentSent, decisionResponse, notificationsMarked, notificationsResponse, progressResponse, reviewResponse, reviewsResponse, surveyResponse, surveySaved,
} from "../../packages/shared/src/api-contracts/app/ascend.ts";

export { closeAppDb, request, resetRequest, webRequire };

const REAL = /(?:^@|\/apps\/web\/src)(\/auth|\/app\/login\/actions)(?:\.ts)?$/;
registerHooks({
  resolve(specifier, context, nextResolve) {
    const real = REAL.exec(specifier.replaceAll("\\", "/"))?.[1];
    if (!real) return nextResolve(specifier, context);
    // As a file beside it is resolved, so that it is compiled and loaded in the same way.
    const beside = nextResolve("@/lib/ids", context);
    return { ...beside, url: beside.url.replace("/lib/ids.ts", `${real}.ts`), shortCircuit: true };
  },
});

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
type Module = Partial<Record<"GET" | "POST" | "DELETE", Handler>>;
const ROUTES = {
  session: () => import("../../apps/web/src/app/api/app/v1/session/route.ts"),
  bootstrap: () => import("../../apps/web/src/app/api/app/v1/bootstrap/route.ts"),
  versions: () => import("../../apps/web/src/app/api/app/v1/versions/[id]/route.ts"),
  media: () => import("../../apps/web/src/app/api/app/v1/media/[id]/download/route.ts"),
  play: () => import("../../apps/web/src/app/api/app/v1/media/[id]/play/route.ts"),
  file: () => import("../../apps/web/src/app/api/app/v1/media/[id]/file/route.ts"),
  sync: () => import("../../apps/web/src/app/api/app/v1/sync/route.ts"),
  devices: () => import("../../apps/web/src/app/api/app/v1/devices/route.ts"),
  files: () => import("../../apps/web/src/app/api/app/v1/files/route.ts"),
  "files/[id]": () => import("../../apps/web/src/app/api/app/v1/files/[id]/route.ts"),
  "quizzes/none/start": () => import("../../apps/web/src/app/api/app/v1/quizzes/[slug]/start/route.ts"),
  "quizzes/none/submit": () => import("../../apps/web/src/app/api/app/v1/quizzes/[slug]/submit/route.ts"),
  "quizzes/none/result/none": () => import("../../apps/web/src/app/api/app/v1/quizzes/[slug]/result/[submissionId]/route.ts"),
  rtt: () => import("../../apps/web/src/app/api/app/v1/rtt/route.ts"),
  rttSubject: () => import("../../apps/web/src/app/api/app/v1/rtt/subjects/[id]/route.ts"),
  rttLesson: () => import("../../apps/web/src/app/api/app/v1/rtt/lessons/[id]/route.ts"),
  rttMedia: () => import("../../apps/web/src/app/api/app/v1/rtt/media/route.ts"),
  rttReading: () => import("../../apps/web/src/app/api/app/v1/rtt/readings/[id]/file/route.ts"),
  rttPlay: () => import("../../apps/web/src/app/api/app/v1/rtt/lessons/[id]/play/route.ts"),
  rttDownload: () => import("../../apps/web/src/app/api/app/v1/rtt/lessons/[id]/download/route.ts"),
  scormTicket: () => import("../../apps/web/src/app/api/app/v1/scorm/[id]/ticket/route.ts"),
} as unknown as Record<string, () => Promise<Module>>;
const CONTRACT: Record<string, ZodTypeAny> = { session: sessionResponse, bootstrap: bootstrapResponse, versions: versionResponse, media: downloadResponse, play: playResponse, sync: syncResponse, rtt: rttHomeResponse, rttSubject: rttSubjectResponse, rttLesson: rttLessonResponse, scormTicket: scormTicketResponse };

Object.assign(CONTRACT, { rttMedia: rttMediaResponse, rttPlay: rttPlayResponse, rttDownload: rttDownloadResponse });

export type Answer<T = Record<string, unknown>> = { status: number; error?: string; body: T; raw: string; headers: Headers };
export type Tokens = Pick<SessionResponse, "accessToken" | "refreshToken">;

/** An address of its own, so that no limit is shared with another test or an earlier run. */
export const freshIp = () => {
  const ip = `198.19.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`;
  used.add(ip);
  return ip;
};
const used = new Set<string>();

/** One request. `token` goes into the Authorization header; `cookies` are what a browser would send with it. */
async function send<T>(
  route: keyof typeof ROUTES,
  method: "GET" | "POST" | "DELETE",
  o: { id?: string; query?: string; token?: string | null; json?: unknown; headers?: Record<string, string>; ip?: string; cookies?: Record<string, string> } = {},
): Promise<Answer<T>> {
  resetRequest({ "x-real-ip": o.ip ?? freshIp() });
  request.cookies = { ...o.cookies };
  const path = route === "rttReading" ? `rtt/readings/${o.id}/file` : route === "rttPlay" ? `rtt/lessons/${o.id}/play` : route === "rttDownload" ? `rtt/lessons/${o.id}/download` : route === "rttMedia" ? "rtt/media" : route === "versions" ? `versions/${o.id}` : route === "media" ? `media/${o.id}/download` : route === "file" ? `media/${o.id}/file` : route === "play" ? `media/${o.id}/play` : route === "rttSubject" ? `rtt/subjects/${o.id}` : route === "rttLesson" ? `rtt/lessons/${o.id}` : route === "scormTicket" ? `scorm/${o.id}/ticket` : route;
  const headers = new Headers(o.headers);
  if (o.token) headers.set("authorization", `Bearer ${o.token}`);
  if (o.cookies) headers.set("cookie", Object.entries(o.cookies).map(([k, v]) => `${k}=${v}`).join("; "));
  if (o.json !== undefined) headers.set("content-type", "application/json");
  const body = o.json === undefined ? undefined : typeof o.json === "string" ? o.json : JSON.stringify(o.json);
  const req = new Request(`http://app.test/api/app/v1/${path}${o.query ?? ""}`, { method, headers, body });
  const res = await (await ROUTES[route]!())[method]!(req, { params: Promise.resolve(route.startsWith("quizzes/") ? { slug: "none", submissionId: "none" } : o.id === undefined ? {} : { id: o.id }) });
  const raw = await res.text();
  if (request.cookieWrites.length || res.headers.has("set-cookie")) throw new Error(`${method} ${path} wrote a cookie`);
  // A file is not an answer of the contract: only its refusals are.
  if (!raw || ((route === "file" || route === "rttReading") && res.ok)) return { status: res.status, body: {} as T, raw, headers: res.headers };
  const contract = res.ok ? CONTRACT[route]! : appError;
  const parsed = contract.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error(`${method} ${path} (${res.status}) breaks its contract: ${JSON.stringify(parsed.error.issues.slice(0, 5))}`);
  return { status: res.status, error: res.ok ? undefined : (parsed.data as { error: string }).error, body: parsed.data as T, raw, headers: res.headers };
}
type Options = NonNullable<Parameters<typeof send>[2]>;

export const phone = {
  signIn: (email: string, password: string, o: Options = {}) => send<SessionResponse>("session", "POST", { json: { email, password }, ...o }),
  refresh: (refreshToken: string, o: Options = {}) => send<SessionResponse>("session", "POST", { json: { refreshToken }, ...o }),
  post: (json: unknown, o: Options = {}) => send<SessionResponse>("session", "POST", { json, ...o }),
  signOut: (token: string | null, o: Options = {}) => send("session", "DELETE", { token, ...o }),
  bootstrap: (token: string | null, o: Options = {}) => send<BootstrapResponse>("bootstrap", "GET", { token, ...o }),
  version: (token: string | null, id: string, o: Options = {}) => send<VersionResponse>("versions", "GET", { token, id, ...o }),
  download: (token: string | null, id: string, o: Options = {}) => send<{ url: string }>("media", "GET", { token, id, ...o }),
  file: (token: string | null, id: string, o: Options = {}) => send("file", "GET", { token, id, ...o }),
  play: (token: string | null, id: string, o: Options = {}) => send<{ url: string; expiresAt: string }>("play", "GET", { token, id, ...o }),
  sync: (token: string | null, json: unknown, o: Options = {}) => send<SyncResponse>("sync", "POST", { token, json, ...o }),
  device: (token: string | null, json: unknown, o: Options = {}) => send("devices", "POST", { token, json, ...o }),
  deviceGone: (token: string | null, json: unknown, o: Options = {}) => send("devices", "DELETE", { token, json, ...o }),
  rtt: (token: string | null, o: Options = {}) => send("rtt", "GET", { token, ...o }),
  rttSubject: (token: string | null, id: string, o: Options = {}) => send("rttSubject", "GET", { token, id, ...o }),
  rttLesson: (token: string | null, id: string, o: Options = {}) => send("rttLesson", "GET", { token, id, ...o }),
  rttMedia: (token: string | null, o: Options = {}) => send<RttMediaResponse>("rttMedia", "GET", { token, ...o }),
  rttReading: (token: string | null, id: string, o: Options = {}) => send("rttReading", "GET", { token, id, ...o }),
  rttPlay: (token: string | null, id: string, o: Options = {}) => send<RttPlayResponse>("rttPlay", "GET", { token, id, ...o }),
  rttDownload: (token: string | null, id: string, o: Options = {}) => send<RttDownloadResponse>("rttDownload", "GET", { token, id, ...o }),
  scormTicket: (token: string | null, id: string, o: Options = {}) => send<ScormTicketResponse>("scormTicket", "POST", { token, id, ...o }),
};

// The routes of the ASCEND screens, by method and path after /api/app/v1. Documents answer with a file.
const SCREENS: [method: "GET" | "POST", path: RegExp, params: string[], route: () => Promise<unknown>, contract: ZodTypeAny | null][] = [
  ["GET", /^notifications$/, [], () => import("../../apps/web/src/app/api/app/v1/notifications/route.ts"), notificationsResponse],
  ["POST", /^notifications\/read$/, [], () => import("../../apps/web/src/app/api/app/v1/notifications/read/route.ts"), notificationsMarked],
  ["GET", /^survey\/([^/]+)$/, ["kind"], () => import("../../apps/web/src/app/api/app/v1/survey/[kind]/route.ts"), surveyResponse],
  ["POST", /^survey\/([^/]+)$/, ["kind"], () => import("../../apps/web/src/app/api/app/v1/survey/[kind]/route.ts"), surveySaved],
  ["GET", /^consent$/, [], () => import("../../apps/web/src/app/api/app/v1/consent/route.ts"), consentResponse],
  ["POST", /^consent$/, [], () => import("../../apps/web/src/app/api/app/v1/consent/route.ts"), consentSent],
  ["GET", /^reviews$/, [], () => import("../../apps/web/src/app/api/app/v1/reviews/route.ts"), reviewsResponse],
  ["GET", /^reviews\/([^/]+)$/, ["id"], () => import("../../apps/web/src/app/api/app/v1/reviews/[id]/route.ts"), reviewResponse],
  ["POST", /^reviews\/([^/]+)\/decision$/, ["id"], () => import("../../apps/web/src/app/api/app/v1/reviews/[id]/decision/route.ts"), decisionResponse],
  ["GET", /^documents\/([^/]+)$/, ["id"], () => import("../../apps/web/src/app/api/app/v1/documents/[id]/route.ts"), null],
  ["GET", /^progress$/, [], () => import("../../apps/web/src/app/api/app/v1/progress/route.ts"), progressResponse],
];

/** One request to a route of SCREENS, checked against its contract as `send` checks the others. */
export async function screen<T = any>(method: "GET" | "POST", path: string, o: { token?: string | null; json?: unknown } = {}): Promise<Answer<T>> {
  resetRequest({ "x-real-ip": freshIp() });
  request.cookies = {};
  const url = new URL(`http://app.test/api/app/v1/${path}`);
  const at = url.pathname.slice("/api/app/v1/".length);
  const found = SCREENS.find(([m, re]) => m === method && re.test(at));
  if (!found) throw new Error(`no route ${method} ${at}`);
  const [, re, names, load, contract] = found;
  const params = Object.fromEntries(re.exec(at)!.slice(1).map((v, i) => [names[i]!, v]));
  const headers = new Headers();
  if (o.token) headers.set("authorization", `Bearer ${o.token}`);
  if (o.json !== undefined) headers.set("content-type", "application/json");
  const body = o.json === undefined ? undefined : typeof o.json === "string" ? o.json : JSON.stringify(o.json);
  const mod = (await load()) as Record<string, (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>>;
  const res = await mod[method]!(new Request(url, { method, headers, body }), { params: Promise.resolve(params) });
  const raw = await res.text();
  if (request.cookieWrites.length || res.headers.has("set-cookie")) throw new Error(`${method} ${at} wrote a cookie`);
  if (!contract && res.ok) return { status: res.status, body: {} as T, raw, headers: res.headers };
  const parsed = (res.ok ? contract! : appError).safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error(`${method} ${at} (${res.status}) breaks its contract: ${JSON.stringify(parsed.error.issues.slice(0, 5))}`);
  return { status: res.status, error: res.ok ? undefined : (parsed.data as { error: string }).error, body: parsed.data as T, raw, headers: res.headers };
}

/** For the table below: the ids matter only once somebody is let in. */
const SCREEN_PATHS: ["GET" | "POST", string, string][] = [
  ["GET", "notifications", "notifications"],
  ["POST", "notifications/read", "notifications/read"],
  ["GET", "survey/{kind}", "survey/baseline"],
  ["POST", "survey/{kind}", "survey/baseline"],
  ["GET", "consent", "consent"],
  ["POST", "consent", "consent"],
  ["GET", "reviews", "reviews"],
  ["GET", "reviews/{id}", `reviews/${randomUUID()}`],
  ["POST", "reviews/{id}/decision", `reviews/${randomUUID()}/decision`],
  ["GET", "documents/{id}", `documents/${randomUUID()}`],
  ["GET", "progress", "progress"],
];

/** Every route with a token, for a table: the ids matter only once somebody is let in. */
export const EVERY_ROUTE: [string, (token: string | null, o?: Options) => Promise<Answer<unknown>>][] = [
  ["GET bootstrap", (t, o) => phone.bootstrap(t, o)],
  ["GET versions/{id}", (t, o) => phone.version(t, randomUUID(), o)],
  ["GET media/{id}/download", (t, o) => phone.download(t, randomUUID(), o)],
  ["GET media/{id}/file", (t, o) => phone.file(t, randomUUID(), o)],
  ["GET media/{id}/play", (t, o) => phone.play(t, randomUUID(), o)],
  ["POST sync", (t, o) => phone.sync(t, { deviceId: randomUUID(), sentAt: new Date().toISOString(), cursor: null, changes: [] }, o)],
  ["POST devices", (t, o) => phone.device(t, { deviceId: randomUUID(), platform: "android", appVersion: "1.0.0", pushToken: null }, o)],
  ["DELETE devices", (t, o) => phone.deviceGone(t, { deviceId: randomUUID() }, o)],
  // Refusals only here; what they answer is in app-files.test.ts.
  ["POST files", (t, o) => send("files", "POST", { token: t, ...o })],
  ["DELETE files/{id}", (t, o) => send("files/[id]", "DELETE", { token: t, id: randomUUID(), ...o })],
  ["DELETE session", (t, o) => phone.signOut(t, o)],
  // Refusals only here; what they answer is in app-api-quizzes.test.ts.
  ["POST quizzes/{slug}/start", (t, o) => send("quizzes/none/start", "POST", { token: t, ...o })],
  ["POST quizzes/{slug}/submit", (t, o) => send("quizzes/none/submit", "POST", { token: t, json: {}, ...o })],
  ["GET quizzes/{slug}/result/{submissionId}", (t, o) => send("quizzes/none/result/none", "GET", { token: t, ...o })],
  ["GET rtt", (t, o) => phone.rtt(t, o)],
  ["GET rtt/subjects/{id}", (t, o) => phone.rttSubject(t, randomUUID(), o)],
  ["POST scorm/{id}/ticket", (t, o) => phone.scormTicket(t, randomUUID(), o)],
  ["GET rtt/lessons/{id}", (t, o) => phone.rttLesson(t, randomUUID(), o)],
  ["GET rtt/media", (t, o) => phone.rttMedia(t, o)],
  ["GET rtt/readings/{id}/file", (t, o) => phone.rttReading(t, randomUUID(), o)],
  ["GET rtt/lessons/{id}/play", (t, o) => phone.rttPlay(t, randomUUID(), o)],
  ["GET rtt/lessons/{id}/download", (t, o) => phone.rttDownload(t, randomUUID(), o)],
  ...SCREEN_PATHS.map(([method, name, path]): [string, (token: string | null) => Promise<Answer<unknown>>] => [`${method} ${name}`, (token) => screen(method, path, { token, json: method === "POST" ? {} : undefined })]),
];

/** The provider and its database rows, with the token hook of _post/004, and the switch on. */
export async function appProvider() {
  const pg: Client = await connect();
  await ensureAuthSessionsTable(pg);
  const fake = await fakeGoTrue({
    sessionTable: pg,
    hook: async (id) => {
      const { rows } = await pg.query("SELECT role, active, deleted_at, name FROM users WHERE id = $1", [id]);
      const p = rows[0];
      return p && p.active && !p.deleted_at ? { role: p.role, name: p.name } : { error: { http_code: 403, message: "This account is not active." } };
    },
  });
  const restore = fake.install();
  const was = process.env.APP_API;
  process.env.APP_API = "on";
  const known: string[] = [];

  /** A login at the provider for a users row that exists. */
  const account = async (userId: string, appMetadata: Record<string, unknown> = {}) => {
    const { rows } = await pg.query("SELECT email FROM users WHERE id = $1", [userId]);
    known.push(userId);
    return fake.addUser({ id: userId, email: rows[0].email, password: `pw-${randomUUID()}`, appMetadata });
  };
  /** The same, signed in on a phone. */
  const signedIn = async (userId: string): Promise<Tokens & { user: Awaited<ReturnType<typeof account>> }> => {
    const user = await account(userId);
    const r = await phone.signIn(user.email, user.password);
    if (r.status !== 200) throw new Error(`sign-in answered ${r.status} ${r.error}`);
    return { accessToken: r.body.accessToken, refreshToken: r.body.refreshToken, user };
  };
  const sessionIdOf = (accessToken: string) => (JSON.parse(Buffer.from(accessToken.split(".")[1]!, "base64url").toString()) as { session_id: string }).session_id;

  const close = async () => {
    await pg.query("DELETE FROM auth.sessions WHERE user_id = ANY($1::uuid[])", [known]);
    for (const table of ["sync_mutations", "app_devices"]) await pg.query(`DELETE FROM ${table} WHERE user_id = ANY($1::uuid[])`, [known]);
    await pg.query("DELETE FROM rate_limits WHERE key LIKE ANY($1::text[])", [[...[...used].flatMap((ip) => [`%:${ip}`, `%|${ip}`]), ...known.map((id) => `%:${id}`)]]);
    if (was === undefined) delete process.env.APP_API;
    else process.env.APP_API = was;
    restore();
    await fake.close();
    await pg.end();
  };
  return { pg, fake, account, signedIn, sessionIdOf, close };
}
export type AppProvider = Awaited<ReturnType<typeof appProvider>>;

/** Everything written to the console while `run` works. */
export async function consoleOf(run: () => Promise<unknown>): Promise<string> {
  const said: string[] = [];
  const methods = ["log", "info", "warn", "error", "debug"] as const;
  const was = methods.map((m) => console[m]);
  for (const m of methods) console[m] = (...args: unknown[]) => void said.push(args.map((a) => (a instanceof Error ? `${a.stack} ${String(a.cause)}` : typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  try {
    await run();
  } finally {
    methods.forEach((m, i) => (console[m] = was[i]!));
  }
  return said.join("\n");
}
