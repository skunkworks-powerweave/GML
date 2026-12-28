// An interactive module opened from the phone app (WP 7.5), the real routes and
// page, with the real auth.ts, against Postgres, a fake Supabase Auth and a fake
// Storage: a one-time ticket (60 seconds), then the cookie of the window (this
// lesson only, 4 hours), and what each of them refuses. All text is invented.

import "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { drizzle } from "drizzle-orm/node-postgres";
import { appProvider, closeAppDb, consoleOf, phone, request, resetRequest, type AppProvider } from "./_app-api.ts";
import { hostElements, mount, render, textOf } from "./_ui.js";
import { connect, needsDatabase } from "./_harness.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";
import { startFakeStorage, type FakeStorage } from "./_storage.js";

const skip = needsDatabase();
const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { NextRequest } = webRequire("next/server") as typeof import("next/server");

let p: AppProvider;
before(async () => {
  if (!skip) p = await appProvider();
});
after(async () => {
  if (skip) return;
  await p.close();
  await closeAppDb();
});

type Lesson = {
  w: RttWorld;
  storage: FakeStorage;
  /** Her phone's token. */
  token: string;
  refreshToken: string;
  email: string;
  password: string;
  /** A module of her place, a second one of her place, and one taught elsewhere. */
  mine: string;
  second: string;
  far: string;
};

const FILES: Record<string, Buffer> = {
  "index.html": Buffer.from("<!doctype html><script>window.parent.API.LMSInitialize('')</script>"),
  "media/clip.mp4": Buffer.from("0123456789"),
};

async function withLesson(body: (x: Lesson) => Promise<void>) {
  const w = await rttWorld("scapp");
  const storage = await startFakeStorage();
  try {
    const { insertPackage } = await import("../../apps/web/src/lib/scorm/store.ts");
    const db = drizzle(w.c);
    const make = async (zoneId: string, title: string) => {
      const id = randomUUID();
      const files = Object.entries(FILES).map(([path, data], n) => ({ path, objectKey: `${id}/${n}`, sizeBytes: data.length, data }));
      for (const f of files) storage.put("scorm-packages", f.objectKey, f.data);
      await insertPackage(db, {
        id,
        rttSubjectId: await w.subject({ zoneId }),
        title,
        manifestIdentifier: "x",
        launchPath: "index.html",
        launchQuery: "",
        masteryScore: null,
        launchData: null,
        uploadedByUserId: w.admin.id,
        totalBytes: 1,
        files: files.map(({ path, objectKey, sizeBytes }) => ({ path, objectKey, sizeBytes })),
      });
      return id;
    };
    const mine = await make(w.zoneId, `Mine ${w.T}`);
    const second = await make(w.zoneId, `Second ${w.T}`);
    const far = await make(w.zoneYId, `Far ${w.T}`);
    const s = await p.signedIn(w.teacher.id);
    her = w.teacher.id;
    await body({ w, storage, token: s.accessToken, refreshToken: s.refreshToken, email: s.user.email, password: s.user.password, mine, second, far });
  } finally {
    await storage.close();
    await w.cleanup();
  }
}

/** Whose page sends a result, unless a test says otherwise: the teacher of the lesson. */
let her = "";

// ── What the browser window does ─────────────────────────────────────────────

async function ticketPath(token: string, id: string): Promise<string> {
  const r = await phone.scormTicket(token, id);
  assert.equal(r.status, 200, r.raw);
  assert.equal(r.headers.get("cache-control"), "private, no-store");
  return r.body.path;
}

const openRoute = () => import("../../apps/web/src/app/api/scorm/open/route.ts");
async function open(path: string, headers: Record<string, string> = {}): Promise<Response> {
  const { GET } = await openRoute();
  resetRequest();
  return GET(new Request(`http://app.test${path}`, { headers }));
}

const valueOf = (setCookie: string) => /^gml_scorm=([^;]*)/.exec(setCookie)![1]!;

/** Ticket and open: the cookie the window now holds. */
async function window_(token: string, id: string): Promise<string> {
  const res = await open(await ticketPath(token, id));
  assert.equal(res.status, 303);
  return valueOf(res.headers.getSetCookie()[0]!);
}

