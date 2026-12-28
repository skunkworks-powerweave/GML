// What the phone keeps of the ASCEND screens (spec 174, F5 and E6): sessions, My
// record and notifications as last copies; nothing at all of consent, the
// questionnaire, reviewing or the progress figures. The app's own accounts and
// client (apps/mobile/src/core) against the real routes, with the phone's
// database in a real file whose bytes are read. All text is invented.

import { appProvider, closeAppDb, consoleOf, phone, screen, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { needsDatabase } from "./_harness.js";
import { ASCEND, workbookWorld, type Person } from "./_workbook-world.js";
import { allAnswers } from "./_mel-world.js";
import { clockNow, fakePhone, sqlite } from "./_mobile.ts";
import { Accounts } from "../../apps/mobile/src/core/account.ts";
import { online } from "../../apps/mobile/src/core/ascend.ts";
import type { Net } from "../../apps/mobile/src/core/api.ts";

const skip = needsDatabase();
let p: AppProvider;
let x: Awaited<ReturnType<typeof workbookWorld>>;
let me: Person;
let session: string;
let dir: string;

before(async () => {
  if (skip) return;
  p = await appProvider();
  x = await workbookWorld(p.pg, "ascph");
  me = await x.person("keeper");
  await x.openWindow(x.cohort, "baseline", { requires_consent: "received" });
  session = `Invented session ${x.t}`;
  await x.f.row("rtt_sessions", { programme_id: ASCEND, cohort_id: x.cohort, sequence: 1, title: session, type: "online", scheduled_at: "2030-01-15T04:30:00Z", status: "scheduled" });
  dir = mkdtempSync(join(tmpdir(), "gml-ascph-"));
  // The routes are compiled on first use; the app's ten seconds are not for that.
  await phone.post({});
  await phone.bootstrap(null);
  for (const path of ["notifications", "consent", "survey/baseline", "reviews", "progress"]) await screen("GET", path);
});
after(async () => {
  if (skip) return;
  rmSync(dir, { recursive: true, force: true });
  x.f.defer("DELETE FROM notifications WHERE user_id = $1", [me.user]);
  await x.finish();
  await p.close();
  await closeAppDb();
});

/** The app signed in as `userId`, its database in a file under `dir`. */
async function signedIn(userId: string) {
  const device = fakePhone();
  const state = { down: false };
  const file = join(dir, `${userId}.db`);
  const local = { ...device.local, open: () => sqlite(file) };
  const net: Net = async (url, init) => {
    if (state.down) throw new Error("no network");
    const path = url.slice("http://app.test/api/app/v1/".length);
    const token = init.headers.authorization?.slice("Bearer ".length) ?? null;
    const json = init.body === undefined ? undefined : JSON.parse(init.body as string);
    await p.pg.query("DELETE FROM rate_limits WHERE key LIKE $1", [`app-%:${userId}`]);
    const r = path === "session" ? await phone.post(json) : path === "bootstrap" ? await phone.bootstrap(token) : await screen(init.method as "GET" | "POST", path, { token, json });
    return { status: r.status, text: async () => r.raw };
  };
  const accounts = new Accounts({ base: "http://app.test", net, secrets: device.store, local, moment: clockNow, newId: randomUUID });
  const login = await p.account(userId);
  assert.deepEqual(await accounts.signIn(login.email, login.password), { ok: true });
  /** Every byte the phone holds: the database and whatever SQLite keeps beside it, and the secure store. */
  const held = () =>
    readdirSync(dir)
      .filter((f) => f.startsWith(userId))
      .map((f) => readFileSync(join(dir, f), "latin1"))
      .join("") + JSON.stringify([...device.secrets]);
  return { ...accounts.current()!, held, state };
}

test("sessions, record and notifications are kept and stand without a network", { skip }, async () => {
  await p.pg.query("INSERT INTO notifications (user_id, kind, subject) VALUES ($1, 'workbook', $2)", [me.user, `Invented notice ${x.t}`]);
  const a = await signedIn(me.user);
  assert.deepEqual([a.ascend.me(), a.ascend.notices()], [null, null]);
  assert.equal(await a.ascend.refresh(), "done");
  assert.equal(await a.ascend.refreshNotices(), "done");
  const kept = a.ascend.me()!;
  assert.deepEqual([kept.participant, kept.reviewer, kept.sessions.map((s) => s.title), kept.record.programmes.length], [true, false, [session], 1]);
  assert.equal(a.ascend.notices()!.unread, 1);
  assert.ok(a.held().includes(session), "the bytes that are read are the phone's");
  assert.equal(a.store.unsent(), 0);

  a.state.down = true;
  assert.deepEqual([await a.ascend.refresh(), await a.ascend.refreshNotices(), await a.ascend.read()], ["offline", "offline", "offline"]);
  assert.deepEqual([a.ascend.me()!.sessions.length, a.ascend.notices()!.unread], [1, 1]);
  a.state.down = false;
  assert.equal(await a.ascend.read(), "done");
  assert.equal(a.ascend.notices()!.unread, 0);

  // Withdrawn: no sessions, on the phone as on the website.
  await x.setStatus(me, "withdrawn");
  assert.equal(await a.ascend.refresh(), "done");
  assert.deepEqual(a.ascend.me()!.sessions, []);
  await x.setStatus(me, "active");
  a.close();
});

test("nothing typed into consent or the questionnaire reaches the phone's database, queue, secure store or log", { skip }, async () => {
  const a = await signedIn(me.user);
  await a.ascend.refresh();
  const before = a.held();
  const marker = `ZQXMARK${x.t.replace(/\W/g, "")}`;
  const filled = {
    partA: { fullName: marker, designation: marker, zone: marker, institution: marker, qualification: marker, totalExperienceYears: "7", timeInCurrent: { years: "1", months: "2" }, previousTraining: { attended: true, details: marker }, mobile: "+919000000000", email: "a@example.test" },
    commitments: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [String(i + 1), true])),
    partC: true,
    declaration: true,
    signerName: marker,
    place: marker,
  };
  const said = await consoleOf(async () => {
    const form = await online<{ form: unknown }>(a.api, "consent", "enrolled");
    assert.ok("body" in form && form.body.form);
    const sent = await online<{ consentId: string | null }>(a.api, "consent", "errors", filled);
    assert.ok("body" in sent && sent.body.consentId, JSON.stringify(sent));
    assert.ok("body" in (await online(a.api, "survey/baseline", "state")));
    assert.ok("body" in (await online(a.api, "survey/baseline", "answered", { action: "save", answers: { Q1: 4, Q7: 2 } })));
    assert.ok("body" in (await online(a.api, "survey/baseline", "answered", { action: "submit", answers: allAnswers(5) })));
    const again = await online(a.api, "survey/baseline", "answered", { action: "save", answers: { Q1: 1 } });
    assert.deepEqual(again, { out: "later", error: "already_submitted" });
    a.state.down = true;
    assert.deepEqual(await online(a.api, "survey/baseline", "state"), { out: "offline" });
    a.state.down = false;
  });
  assert.equal((await p.pg.query("SELECT count(*)::int AS n FROM ascend_consent_submissions WHERE signer_name = $1", [marker])).rows[0].n, 1, "it did reach the server");
  assert.equal(a.held(), before, "not one byte of the phone changed");
  assert.ok(!a.held().includes(marker) && !said.includes(marker));
  assert.equal(a.store.unsent(), 0);
  assert.ok(!existsSync(join(dir, `${me.user}.db-wal`)));
  a.close();
});

