// An inactive teachers or mentors record, and what the person still holds
// (spec 172, BQ-20; plan D.4).
//
// Before: auth() locked the WHOLE login whenever the person's own teachers row
// (or, for a mentor, mentors row) was inactive, so deactivating an indigenous
// trainer's teachers row also cut her training duties.
//
// Now: while she holds a live grant -- a programme role not revoked and within
// its dates (an indigenous trainer's certification live too), or an open
// enrolment through an ASCEND participant profile -- the login stays and only
// the teacher (mentor) surfaces close: her lookups treat the inactive row as
// absent, and her menu and dashboard are the base role's. With no live grant
// left, the whole login is locked exactly as before.
//
// Executed: the real apps/web/src/auth.ts, the real /teaching and /training
// pages and the lookups behind them, against ./_fake_gotrue.ts (whose
// access-token hook reads public.users as _post/004's does) and the test
// database. The menu and dashboard are in ui-nav-inactive-record.test.ts.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { resetRequest, outcome, renderSync, closeAppDb } from "./_auth-harness.ts";
import { needsDatabase, DATABASE_URL, tag } from "./_harness.js";
import { fakeGoTrue, ensureAuthSessionsTable, type FakeGoTrue } from "./_fake_gotrue.ts";

const skip = needsDatabase();
const authModule = () => import("../../apps/web/src/auth.ts");
const visibility = () => import("../../apps/web/src/lib/visibility.ts");
const teachingPage = () => import("../../apps/web/src/app/(authenticated)/teaching/page.tsx");
const trainingPage = () => import("../../apps/web/src/app/(authenticated)/training/page.tsx");
const teachingUi = () => import("../../apps/web/src/app/(authenticated)/teaching/_components/ui.tsx");

let pg: Client;
let fake: FakeGoTrue;
let restoreEnv: () => void;
const undo: Array<[string, unknown[]]> = [];
const IP = `198.18.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const t = tag("bq20");

/** INSERT ... RETURNING id, registering the DELETE (children are removed first). */
async function row(table: string, values: Record<string, unknown>): Promise<string> {
  const keys = Object.keys(values);
  const { rows } = await pg.query(
    `INSERT INTO ${table} (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
    keys.map((k) => values[k]),
  );
  undo.push([`DELETE FROM ${table} WHERE id = $1`, [rows[0].id]]);
  return rows[0].id as string;
}

let programme: string;
let cohort: string;
let session: string;
let school: string;

before(async () => {
  if (skip) return;
  pg = new Client({ connectionString: DATABASE_URL });
  await pg.connect();
  await ensureAuthSessionsTable(pg);
  fake = await fakeGoTrue({
    sessionTable: pg,
    hook: async (id) => {
      const { rows } = await pg.query("SELECT role, active, deleted_at, name FROM users WHERE id = $1", [id]);
      const p = rows[0];
      if (!p) return { error: { http_code: 403, message: "No LMS profile for this account." } };
      if (!p.active || p.deleted_at) return { error: { http_code: 403, message: "This account is not active." } };
      return { role: p.role, name: p.name };
    },
  });
  restoreEnv = fake.install();

  const district = await row("districts", { name: `D ${t}`, code: t.slice(-12) });
  const zone = await row("zones", { district_id: district, name: `Z ${t}` });
  school = await row("schools", { zone_id: zone, name: `S ${t}`, code: `s${t.slice(-11)}` });
  programme = await row("programmes", { code: `T${t.slice(-22)}`, name: `P ${t}`, workflow: "tracking" });
  cohort = await row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
  session = await row("rtt_sessions", {
    programme_id: programme,
    cohort_id: cohort,
    sequence: 1,
    title: `Session ${t}`,
    scheduled_at: new Date(Date.now() + 86_400_000),
  });
});

after(async () => {
  if (skip) return;
  for (const [sql, params] of undo.reverse()) await pg.query(sql, params).catch((e: unknown) => console.warn(`[cleanup] ${sql}: ${String(e)}`));
  restoreEnv();
  await fake.close();
  await pg.end();
  await closeAppDb();
});

type Person = { id: string; email: string; password: string; teacher: string | null };

/** A login of `role` with the records asked for, signed in with its cookies in this test's jar. */
async function person(role: "teacher" | "mentor", records: { teacher?: boolean; mentor?: boolean }): Promise<Person> {
  const email = `${role}.${randomUUID().slice(0, 8)}.${t}@example.test`;
  const id = await row("users", { id: randomUUID(), email, name: `P ${role}`, role });
  const p: Person = { id, email, password: `pw-${randomUUID()}`, teacher: null };
  fake.addUser({ id, email: p.email, password: p.password });
  if (records.teacher) p.teacher = await row("teachers", { school_id: school, full_name: `Teacher ${p.email}`, user_id: id });
  if (records.mentor) await row("mentors", { name: `Mentor ${p.email}`, user_id: id });
  resetRequest({ "x-real-ip": IP });
  const { signInWithPassword } = await authModule();
  assert.equal((await signInWithPassword(p.email, p.password)).error, null, "signed in while the record was active");
  return p;
}

/** The trainer's programme role (and a duty on the session): an indigenous trainer needs a live certification. */
async function indigenousTrainer(p: Person): Promise<string> {
  const cert = await row("certifications", { user_id: p.id, teacher_id: p.teacher, kind: "indigenous_trainer", certified_on: "2026-01-01" });
  const role = await row("programme_staff", { user_id: p.id, programme_id: programme, staff_role: "indigenous_trainer", certification_id: cert });
  await row("session_staff", { rtt_session_id: session, programme_staff_id: role, user_id: p.id, responsibility: "trainer" });
  return role;
}