const jar = (cookie: string | null, extra: Record<string, string> = {}) => ({ ...extra, ...(cookie === null ? {} : { gml_scorm: cookie }) });

async function file(x: Lesson, pkg: string, path: string[], cookie: string | null, o: { headers?: Record<string, string>; web?: Record<string, string> } = {}): Promise<Response> {
  const { GET } = await import("../../apps/web/src/app/api/scorm/app/[id]/content/[...path]/route.ts");
  resetRequest();
  request.cookies = jar(cookie, o.web);
  // Storage is the fake one for this call; the database and the cookie decide everything else.
  const was = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = x.storage.url;
  try {
    return await GET(new Request(`http://app.test/api/scorm/app/${pkg}/content/${path.join("/")}`, { headers: o.headers }), { params: Promise.resolve({ id: pkg, path }) });
  } finally {
    process.env.NEXT_PUBLIC_SUPABASE_URL = was;
  }
}

const commitBody = (over: Record<string, unknown> = {}) => ({
  sessionId: randomUUID(),
  seq: 1,
  lessonStatus: "incomplete",
  lessonLocation: "page-2",
  scoreRaw: null,
  scoreMin: null,
  scoreMax: null,
  suspendData: "a=1",
  exit: "",
  sessionTimeCs: 100,
  final: false,
  ...over,
});