test("an administrator's figures and a reviewer's queue are never stored; a login switched off gets nothing", { skip }, async () => {
  const a = await signedIn(x.admin);
  await a.ascend.refresh();
  assert.equal(a.ascend.me()!.reviewer, true);
  const before = a.held();
  const figures = await online<{ total: unknown }>(a.api, `progress?cohort=${x.cohort}`, "total");
  assert.ok("body" in figures && figures.body.total);
  assert.ok("body" in (await online(a.api, "reviews", "items")));
  assert.equal(a.held(), before);

  const other = await signedIn((await x.person("switched")).user);
  await other.ascend.refresh();
  await p.pg.query("UPDATE users SET active = false WHERE id = $1", [other.user.id]);
  const out = await other.ascend.refresh();
  assert.ok(out === "signin" || out === "locked", out);
  const refused = await online(other.api, "survey/baseline", "state");
  assert.ok("out" in refused && (refused.out === "signin" || refused.out === "locked"));
  a.close();
  other.close();
});

test("the online screens have nothing to write with, and no answer goes into the address of a screen", () => {
  const app = resolve(__dirname, "../../apps/mobile/src");
  const read = (f: string) => readFileSync(join(app, f), "utf8").replace(/\r\n/g, "\n");
  for (const f of ["app/consent.tsx", "app/survey/[kind].tsx", "app/review/[id].tsx", "app/reviews.tsx", "app/progress.tsx", "ui/useOnline.ts"]) {
    const code = read(f).replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(code, /\.store\b|\.rtt\b|\.run\(|secrets|console\.|AsyncStorage|setSetting|setParams/, f);
    for (const [, params] of code.matchAll(/params: \{([^}]*)\}/g)) assert.match(params!, /^ ?(id|kind)(: [\w.]+)? ?$/, `${f}: only an id in an address`);
  }
  // The lock of the offline period covers what is kept.
  for (const f of ["app/sessions.tsx", "app/record.tsx", "app/notifications.tsx"]) assert.match(read(f), /app\.lock/, f);
});
