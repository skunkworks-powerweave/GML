// Who may use the phone app's API, and through which door (spec 174, F3 and E5),
// executed: every route for every kind of person; what a change of the account
// does to the next request; the two doors kept apart (a cookie opens no app
// route, a bearer token opens nothing else); the switch.

import { appProvider, closeAppDb, EVERY_ROUTE, phone, request, resetRequest, webRequire, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { needsDatabase } from "./_harness.js";
import { answersOf, ASCEND, workbookWorld, type Person, type Workbook } from "./_workbook-world.js";

const skip = needsDatabase();
let p: AppProvider;
let x: Awaited<ReturnType<typeof workbookWorld>>;
let clip: string;
let w: Workbook;

/** A video that may be learning material, with its rights record. */
async function video(name: string, values: Record<string, unknown>) {
  const file = await x.f.row("files", { bucket: "videos-original", object_key: `test/${x.t}/${name}.mp4`, mime_type: "video/mp4", kind: "video_original", status: "stored" });
  const id = await x.f.row("video_submissions", { file_id: file, source: "direct", status: "queued", context_type: "generic", submitted_by_user_id: x.admin });
  return x.media({ kind: "video", video_submission_id: id, title: `${name} ${x.t}`, ...values });
}

before(async () => {
  if (skip) return;
  p = await appProvider();
  x = await workbookWorld(p.pg, "appacc");
  clip = await video("clip", { offline_allowed: true });
  w = await x.workbook("submit", { media: [clip] });
});
after(async () => {
  if (skip) return;
  await x.finish();
  await p.close();
  await closeAppDb();
});

type Handler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
const refusal = (status: number, error: string) => `${status} ${error}`;
const said = (r: { status: number; error?: string }) => (r.error ? refusal(r.status, r.error) : String(r.status));
/** What the three reading routes answer: bootstrap, the activity, its video. */
const three = async (token: string | null, o: { cookies?: Record<string, string> } = {}) => [
  said(await phone.bootstrap(token, o)),
  said(await phone.version(token, w.version, o)),
  said(await phone.download(token, clip, o)),
];
const NOBODY = Array(3).fill(refusal(401, "unauthenticated"));
const READS = ["200", "200", refusal(409, "not_ready")];
const OUTSIDE = ["200", refusal(404, "not_found"), refusal(404, "not_found")];

test("refusal table: every route against every kind of person", { skip }, async () => {
  const place = await x.place();
  const school = await x.f.row("schools", { zone_id: place.zone1, name: `School ${x.t}`, code: randomUUID().slice(0, 11) });
  const status = (name: string, to: string, started = false) => async () => {
    const who = await x.person(name);
    if (started) await x.start(who, w);
    await x.setStatus(who, to);
    return who.user;
  };
  const role = (r: string) => () => x.f.user(r, r);
  const cohort2 = await x.newCohort("two");
  const cases: [string, () => Promise<string>, string[]][] = [
    ["active participant", async () => (await x.person("active")).user, READS],
    ["paused", status("paused", "paused"), READS],
    ["completed", status("completed", "completed"), READS],
    ["withdrawn, with work of her own", status("withdrawn", "withdrawn", true), ["200", "200", refusal(404, "not_found")]],
    ["withdrawn, without", status("gone", "withdrawn"), OUTSIDE],
    ["not completed, with work of her own", status("notdone", "not_completed", true), ["200", "200", refusal(404, "not_found")]],
    ["not completed, without", status("notdone2", "not_completed"), OUTSIDE],
    ["participant of another cohort", async () => (await x.person("second", { cohortId: cohort2 })).user, OUTSIDE],
    ["participant without an enrolment", async () => (await x.person("noenrol", { enrol: false })).user, OUTSIDE],
    [
      "RTT teacher",
      async () => {
        const id = await x.f.user("teacher", "rtt");
        await x.f.row("teachers", { user_id: id, school_id: school, full_name: `Teacher ${x.t}` });
        return id;
      },
      OUTSIDE,
    ],
    ["mentor", role("mentor"), OUTSIDE],
    ["observer", role("observer"), OUTSIDE],
    ["mentor with a participant record", async () => (await x.person("mentorp", { role: "mentor" })).user, OUTSIDE],
    [
      "trainer of the cohort, the trainer setting on",
      async () => {
        const id = await x.f.user("member", "trainer");
        await x.f.row("programme_staff", { user_id: id, programme_id: ASCEND, cohort_id: x.cohort, staff_role: "trainer" });
        return id;
      },
      OUTSIDE,
    ],
    ["programme administrator", role("programme_admin"), OUTSIDE],
    ["super administrator", role("super_admin"), OUTSIDE],
  ];
  const setting = process.env.WORKBOOK_TRAINER_ACCESS;
  process.env.WORKBOOK_TRAINER_ACCESS = "on";
  try {
    assert.deepEqual(await three(null), NOBODY, "signed out");
    for (const [label, make, expected] of cases) assert.deepEqual(await three((await p.signedIn(await make())).accessToken), expected, label);
  } finally {
    if (setting === undefined) delete process.env.WORKBOOK_TRAINER_ACCESS;
    else process.env.WORKBOOK_TRAINER_ACCESS = setting;
  }
});

test("a change of the account counts from the next request, on every route", { skip }, async () => {
  const { revokeAllSessions } = await import("../../apps/web/src/lib/supabase/sessions.ts");
  const locked: [string, (who: Person) => Promise<unknown>][] = [
    ["sessions ended by an administrator", (who) => revokeAllSessions(who.user)],
    ["login deactivated", (who) => p.pg.query("UPDATE users SET active = false WHERE id = $1", [who.user])],
    ["login deleted", (who) => p.pg.query("UPDATE users SET deleted_at = now() WHERE id = $1", [who.user])],
    ["participant record closed", (who) => p.pg.query("UPDATE ascend_participants SET active = false WHERE id = $1", [who.participant])],
  ];
  for (const [i, [label, change]] of locked.entries()) {
    const who = await x.person(`changed${i}`);
    const { accessToken } = await p.signedIn(who.user);
    assert.deepEqual(await three(accessToken), READS, `${label}: before`);
    await change(who);
    for (const [route, call] of EVERY_ROUTE) assert.equal(said(await call(accessToken)), refusal(401, "unauthenticated"), `${label}: ${route}`);
  }

  const who = await x.person("rerole");
  const { accessToken } = await p.signedIn(who.user);
  assert.deepEqual(await three(accessToken), READS);
  await p.pg.query("UPDATE users SET role = 'observer' WHERE id = $1", [who.user]);
  assert.deepEqual(await three(accessToken), OUTSIDE, "the token still says member; the database says observer");
  assert.equal((await phone.bootstrap(accessToken)).body.user.role, "observer");

  const ended = await x.person("ended");
  const token = (await p.signedIn(ended.user)).accessToken;
  await x.setStatus(ended, "withdrawn");
  assert.deepEqual(await three(token), OUTSIDE, "withdrawn, with nothing of her own");
});

test("a token that says the password must be changed opens nothing, and can be given back", { skip }, async () => {
  const user = await p.account((await x.person("must")).user, { must_change_password: true });
  const { body } = await p.fake.deviceSignIn(user.email, user.password); // straight at the provider, past our route
  const token = body.access_token as string;
  for (const [route, call] of EVERY_ROUTE.filter(([r]) => r !== "DELETE session")) assert.equal(said(await call(token)), refusal(403, "password_change_required"), route);
  assert.equal((await phone.signOut(token)).status, 204);
  assert.deepEqual(await p.fake.sessionsOf(user.id), []);
});

/** The cookies of a website sign-in. */
async function webCookies(u: { email: string; password: string }): Promise<Record<string, string>> {
  resetRequest({ "x-real-ip": "198.19.0.1" });
  const { signInWithPassword } = await import("../../apps/web/src/auth.ts");
  assert.equal((await signInWithPassword(u.email, u.password)).error, null);
  const cookies = { ...request.cookies };
  assert.ok(Object.keys(cookies).length > 0);
  return cookies;
}

test("a cookie opens no app route, and never replaces or helps a token", { skip }, async () => {
  const [a, b] = [await x.person("cookie"), await x.person("bearer")];
  const account = await p.account(a.user);
  const cookies = await webCookies(account);
  const { auth } = await import("../../apps/web/src/auth.ts");
  assert.equal((await auth())?.user.id, a.user, "the website accepts them");

  assert.deepEqual(await three(null, { cookies }), NOBODY);
  assert.equal(said(await phone.signOut(null, { cookies })), refusal(401, "unauthenticated"));
  assert.deepEqual(await three("not.a.token", { cookies }), NOBODY, "a bad token does not fall back to the cookie");
  const { accessToken } = await p.signedIn(b.user);
  assert.equal((await phone.bootstrap(accessToken, { cookies })).body.user.id, b.user, "the token decides who it is");
  assert.equal((await p.fake.sessionsOf(a.user)).length, 1, "and the website's session is untouched");
});

test("a bearer token opens nothing but the app routes", { skip }, async () => {
  const admin = await p.signedIn(await x.f.user("super_admin", "super"));
  const authorization = `Bearer ${admin.accessToken}`;
  resetRequest({ authorization, "x-real-ip": "198.19.0.2" });
  const { auth } = await import("../../apps/web/src/auth.ts");
  assert.equal(await auth(), null);
  const { requireApiRole, requireApiSession } = await import("../../apps/web/src/lib/api-guards.ts");
  assert.equal((await requireApiSession()).response?.status, 401);
  assert.equal((await requireApiRole(["super_admin"])).response?.status, 401);
  const req = (path: string) => new Request(`http://app.test${path}`, { headers: { authorization } });
  const { GET: settings } = await import("../../apps/web/src/app/api/admin/system-settings/route.ts");
  const { GET: prefs } = await import("../../apps/web/src/app/api/user-prefs/route.ts");
  const { GET: playlist } = await import("../../apps/web/src/app/api/media/playlist/[id]/route.ts");
  for (const [name, run] of [
    ["system-settings", settings as Handler],
    ["user-prefs", prefs as Handler],
    ["playlist", playlist as Handler],
  ] as const) {
    assert.equal((await run(req(`/api/${name}`), { params: Promise.resolve({ id: randomUUID() }) })).status, 401, name);
  }

  const { NextRequest } = webRequire("next/server") as typeof import("next/server");
  const { default: proxy } = await import("../../apps/web/src/proxy.ts");
  for (const path of ["/dashboard", "/admin/users"]) {
    const res = await proxy(new NextRequest(`http://app.test${path}`, { headers: { authorization } }));
    assert.match(res.headers.get("location") ?? "", /\/login\?from=/, `${path}: signed out for a page`);
  }
  const passed = await proxy(new NextRequest("http://app.test/api/app/v1/bootstrap", { headers: { authorization } }));
  assert.deepEqual([passed.headers.get("x-middleware-next"), passed.headers.get("location")], ["1", null], "the proxy sends no phone to a sign-in page");
});

test("a role on an app route is checked like on a web route", { skip }, async () => {
  const { requireApiRole } = await import("../../apps/web/src/lib/api-guards.ts");
  const { accessToken } = await p.signedIn((await x.person("role")).user);
  const req = new Request("http://app.test/api/app/v1/x", { headers: { authorization: `Bearer ${accessToken}` } });
  assert.equal((await requireApiRole(["member"], req)).session?.user.role, "member");
  assert.equal((await requireApiRole(["programme_admin"], req)).response?.status, 403);
});

test("another person's records cannot be reached or named", { skip }, async () => {
  const cohort2 = await x.newCohort("other");
  // Every stage of the rights: a refusal with a reason would say that the video exists.
  const videos = [await video("theirs1", { offline_allowed: true }), await video("theirs2", {}), await video("theirs3", { rights_status: "pending" })];
  const theirs = await x.workbook("submit", { cohort: cohort2, media: videos });
  const [me, she] = [await x.person("me"), await x.person("she", { cohortId: cohort2 })];
  await x.start(she, theirs);
  const attempt = await x.draft(she, theirs, answersOf("SECRET answer"));
  const note = await x.note(she, theirs, "SECRET note");
  const newer = await x.version(w.activity);
  await x.release(w.activity, newer, "submit", { cohort: cohort2 });
  const unpublished = await x.version(w.activity, { publish: false });
  const { accessToken } = await p.signedIn(me.user);
  for (const id of [theirs.version, newer, unpublished, theirs.activity, attempt, note, she.enrolment, randomUUID(), "x'; --", "..", ""]) {
    assert.equal(said(await phone.version(accessToken, id)), refusal(404, "not_found"), `version ${id}`);
  }
  assert.equal(said(await phone.version(accessToken, w.version, { query: `?enrolment=${she.enrolment}` })), refusal(404, "not_found"), "through her enrolment");
  assert.equal(said(await phone.version(accessToken, w.version, { query: "?enrolment=nonsense" })), refusal(404, "not_found"));
  assert.equal(said(await phone.version(accessToken, w.version, { query: `?enrolment=${me.enrolment}` })), "200");
  for (const id of [...videos, theirs.version, randomUUID(), "x'; --", ""]) {
    assert.equal(said(await phone.download(accessToken, id)), refusal(404, "not_found"), `media ${id}`);
  }
});

test("switched off: every route is not there, whatever is sent, and the provider is not asked", { skip }, async () => {
  const who = await x.person("switch");
  const s = await p.signedIn(who.user);
  const asked = p.fake.seen.length;
  try {
    for (const value of [undefined, "", "off", "true", "1", "ON", " on"]) {
      if (value === undefined) delete process.env.APP_API;
      else process.env.APP_API = value;
      const label = `APP_API=${String(value)}`;
      for (const [route, call] of EVERY_ROUTE) {
        assert.equal(said(await call(s.accessToken)), refusal(404, "not_found"), `${label}: ${route}`);
        assert.equal(said(await call(null)), refusal(404, "not_found"), `${label}: ${route}, no token`);
      }
      assert.deepEqual(await three(s.accessToken), Array(3).fill(refusal(404, "not_found")), label);
      assert.equal(said(await phone.signIn(s.user.email, s.user.password)), refusal(404, "not_found"), label);
      assert.equal(said(await phone.refresh(s.refreshToken)), refusal(404, "not_found"), label);
      assert.equal(said(await phone.post("{")), refusal(404, "not_found"), `${label}: a broken body`);
    }
    assert.equal(p.fake.seen.length, asked);
  } finally {
    process.env.APP_API = "on";
  }
  assert.equal(said(await phone.bootstrap(s.accessToken)), "200", "switched on again, her session is still there");
});

test("an app older than APP_MIN_VERSION: 426 everywhere, but it can go on with its session and sign out", { skip }, async () => {
  const who = await x.person("oldapp");
  const s = await p.signedIn(who.user);
  const from = (version?: string) => ({ headers: version === undefined ? undefined : { "x-app-version": version } });
  const was = process.env.APP_MIN_VERSION;
  const LEAVING = ["DELETE session", "DELETE devices"];
  try {
    process.env.APP_MIN_VERSION = "1.10.0";
    for (const [route, call] of EVERY_ROUTE) {
      if (LEAVING.includes(route)) continue;
      assert.equal(said(await call(s.accessToken)), refusal(426, "update_required"), `${route}, no version`);
    }
    for (const old of ["1.9.9", "1.9", "1", "0.99.99", "", "nonsense", "1.10.0-beta", "-1.0"]) assert.equal(said(await phone.bootstrap(s.accessToken, from(old))), refusal(426, "update_required"), old);
    for (const good of ["1.10.0", "1.10", "1.10.1", "1.11", "2"]) assert.equal(said(await phone.bootstrap(s.accessToken, from(good))), "200", good);

    const asked = p.fake.calls("POST", "/token").length;
    assert.equal(said(await phone.signIn(s.user.email, s.user.password, from("1.9.0"))), refusal(426, "update_required"));
    assert.equal(p.fake.calls("POST", "/token").length, asked, "no password was tried");
    assert.equal(said(await phone.signIn(s.user.email, s.user.password, from("1.10.0"))), "200");

    // What she has not sent is on her phone, so her session lives on and she can leave it properly.
    const next = await phone.refresh(s.refreshToken, from("1.9.0"));
    assert.equal(next.status, 200);
    assert.equal((await phone.deviceGone(next.body.accessToken, { deviceId: randomUUID() }, from("1.9.0"))).status, 204);
    assert.equal((await phone.signOut(next.body.accessToken, from("1.9.0"))).status, 204);

    // Not set, or set to something that is no version: nobody is refused.
    const again = (await phone.signIn(s.user.email, s.user.password, from("1.10.0"))).body.accessToken;
    for (const least of [undefined, "", "newest", "1.2.3.4"]) {
      if (least === undefined) delete process.env.APP_MIN_VERSION;
      else process.env.APP_MIN_VERSION = least;
      assert.equal(said(await phone.bootstrap(again)), "200", String(least));
    }
  } finally {
    if (was === undefined) delete process.env.APP_MIN_VERSION;
    else process.env.APP_MIN_VERSION = was;
  }
});