async function commit(pkg: string, cookie: string | null, o: { of?: string; body?: unknown; headers?: Record<string, string>; web?: Record<string, string> } = {}): Promise<Response> {
  const { POST } = await import("../../apps/web/src/app/api/scorm/app/[id]/attempts/route.ts");
  resetRequest();
  request.cookies = jar(cookie, o.web);
  const body = o.body ?? commitBody();
  const req = new Request(`http://app.test/api/scorm/app/${pkg}/attempts?of=${o.of ?? her}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...o.headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return POST(req, { params: Promise.resolve({ id: pkg }) });
}

type El = { type: unknown; props: Record<string, unknown> };
function find(node: unknown, type: unknown): El | null {
  if (Array.isArray(node)) return node.reduce<El | null>((hit, n) => hit ?? find(n, type), null);
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const el = node as El;
  return el.type === type ? el : find(el.props.children, type);
}

/** The lesson page: the element it returns, or where it sends the browser. */
async function page(pkg: string, cookie: string | null): Promise<{ tree?: unknown; to?: string }> {
  const { default: Page } = await import("../../apps/web/src/app/scorm-app/[id]/page.tsx");
  resetRequest();
  request.cookies = jar(cookie);
  try {
    return { tree: await Page({ params: Promise.resolve({ id: pkg }) }) };
  } catch (err) {
    const digest = String((err as { digest?: unknown }).digest ?? "");
    if (digest.startsWith("NEXT_REDIRECT;")) return { to: digest.split(";")[2]! };
    throw err;
  }
}

/** What the window may do with `cookie` on `pkg`: all three, or none. */
async function opens(x: Lesson, pkg: string, cookie: string, label: string, yes: boolean) {
  const got = await file(x, pkg, ["index.html"], cookie);
  const saved = await commit(pkg, cookie);
  const shown = await page(pkg, cookie);
  assert.equal(got.status, yes ? 200 : 401, `${label}: the file`);
  assert.equal(saved.status, yes ? 200 : 401, `${label}: the result`);
  assert.equal(shown.to, yes ? undefined : "/api/scorm/open", `${label}: the page`);
  await got.body?.cancel();
}

const launches = async (w: RttWorld, userId = w.teacher.id) =>
  (await w.c.query("SELECT * FROM scorm_launches WHERE user_id = $1 ORDER BY created_at", [userId])).rows as Array<Record<string, any>>;
const attempts = async (w: RttWorld, pkg: string) =>
  (await w.c.query("SELECT user_id, lesson_status, suspend_data FROM scorm_attempts WHERE package_id = $1", [pkg])).rows as Array<Record<string, any>>;
const sha = (v: string) => createHash("sha256").update(v).digest("hex");

/** A website sign-in in the same browser: its cookies. */
async function webCookies(email: string, password: string): Promise<Record<string, string>> {
  resetRequest({ "x-real-ip": "198.19.0.2" });
  const { signInWithPassword } = await import("../../apps/web/src/auth.ts");
  assert.equal((await signInWithPassword(email, password)).error, null);
  return { ...request.cookies };
}

// ── The ticket ───────────────────────────────────────────────────────────────

test("the ticket route: a module she may open, for 60 seconds, kept as a hash; 20 in 10 minutes", { skip }, async () => {
  await withLesson(async ({ w, token, mine, far }) => {
    const path = await ticketPath(token, mine);
    assert.match(path, /^\/api\/scorm\/open\?ticket=[A-Za-z0-9_-]{43}$/);
    const ticket = path.split("=")[1]!;
    const [row, ...rest] = await launches(w);
    assert.equal(rest.length, 0);
    assert.equal(row!.ticket_hash, sha(ticket));
    assert.equal(row!.package_id, mine);
    assert.equal(row!.expires_at - row!.created_at, 60_000);
    assert.deepEqual([row!.opened_at, row!.session_hash, row!.session_expires_at], [null, null, null]);
    assert.notEqual(await ticketPath(token, mine), path, "each one new");

    for (const id of [far, randomUUID(), "x'; --"]) {
      const r = await phone.scormTicket(token, id);
      assert.deepEqual([r.status, r.error], [404, "not_found"], `module ${id}`);
    }
    await w.c.query("UPDATE scorm_packages SET active = false WHERE id = $1", [mine]);
    assert.equal((await phone.scormTicket(token, mine)).status, 404, "withdrawn");
    await w.c.query("UPDATE scorm_packages SET active = true WHERE id = $1", [mine]);

    // Two tickets and four refusals are six of the twenty.
    for (let i = 7; i <= 20; i++) assert.equal((await phone.scormTicket(token, mine)).status, 200, `the ${i}th`);
    const over = await phone.scormTicket(token, mine);
    assert.deepEqual([over.status, over.error], [429, "rate_limited"]);
    assert.equal((await launches(w)).length, 16, "nothing kept for the one refused");
  });
});

// ── Opening it ───────────────────────────────────────────────────────────────

test("the ticket opens once: a cookie for this module only, no Max-Age, 4 hours on the server, and on to the lesson", { skip }, async () => {
  await withLesson(async ({ w, token, mine, second }) => {
    const path = await ticketPath(token, mine);
    const { HEAD } = await openRoute();
    assert.equal((await HEAD()).status, 405, "a look ahead does not use the ticket up");

    const res = await open(path);
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), `/scorm-app/${mine}`);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const set = res.headers.getSetCookie();
    const value = valueOf(set[0]!);
    assert.match(value, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(value, path.split("=")[1], "a new value, not the ticket");
    const cookies = (v: string) => ["/scorm-app", "/api/scorm/app"].map((at) => `gml_scorm=${v}; Path=${at}; HttpOnly; SameSite=Lax`);
    assert.deepEqual(set, cookies(value));
    const [row] = await launches(w);
    assert.equal(row!.session_hash, sha(value));
    assert.equal(row!.session_expires_at - row!.opened_at, 4 * 3_600_000);

    // The next module opened in the same browser takes the same two places, so this cookie is not left lying
    // there for another module's script to use: a path is no wall between two pages of one origin.
    const next = (await open(await ticketPath(token, second))).headers.getSetCookie();
    assert.deepEqual(next, cookies(valueOf(next[0]!)));
    assert.notEqual(valueOf(next[0]!), value);

    // Behind https the cookie is Secure, by the rule the session cookie follows.
    const secure = await open(await ticketPath(token, mine), { "x-forwarded-proto": "https" });
    for (const c of secure.headers.getSetCookie()) assert.match(c, /; Secure$/);
  });
});

test("used, expired, unknown or malformed: one plain page, 410, the same for all, no cookie", { skip }, async () => {
  await withLesson(async ({ w, token, mine }) => {
    const used = await ticketPath(token, mine);
    const cookie = valueOf((await open(used)).headers.getSetCookie()[0]!);
    const late = await ticketPath(token, mine);
    await w.c.query("UPDATE scorm_launches SET expires_at = now() - interval '1 second' WHERE ticket_hash = $1", [sha(late.split("=")[1]!)]);

    const answers = [] as string[];
    for (const path of [used, late, `/api/scorm/open?ticket=${randomBytes(32).toString("base64url")}`, `/api/scorm/open?ticket=${cookie}`, "/api/scorm/open?ticket=x", "/api/scorm/open?ticket=", "/api/scorm/open", `/api/scorm/open?ticket=${"a".repeat(5000)}`]) {
      const res = await open(path);
      assert.equal(res.status, 410, path);
      assert.deepEqual(res.headers.getSetCookie(), [], path);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
      answers.push(await res.text());
    }
    assert.equal(new Set(answers).size, 1, "no hint which");
    // proxy.ts sets a Referrer-Policy of its own on every answer, and that one wins: the page says it itself.
    assert.ok(answers[0]!.includes('<meta name="referrer" content="no-referrer">'));
    for (const words of ["Open the lesson again from the app", 'lang="hi"', 'lang="bo"']) assert.ok(answers[0]!.includes(words), words);
    assert.equal((await launches(w)).filter((r) => r.opened_at).length, 1, "the late one was not marked opened");
  });
});

test("the same ticket twice at the same moment: one window, and one only", { skip }, async () => {
  await withLesson(async ({ w, token, mine }) => {
    const path = await ticketPath(token, mine);
    const [row] = await launches(w);
    const holder = await connect();
    try {
      // Both requests reach the row and wait on it, then are let go together.
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM scorm_launches WHERE ticket_hash = $1 FOR UPDATE", [row!.ticket_hash]);
      const both = [open(path), open(path)];
      for (let i = 0; i < 100; i++) {
        const { rows } = await w.c.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%scorm_launches%' AND datname = current_database()");
        if (rows[0].n >= 2) break;
        await new Promise((r) => setTimeout(r, 20));
        assert.notEqual(i, 99, "both waited on the row");
      }
      await holder.query("COMMIT");
      const got = await Promise.all(both);
      assert.deepEqual(got.map((r) => r.status).sort(), [303, 410]);
      assert.equal(got.flatMap((r) => r.headers.getSetCookie()).length, 2, "the two paths of one cookie");
      const after = await launches(w);
      assert.equal(after[0]!.session_hash, sha(valueOf(got.find((r) => r.status === 303)!.headers.getSetCookie()[0]!)));
    } finally {
      await holder.end();
    }
  });
});

// ── The lesson in the window ─────────────────────────────────────────────────

test("the cookie serves this module's files as the website does, saves its result for her, and audits the finish once", { skip }, async () => {
  await withLesson(async (x) => {
    const { w, token, mine } = x;
    const cookie = await window_(token, mine);

    const got = await file(x, mine, ["index.html"], cookie);
    assert.equal(got.status, 200);
    assert.equal(await got.text(), FILES["index.html"]!.toString());
    assert.equal(got.headers.get("content-type"), "text/html; charset=utf-8");
    assert.match(got.headers.get("content-security-policy") ?? "", /script-src 'self' 'unsafe-inline' 'unsafe-eval'/);
    assert.equal(got.headers.get("x-content-type-options"), "nosniff");
    assert.equal(got.headers.get("cross-origin-resource-policy"), "same-origin");
    const part = await file(x, mine, ["media", "clip.mp4"], cookie, { headers: { range: "bytes=2-5" } });
    assert.deepEqual([part.status, await part.text()], [206, "2345"]);
    assert.equal((await file(x, mine, ["missing.html"], cookie)).status, 404);
    assert.equal((await file(x, mine, ["..", "index.html"], cookie)).status, 404);
    assert.equal((await file(x, mine, ["index.html"], cookie, { headers: { "service-worker": "script" } })).status, 403);

    for (const [status, o] of [
      [403, { headers: { origin: "https://evil.example" } }],
      [415, { headers: { "content-type": "text/plain" } }],
      [400, { body: { nothing: true } }],
      [400, { body: "{" }],
      [413, { body: commitBody({ suspendData: "x".repeat(20_000) }) }],
    ] as const) {
      assert.equal((await commit(mine, cookie, o as never)).status, status, JSON.stringify(o).slice(0, 80));
    }
    assert.deepEqual(await attempts(w, mine), [], "nothing of those was kept");

    const session = randomUUID();
    const first = await commit(mine, cookie, { body: commitBody({ sessionId: session }) });
    assert.deepEqual([first.status, await first.json()], [200, { ok: true }]);
    const finish = { body: commitBody({ sessionId: session, seq: 2, lessonStatus: "completed", suspendData: "a=2", final: true }) };
    assert.equal((await commit(mine, cookie, finish)).status, 200);
    assert.equal((await commit(mine, cookie, finish)).status, 200, "sent again after a lost answer");
    assert.deepEqual(await attempts(w, mine), [{ user_id: w.teacher.id, lesson_status: "completed", suspend_data: "a=2" }]);
    const audit = (await w.c.query("SELECT action, entity_id FROM audit_log WHERE user_id = $1 AND action LIKE 'scorm.%'", [w.teacher.id])).rows;
    assert.deepEqual(audit, [{ action: "scorm.attempt.finish", entity_id: mine }]);

    // The subject on the phone then says so (R10: results are saved as today).
    const { rows } = await w.c.query("SELECT rtt_subject_id FROM scorm_packages WHERE id = $1", [mine]);
    const subject = (await phone.rttSubject(token, rows[0].rtt_subject_id)).body as { scorm: Array<{ status: string }> };
    assert.equal(subject.scorm[0]!.status, "completed");

    // A second window resumes where she was.
    const shown = await page(mine, await window_(token, mine));
    const { ScormPlayer } = await import("../../apps/web/src/app/(authenticated)/scorm/[id]/player.tsx");
    const props = find(shown.tree, ScormPlayer)!.props as Record<string, any>;
    assert.equal(props.src, `/api/scorm/app/${mine}/content/index.html`);
    assert.equal(props.commitUrl, `/api/scorm/app/${mine}/attempts?of=${w.teacher.id}`);
    assert.equal(props.backHref, undefined, "no way into the website from this window");
    assert.equal(props.init.studentId, w.teacher.id);
    assert.equal(props.init.suspendData, "a=2");
    const html = await render(shown.tree as never);
    assert.match(html, /<iframe/);
    assert.ok(html.includes(`Mine ${w.T}`));
    assert.ok(html.includes(`>${props.init.studentName}</p>`), "she sees whose lesson it is");
    assert.doesNotMatch(html, /href="\/(rtt|dashboard|settings)/);
  });
});

test("the lesson page is in her own language", { skip }, async () => {
  await withLesson(async ({ w, token, mine }) => {
    await w.c.query("INSERT INTO user_prefs (user_id, ui_language) VALUES ($1, 'hi')", [w.teacher.id]);
    const shown = await page(mine, await window_(token, mine));
    const html = await render(shown.tree as never);
    assert.match(html, /lang="hi"/);
  });
});

test("the cookie opens this module only, for 4 hours", { skip }, async () => {
  await withLesson(async (x) => {
    const { w, token, mine, second, far } = x;
    const cookie = await window_(token, mine);
    await opens(x, mine, cookie, "her module", true);
    await opens(x, second, cookie, "another of her modules", false);
    await opens(x, far, cookie, "a module taught elsewhere", false);
    assert.equal((await page("not-a-uuid", cookie)).to, "/api/scorm/open");
    assert.deepEqual(await attempts(w, second), []);

    await w.c.query("UPDATE scorm_launches SET session_expires_at = now() + interval '1 minute' WHERE user_id = $1", [w.teacher.id]);
    await opens(x, mine, cookie, "a minute left", true);
    await w.c.query("UPDATE scorm_launches SET session_expires_at = now() - interval '1 second' WHERE user_id = $1", [w.teacher.id]);
    await opens(x, mine, cookie, "after 4 hours", false);
  });
});

test("a ticket is no cookie, a cookie no ticket, and no website or app sign-in opens the window's routes", { skip }, async () => {
  await withLesson(async (x) => {
    const { w, token, mine, email, password } = x;
    const path = await ticketPath(token, mine);
    const ticket = path.split("=")[1]!;
    await opens(x, mine, ticket, "the ticket as cookie, before it is used", false);
    const cookie = valueOf((await open(path)).headers.getSetCookie()[0]!);
    await opens(x, mine, ticket, "the ticket as cookie, after", false);
    assert.equal((await open(`/api/scorm/open?ticket=${cookie}`)).status, 410);

    const web = await webCookies(email, password);
    assert.equal((await file(x, mine, ["index.html"], null, { web })).status, 401, "the website's session is not the window's cookie");
    assert.equal((await commit(mine, null, { web })).status, 401);
    assert.equal((await commit(mine, null, { headers: { authorization: `Bearer ${token}` } })).status, 401);
    assert.equal((await file(x, mine, ["index.html"], null)).status, 401);
    assert.deepEqual(await attempts(w, mine), []);
  });
});

test("one browser, two teachers after one another: what the first one's page still sends is not written to the second one's record", { skip }, async () => {
  await withLesson(async (x) => {
    const { w, token, mine } = x;
    await window_(token, mine);
    const next = await p.signedIn((await w.addTeacher("Next")).user.id);
    const cookie = await window_(next.accessToken, mine);
    // The browser holds the second one's cookie now; the page of the first one is still open and reports.
    const late = await commit(mine, cookie, { of: w.teacher.id, body: commitBody({ suspendData: "typed by the first", lessonStatus: "passed", final: true }) });
    assert.deepEqual([late.status, await late.json()], [401, { error: "unauthenticated" }]);
    assert.equal((await commit(mine, cookie, { of: "" })).status, 401);
    assert.deepEqual(await attempts(w, mine), []);
    assert.equal((await commit(mine, cookie, { of: next.user.id })).status, 200);
    assert.deepEqual((await attempts(w, mine)).map((r) => [r.user_id, r.suspend_data]), [[next.user.id, "a=1"]]);
  });
});

test("somebody else signed in to the website in that browser: the result still goes to the owner of the lesson cookie", { skip }, async () => {
  await withLesson(async (x) => {
    const { w, token, mine } = x;
    const other = await w.addTeacher("Other");
    const login = await p.account(other.user.id);
    const web = await webCookies(login.email, login.password);
    const cookie = await window_(token, mine);
    assert.equal((await commit(mine, cookie, { web })).status, 200);
    assert.deepEqual((await attempts(w, mine)).map((r) => r.user_id), [w.teacher.id]);

    // Her ticket opened by the other one is still hers: it is the ticket that names the person.
    const { rows } = await w.c.query("SELECT user_id FROM scorm_launches WHERE session_hash = $1", [sha(cookie)]);
    assert.equal(rows[0].user_id, w.teacher.id);

    // And the website's own result route does not take the lesson cookie for a sign-in.
    const { POST } = await import("../../apps/web/src/app/api/scorm/attempts/[id]/route.ts");
    resetRequest();
    request.cookies = { gml_scorm: cookie };
    const res = await POST(
      new Request(`http://app.test/api/scorm/attempts/${mine}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(commitBody()) }),
      { params: Promise.resolve({ id: mine }) },
    );
    assert.equal(res.status, 401);
  });
});