const signInAgain = async (p: Person) => {
  resetRequest({ "x-real-ip": IP });
  return (await (await authModule()).signInWithPassword(p.email, p.password)).error;
};

test("an indigenous trainer whose teachers row is deactivated keeps /training and loses /teaching on her next request", { skip }, async () => {
  const { auth } = await authModule();
  const { teacherIdFor, actorFrom } = await visibility();
  const p = await person("teacher", { teacher: true });
  const staffRole = await indigenousTrainer(p);

  assert.equal((await auth())?.user.recordInactive, undefined, "an active record is no flag");
  const teaching = await teachingPage();
  const { NoTeacherRecord } = await teachingUi();
  const hub = await outcome(async () => teaching.default());
  assert.equal(hub.kind, "returned");
  assert.notEqual((hub as { value: { type: unknown } }).value.type, NoTeacherRecord, "an active teacher gets her hub");

  await pg.query("UPDATE teachers SET active = false WHERE id = $1", [p.teacher]);

  const now = await auth();
  assert.equal(now?.user.role, "teacher", "same login, same unexpired token");
  assert.equal(now?.user.recordInactive, true);
  assert.equal(await teacherIdFor((await import("../../packages/db/src/client.ts")).db as never, actorFrom(now)!), null, "no teacher record for her lookups");
  const hubNow = await outcome(async () => teaching.default());
  assert.equal(hubNow.kind, "returned");
  assert.equal((hubNow as { value: { type: unknown } }).value.type, NoTeacherRecord, "/teaching treats her as having no teacher record");

  const training = await trainingPage();
  const workspace = await outcome(async () => renderSync(await training.default()));
  assert.equal(workspace.kind, "returned", JSON.stringify(workspace));
  assert.match(String((workspace as { value: unknown }).value), new RegExp(`Session ${t}`), "/training still lists her duty");
  assert.equal(await signInAgain(p), null, "and she can sign in again");

  // Her programme role ends: nothing is left, so the whole login is locked.
  await pg.query("UPDATE programme_staff SET revoked_at = now(), revoke_reason = 't' WHERE id = $1", [staffRole]);
  assert.equal(await auth(), null, "locked out on the next request");
  assert.equal((await outcome(async () => training.default())).kind, "redirect");
  assert.equal(await signInAgain(p), "inactive");

  // Reactivating the record restores everything.
  await pg.query("UPDATE teachers SET active = true WHERE id = $1", [p.teacher]);
  assert.equal(await signInAgain(p), null);
  assert.equal((await auth())?.user.recordInactive, undefined);
});

test("a programme role past its end date is no grant", { skip }, async () => {
  const { auth } = await authModule();
  const p = await person("teacher", { teacher: true });
  await row("programme_staff", { user_id: p.id, programme_id: programme, staff_role: "trainer", valid_from: "2026-01-01", valid_to: "2026-01-31" });
  await pg.query("UPDATE teachers SET active = false WHERE id = $1", [p.teacher]);
  assert.equal(await auth(), null);
  assert.equal(await signInAgain(p), "inactive");
});

test("an open ASCEND enrolment is a grant; once it is closed the login is locked", { skip }, async () => {
  const { auth } = await authModule();
  const p = await person("teacher", { teacher: true });
  const participant = await row("ascend_participants", { full_name: `Participant ${t}`, institution_kind: "na", user_id: p.id });
  const enrolment = await row("programme_enrolments", { programme_id: programme, cohort_id: cohort, ascend_participant_id: participant });
  await pg.query("UPDATE teachers SET active = false WHERE id = $1", [p.teacher]);
  assert.equal((await auth())?.user.recordInactive, true);
  assert.equal(await signInAgain(p), null);

  await pg.query("UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date WHERE id = $1", [enrolment]);
  assert.equal(await auth(), null);
  assert.equal(await signInAgain(p), "inactive");
});

test("a deactivated mentor with a live duty loses the mentor surfaces only; with none she is locked out (today's rule)", { skip }, async () => {
  const { auth } = await authModule();
  const { mentorIdFor, actorFrom } = await visibility();
  const { db } = await import("../../packages/db/src/client.ts");

  const bare = await person("mentor", { mentor: true });
  await pg.query("UPDATE mentors SET active = false WHERE user_id = $1", [bare.id]);
  assert.equal(await auth(), null, "no duties: the whole login is locked");
  assert.equal(await signInAgain(bare), "inactive");

  const busy = await person("mentor", { mentor: true });
  await row("programme_staff", { user_id: busy.id, programme_id: programme, staff_role: "training_observer" });
  await pg.query("UPDATE mentors SET active = false WHERE user_id = $1", [busy.id]);
  const now = await auth();
  assert.equal(now?.user.role, "mentor");
  assert.equal(now?.user.recordInactive, true);
  assert.equal(await mentorIdFor(db as never, actorFrom(now)!), null, "no mentor record for her lookups");
  assert.equal(await signInAgain(busy), null);
});

test("a plain deactivated teacher, with no duty or enrolment, is locked out as before", { skip }, async () => {
  const { auth } = await authModule();
  const p = await person("teacher", { teacher: true });
  assert.equal((await auth())?.user.role, "teacher");
  await pg.query("UPDATE teachers SET active = false WHERE id = $1", [p.teacher]);
  assert.equal(await auth(), null);
  assert.equal(await signInAgain(p), "inactive");
});