test("checked on every request: the account, her sign-in on the phone, her place, and the module", { skip }, async () => {
  const { revokeAllSessions } = await import("../../apps/web/src/lib/supabase/sessions.ts");
  const q = (x: Lesson, sql: string, v: unknown[]) => x.w.c.query(sql, v);
  const changes: [string, (x: Lesson) => Promise<unknown>][] = [
    ["login deactivated", (x) => q(x, "UPDATE users SET active = false WHERE id = $1", [x.w.teacher.id])],
    ["login deleted", (x) => q(x, "UPDATE users SET deleted_at = now() WHERE id = $1", [x.w.teacher.id])],
    ["teacher record closed", (x) => q(x, "UPDATE teachers SET active = false WHERE id = $1", [x.w.teacherId])],
    ["a role that opens no lesson", (x) => q(x, "UPDATE users SET role = 'member' WHERE id = $1", [x.w.teacher.id])],
    ["module withdrawn", (x) => q(x, "UPDATE scorm_packages SET active = false WHERE id = $1", [x.mine])],
    ["signed out on the phone", async (x) => assert.equal((await phone.signOut(x.token)).status, 204)],
    // An administrator who sets her password ends every session: that is how "a new password is due" closes the window.
    ["password set by an administrator", (x) => revokeAllSessions(x.w.teacher.id)],
  ];
  for (const [label, change] of changes) {
    await withLesson(async (x) => {
      const cookie = await window_(x.token, x.mine);
      await opens(x, x.mine, cookie, `${label}: before`, true);
      const waiting = await ticketPath(x.token, x.mine);
      await change(x);
      await opens(x, x.mine, cookie, label, false);
      // A ticket taken just before is used up, and what it opens is just as shut.
      const late = await open(waiting);
      if (late.status === 303) await opens(x, x.mine, valueOf(late.headers.getSetCookie()[0]!), `${label}: the waiting ticket`, false);
      else assert.equal(late.status, 410, label);
    });
  }
});

test("moved away: a module she never started closes at once; one she has started stays hers, as on the website", { skip }, async () => {
  const move = async (x: Lesson) => {
    const { teacherId } = await x.w.addTeacher("Elsewhere", x.w.zoneYId);
    await x.w.c.query("UPDATE teachers SET school_id = (SELECT school_id FROM teachers WHERE id = $2) WHERE id = $1", [x.w.teacherId, teacherId]);
  };
  await withLesson(async (x) => {
    const cookie = await window_(x.token, x.mine);
    const before = await file(x, x.mine, ["index.html"], cookie);
    assert.equal(before.status, 200);
    await before.body?.cancel();
    await move(x);
    // Looked at is not started: nothing of hers hangs on it, so it is gone with her posting.
    await opens(x, x.mine, cookie, "never started", false);
    assert.equal((await phone.scormTicket(x.token, x.mine)).status, 404);
  });
  await withLesson(async (x) => {
    const cookie = await window_(x.token, x.mine);
    assert.equal((await commit(x.mine, cookie)).status, 200);
    await move(x);
    // AP-B (lib/rtt/scope.ts): every subject she has started stays with her, here as on /scorm.
    await opens(x, x.mine, cookie, "started", true);
    await opens(x, x.second, cookie, "another module of the old place", false);
    assert.equal((await phone.scormTicket(x.token, x.second)).status, 404);
  });
});

test("APP_API off: nothing is issued, opened or served, and the ticket is not used up", { skip }, async () => {
  await withLesson(async (x) => {
    const { token, mine } = x;
    const cookie = await window_(token, mine);
    const waiting = await ticketPath(token, mine);
    try {
      delete process.env.APP_API;
      assert.equal((await phone.scormTicket(token, mine)).status, 404);
      assert.equal((await open(waiting)).status, 410);
      await opens(x, mine, cookie, "switched off", false);
    } finally {
      process.env.APP_API = "on";
    }
    assert.equal((await open(waiting)).status, 303);
    await opens(x, mine, cookie, "switched on again", true);
  });
});

test("neither the ticket nor the cookie is stored, logged or audited", { skip }, async () => {
  await withLesson(async (x) => {
    const { w, token, mine, second } = x;
    let secrets: string[] = [];
    const said = await consoleOf(async () => {
      const path = await ticketPath(token, mine);
      const res = await open(path);
      const cookie = valueOf(res.headers.getSetCookie()[0]!);
      secrets = [path.split("=")[1]!, cookie];
      await open(path);
      await opens(x, mine, cookie, "used", true);
      await opens(x, second, cookie, "another", false);
      await commit(mine, cookie, { body: commitBody({ seq: 2, lessonStatus: "passed", final: true }) });
    });
    const kept = (
      await w.c.query(
        `SELECT to_jsonb(l)::text AS t FROM scorm_launches l WHERE user_id = $1
         UNION ALL SELECT to_jsonb(a)::text FROM audit_log a WHERE user_id = $1
         UNION ALL SELECT key FROM rate_limits WHERE key LIKE '%' || $1::text`,
        [w.teacher.id],
      )
    ).rows.map((r) => r.t as string);
    assert.ok(kept.length >= 3, "there is something to look through");
    for (const secret of secrets) {
      assert.ok(!said.includes(secret), "in the log");
      assert.ok(!kept.some((t) => t.includes(secret)), "in the database");
    }
    assert.ok(!kept.filter((t) => t.includes('"action"')).some((t) => t.includes(sha(secrets[0]!)) || t.includes(sha(secrets[1]!))), "not even a hash in the audit log");
  });
});

// ── The player in the window ─────────────────────────────────────────────────

test("in the app's window the player sends to the window's route, never says 'close' over unsent results, and links nowhere", async () => {
  const { ScormPlayer } = await import("../../apps/web/src/app/(authenticated)/scorm/[id]/player.tsx");
  const g = globalThis as Record<string, unknown>;
  const saved = { window: g.window, document: g.document, fetch: g.fetch };
  const sent: string[] = [];
  let status = 200;
  let win = new EventTarget() as EventTarget & Record<string, unknown>;
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const init = {
    studentId: "u-1", studentName: "Dolma, Tsering", lessonStatus: "not attempted" as const, lessonLocation: "",
    scoreRaw: null, scoreMin: null, scoreMax: null, suspendData: "", totalTimeCs: 0, entry: "ab-initio" as const,
    launchData: null, masteryScore: null,
  };
  const opened = () => {
    win = new EventTarget() as typeof win;
    g.window = win;
    const m = mount(ScormPlayer, { packageId: "p-1", src: "/x", title: "T", commitUrl: "/api/scorm/app/p-1/attempts", init } as never, { effects: true, intl: "en" });
    const iframe = hostElements(m.tree).find((e) => e.type === "iframe")!;
    const detach = (iframe.props.ref as (el: unknown) => () => void)({ src: "" });
    const api = win.API as Record<string, (...a: string[]) => string>;
    api.LMSInitialize!("");
    return { m, api, detach, shown: () => textOf(m.rerender()) };
  };
  const close = /Close this window to go back to the app/;
  Object.assign(g, {
    document: Object.assign(new EventTarget(), { visibilityState: "visible" }),
    fetch: async (url: string) => {
      sent.push(url);
      if (status === 0) throw new TypeError("offline");
      return new Response("{}", { status });
    },
  });
  try {
    const good = opened();
    good.api.LMSFinish!("");
    await settle();
    assert.deepEqual(sent, ["/api/scorm/app/p-1/attempts"]);
    assert.match(good.shown(), close);
    assert.ok(!hostElements(good.m.rerender()).some((e) => e.type === "a"), "no link into the website");
    good.detach();

    status = 401;
    const over = opened();
    over.api.LMSFinish!("");
    await settle();
    assert.match(over.shown(), /lesson window has ended/);
    assert.doesNotMatch(over.shown(), close);
    over.detach();

    status = 0;
    const offline = opened();
    offline.api.LMSFinish!("");
    await settle();
    assert.match(offline.shown(), /not saved yet/);
    assert.doesNotMatch(offline.shown(), close);
    status = 200;
    win.dispatchEvent(new Event("online"));
    await settle();
    assert.doesNotMatch(offline.shown(), /not saved/);
    assert.match(offline.shown(), close);
    offline.detach();
  } finally {
    Object.assign(g, saved);
  }
});

// ── The proxy ────────────────────────────────────────────────────────────────

test("the proxy keeps its hands off the lesson's files, and gives the lesson page the nonce policy", { skip }, async () => {
  const { default: proxy, config } = await import("../../apps/web/src/proxy.ts");
  const { tryToParsePath } = webRequire("next/dist/lib/try-to-parse-path") as { tryToParsePath: (s: string) => { regexStr?: string; error?: unknown } };
  const parsed = tryToParsePath(config.matcher[0]!);
  assert.equal(parsed.error, undefined, "Next can read the matcher");
  const id = randomUUID();
  for (const matcher of [new RegExp(`^${config.matcher[0]}$`), new RegExp(parsed.regexStr!)]) {
    for (const path of [`/api/scorm/app/${id}/content/index.html`, `/api/scorm/app/${id}/content/a/b.htm`, `/api/scorm/content/${id}/index.html`]) {
      assert.equal(matcher.test(path), false, `${path} must not pass through proxy.ts`);
    }
    for (const path of [`/scorm-app/${id}`, `/api/scorm/app/${id}/attempts`, "/api/scorm/open", `/api/scorm/app/${id}/x/content/a`]) {
      assert.equal(matcher.test(path), true, `${path} passes through proxy.ts`);
    }
  }
  const res = await proxy(new NextRequest(`http://app.test/scorm-app/${id}`));
  assert.equal(res.status, 200, "no sign-in is asked for here: the page asks for the cookie itself");
  assert.match(res.headers.get("content-security-policy") ?? "", /script-src [^;]*'nonce-/);
});
