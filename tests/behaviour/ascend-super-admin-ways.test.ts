// Only a Super Admin lets somebody into ASCEND or opens the login of a participant (spec 175, D2), EXECUTED: the real
// actions, upload and libraries as a signed-in administrator, against Postgres and ./_fake_gotrue.ts.
//
//   - each way in, back in or to another cohort: refused for a programme admin, said in words, recorded without a name,
//     nothing changed; open for a super admin;
//   - the same act in RTT stays a programme admin's;
//   - password, role and switching on, for every login that is linked to a participant: active, withdrawn, completed and
//     the teacher who also takes part. A teacher who only is in RTT stays a programme admin's;
//   - switching a login or a profile OFF, pausing and withdrawing stay with both: that is the emergency stop;
//   - the login of somebody who has worked is exchanged or removed by nobody, and the page says why.
//
// The list upload is ascend-list-check.test.ts, the one-time code ascend-sign-in-codes.test.ts.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { closeAppDb, form, outcome, signIn } from "./_server-actions.js";
import { render, withAppRouter } from "./_ui.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { DATABASE_URL, needsDatabase, tag } from "./_harness.js";
import { ensureAuthSessionsTable, fakeGoTrue, type FakeGoTrue } from "./_fake_gotrue.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
const ASCEND = "00000000-0000-0000-0000-000000000102";
const RTT = "00000000-0000-0000-0000-000000000101";
const words = loadMessages("en") as any;
const ONLY = { grid: words.adminData.validation.ascendSuperAdminOnly as string, users: words.admin.users.actions.ascendSuperAdminOnly as string };
const grid = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const csv = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");
const usersPage = () => import("../../apps/web/src/app/(authenticated)/admin/users/actions.ts");
const membership = () => import("../../apps/web/src/app/(authenticated)/admin/users/membership-actions.ts");
const cohortPage = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/actions.ts");
const participantPage = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/participants/[id]/actions.ts");

type State = { ok?: boolean | string; error?: string; fieldErrors?: Record<string, string> } | undefined;
type Who = { id: string; role: string };
let pg: Client;
let fake: FakeGoTrue;
let restoreEnv: () => void;
let f: Fixture;
let t: string;
let pa: Who;
let sa: Who;
let cohortA: string;
let cohortB: string;
let rttCohort: string;
let school: string;

before(async () => {
  if (skip) return;
  pg = new Client({ connectionString: DATABASE_URL });
  await pg.connect();
  await ensureAuthSessionsTable(pg);
  fake = await fakeGoTrue({ sessionTable: pg });
  restoreEnv = fake.install();
  t = tag("ways");
  f = fixture(pg, t);
  pa = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };
  sa = { id: await f.user("super_admin", "sa"), role: "super_admin" };
  const cohort = (programme: string, code: string) => f.row("cohorts", { programme_id: programme, code: `${code}${t.slice(-6)}`, label: `${code} ${t}`, status: "running" });
  cohortA = await cohort(ASCEND, "a");
  cohortB = await cohort(ASCEND, "b");
  rttCohort = await cohort(RTT, "r");
  const district = await f.row("districts", { name: `D ${t}`, code: `W${t.slice(-6)}` });
  const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
  school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: `W${t.slice(-6)}` });
});

after(async () => {
  if (skip) return;
  await pg.query("SET session_replication_role = replica");
  for (const table of ["workbook_notes", "enrolment_completions"])
    await pg.query(`DELETE FROM ${table} WHERE enrolment_id IN (SELECT e.id FROM programme_enrolments e JOIN cohorts c ON c.id = e.cohort_id WHERE c.label LIKE $1)`, [`%${t}`]);
  await pg.query("DELETE FROM programme_enrolments WHERE cohort_id IN (SELECT id FROM cohorts WHERE label LIKE $1)", [`%${t}`]);
  await pg.query("DELETE FROM ascend_participants WHERE full_name LIKE $1", [`%${t}%`]);
  await f.cleanup();
  restoreEnv();
  await fake.close();
  await pg.end();
  await closeAppDb();
});

const one = async (sql: string, params: unknown[]) => (await pg.query(sql, params)).rows[0];
const refusals = async (who: Who, way: string) =>
  (await pg.query("SELECT entity_id, metadata FROM audit_log WHERE action = 'ascend_access.refused' AND user_id = $1 AND metadata->>'way' = $2", [who.id, way])).rows;
let n = 0;
/** A login that the sign-in service knows too. */
async function login(role = "member"): Promise<string> {
  const id = await f.user(role, `p${++n}`);
  fake.addUser({ id, email: `p${n}.${t}@example.test`, password: `pw-${randomUUID()}` });
  return id;
}
async function participant(userId: string | null, extra: Record<string, unknown> = {}): Promise<string> {
  return f.row("ascend_participants", { user_id: userId, full_name: `Person ${++n} ${t}`, phone: `+9190000${String(10000 + n)}`, institution_kind: "na", ...extra });
}
const enrol = (participantId: string, status = "active", cohortId = cohortA) =>
  f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohortId, ascend_participant_id: participantId, status, source: "manual", ended_on: ["active", "paused"].includes(status) ? null : "2026-12-01", ...(status === "active" ? {} : { status_reason: "earlier" }) });
const create = async (who: Who, slug: string, values: Record<string, string>) => {
  signIn(who);
  return (await (await grid()).createRowAction(undefined, form({ entitySlug: slug, ...values }))) as State;
};
const update = async (who: Who, slug: string, rowId: string, values: Record<string, string>) => {
  signIn(who);
  return (await (await grid()).updateRowAction(undefined, form({ entitySlug: slug, rowId, ...values }))) as State;
};
const enrolmentForm = (participantId: string, more: Record<string, string> = {}) => ({ programmeId: ASCEND, cohortId: cohortA, ascendParticipantId: participantId, status: "active", source: "manual", endedOn: "", statusReason: "", ...more });
const profileForm = async (id: string, more: Record<string, string> = {}) => {
  const p = await one("SELECT full_name, phone, user_id, active FROM ascend_participants WHERE id = $1", [id]);
  return { fullName: p.full_name, phone: p.phone ?? "", userId: p.user_id ?? "", institutionKind: "na", active: String(p.active), ...more };
};
/** Refused for the programme admin, on this field, with the sentence and one more line in the audit list. */
async function refusedInGrid(way: string, field: string, act: (who: Who) => Promise<State>) {
  const had = (await refusals(pa, way)).length;
  const r = await act(pa);
  assert.equal(r?.fieldErrors?.[field], ONLY.grid, `${way}: ${JSON.stringify(r)}`);
  const now = await refusals(pa, way);
  assert.equal(now.length, had + 1, `${way} is recorded once`);
  assert.deepEqual(Object.keys(now.at(-1).metadata).sort(), ["role", "way"]);
}

test("the enrolments table: into ASCEND, back into it, to another cohort", { skip }, async () => {
  const p = await participant(null);
  await refusedInGrid("enrolment_create", "cohortId", (who) => create(who, "programme-enrolments", enrolmentForm(p)));
  assert.equal((await one("SELECT count(*)::int n FROM programme_enrolments WHERE ascend_participant_id = $1", [p])).n, 0);
  const made = await create(sa, "programme-enrolments", enrolmentForm(p));
  assert.equal(made?.ok, true, JSON.stringify(made));
  const { id } = await one("SELECT id FROM programme_enrolments WHERE ascend_participant_id = $1", [p]);

  await refusedInGrid("enrolment_move", "cohortId", (who) => update(who, "programme-enrolments", id, enrolmentForm(p, { cohortId: cohortB })));
  // Pausing, going on and withdrawing are not a way in.
  for (const status of ["paused", "active", "withdrawn"]) {
    const r = await update(pa, "programme-enrolments", id, enrolmentForm(p, { status, statusReason: "Illness", ...(status === "withdrawn" ? { endedOn: "2026-12-20" } : {}) }));
    assert.equal(r?.ok, true, `${status}: ${JSON.stringify(r)}`);
  }
  await refusedInGrid("enrolment_reopen", "status", (who) => update(who, "programme-enrolments", id, enrolmentForm(p)));
  await refusedInGrid("enrolment_reopen", "status", (who) => update(who, "programme-enrolments", id, enrolmentForm(p, { status: "completed", endedOn: "2026-12-21", statusReason: "Another reason" })));
  assert.equal((await one("SELECT status FROM programme_enrolments WHERE id = $1", [id])).status, "withdrawn");
  const back = await update(sa, "programme-enrolments", id, enrolmentForm(p));
  assert.equal(back?.ok, true, JSON.stringify(back));
  const moved = await update(sa, "programme-enrolments", id, enrolmentForm(p, { cohortId: cohortB }));
  assert.equal(moved?.ok, true, JSON.stringify(moved));
});

test("RTT stays a programme admin's: enrolling, closing and reopening a teacher", { skip }, async () => {
  const teacher = await f.row("teachers", { school_id: school, full_name: `Teacher ${t}`, active: true });
  const { id, cohort_id } = await one("SELECT id, cohort_id FROM programme_enrolments WHERE teacher_id = $1", [teacher]);
  const values = { programmeId: RTT, teacherId: teacher, source: "manual", endedOn: "", statusReason: "" };
  const steps: Array<Record<string, string>> = [
    { cohortId: rttCohort, status: "active" },
    { cohortId: rttCohort, status: "withdrawn", endedOn: "2026-12-20", statusReason: "Moved away" },
    { cohortId: rttCohort, status: "active" },
    { cohortId: cohort_id, status: "active" },
  ];
  for (const step of steps) {
    const r = await update(pa, "programme-enrolments", id, { ...values, ...step });
    assert.equal(r?.ok, true, JSON.stringify([step, r]));
  }
});

test("the participants table: linking, exchanging, switching on, and the name and number of somebody with a login", { skip }, async () => {
  const [a, b] = [await login(), await login()];
  await refusedInGrid("participant_login", "userId", (who) => create(who, "ascend-participants", { fullName: `New ${t}`, phone: "", userId: a, institutionKind: "na", active: "true" }));
  const p = await participant(null);
  await refusedInGrid("participant_login", "userId", async (who) => update(who, "ascend-participants", p, await profileForm(p, { userId: a })));
  // Without a login the profile is an address card: a programme admin corrects it.
  const named = await update(pa, "ascend-participants", p, await profileForm(p, { fullName: `Corrected ${t}`, phone: "+919000099001" }));
  assert.equal(named?.ok, true, JSON.stringify(named));
  const linked = await update(sa, "ascend-participants", p, await profileForm(p, { userId: a }));
  assert.equal(linked?.ok, true, JSON.stringify(linked));

  await refusedInGrid("participant_login", "userId", async (who) => update(who, "ascend-participants", p, await profileForm(p, { userId: b })));
  await refusedInGrid("participant_login", "userId", async (who) => update(who, "ascend-participants", p, await profileForm(p, { userId: "" })));
  await refusedInGrid("participant_identity", "phone", async (who) => update(who, "ascend-participants", p, await profileForm(p, { phone: "+919000099002" })));
  await refusedInGrid("participant_identity", "fullName", async (who) => update(who, "ascend-participants", p, await profileForm(p, { fullName: `Somebody else ${t}` })));
  for (const more of [{ designation: "Principal" }, { active: "false" }]) {
    const r = await update(pa, "ascend-participants", p, await profileForm(p, more));
    assert.equal(r?.ok, true, JSON.stringify([more, r]));
  }
  await refusedInGrid("participant_active", "active", async (who) => update(who, "ascend-participants", p, await profileForm(p, { active: "true" })));
  const on = await update(sa, "ascend-participants", p, await profileForm(p, { active: "true" }));
  assert.equal(on?.ok, true, JSON.stringify(on));
});

test("an upload is held to the same, row by row, and recorded once for the file", { skip }, async () => {
  const [p, q] = [await participant(null), await participant(null)];
  const file = `programmeId,cohortId,ascendParticipantId,status\n${ASCEND},${cohortA},${p},active\n${ASCEND},${cohortA},${q},active\n`;
  const send = async (who: Who) => {
    signIn(who);
    return (await csv()).importCsv("programme-enrolments", file);
  };
  const had = (await refusals(pa, "enrolment_create")).length;
  const said = await send(pa);
  assert.equal(said.errors.filter((x) => x.message.includes(ONLY.grid)).length, 2, JSON.stringify(said));
  assert.equal((await one("SELECT count(*)::int n FROM programme_enrolments WHERE ascend_participant_id = ANY($1)", [[p, q]])).n, 0);
  assert.equal((await refusals(pa, "enrolment_create")).length, had + 1);
  assert.equal((await send(sa)).inserted, 2);
  assert.equal((await one("SELECT count(*)::int n FROM programme_enrolments WHERE ascend_participant_id = ANY($1)", [[p, q]])).n, 2);
});

test("the Users page, the participant page and the cohort page", { skip }, async () => {
  const user = await login();
  const p = await participant(null);
  // The participant page: link a login.
  const link = async (who: Who) => {
    signIn(who);
    return outcome(async () => (await participantPage()).linkLoginAction(form({ participantId: p, userId: user })));
  };
  const page = `/admin/programmes/participants/${p}`;
  assert.deepEqual(await link(pa), { kind: "redirect", location: `${page}?error=super_admin_only` });
  assert.equal((await one("SELECT user_id FROM ascend_participants WHERE id = $1", [p])).user_id, null);
  assert.equal((await refusals(pa, "participant_login")).filter((r) => r.entity_id === p).length, 1);
  assert.deepEqual(await link(sa), { kind: "redirect", location: `${page}?done=linked` });

  // The Users page: yes or no to ASCEND.
  const { assignAscend } = await import("../../apps/web/src/lib/mel/membership.ts");
  const { db } = await import("../../packages/db/src/index.ts");
  assert.deepEqual(await assignAscend(db as never, pa as never, { userId: user, cohortId: cohortA, linkProfileId: null }), { ok: false, error: "forbidden" });
  assert.equal((await refusals(pa, "membership")).length, 1);
  assert.ok(await membership());

  // The cohort page: a completion that is taken back opens the enrolment again.
  const e = await enrol(p);
  const act = async (who: Who, action: "completionAction" | "revokeCompletionAction", fields: Record<string, string>) => {
    signIn(who);
    const r = await outcome(async () => (await cohortPage())[action](form({ cohortId: cohortA, ...fields })));
    return r.kind === "redirect" ? r.location.split("?")[1] : JSON.stringify(r);
  };
  assert.equal(await act(pa, "completionAction", { enrolmentId: e, outcome: "completed", reason: "All done" }), "done=completed");
  const { id: completionId } = await one("SELECT id FROM enrolment_completions WHERE enrolment_id = $1", [e]);
  // The page offers the form only to whom the action obeys; the other administrator reads why.
  const shown = async (who: Who) => {
    signIn(who);
    const { default: Page } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/page.tsx");
    const html = String(await render(withAppRouter(await Page({ params: Promise.resolve({ id: cohortA }), searchParams: Promise.resolve({}) }))));
    return html.slice(html.indexOf(`data-completion-id="${completionId}"`)).split("</li>")[0]!;
  };
  const [forPa, forSa] = [await shown(pa), await shown(sa)];
  assert.ok(forPa.includes("revoke-super-admin-only") && forPa.includes(words.admin.cohort.error.super_admin_only) && !forPa.includes('name="completionId"'), forPa);
  assert.ok(forSa.includes('name="completionId"') && !forSa.includes("revoke-super-admin-only"), forSa);
  assert.equal(await act(pa, "revokeCompletionAction", { completionId, reason: "Too early" }), "error=super_admin_only");
  assert.deepEqual(await one("SELECT e.status, c.revoked_at FROM programme_enrolments e JOIN enrolment_completions c ON c.enrolment_id = e.id WHERE e.id = $1", [e]), { status: "completed", revoked_at: null });
  assert.equal((await refusals(pa, "completion_revoked")).length, 1);
  assert.ok(words.admin.cohort.error.super_admin_only);
  assert.equal(await act(sa, "revokeCompletionAction", { completionId, reason: "Too early" }), "done=revoked");
  assert.equal((await one("SELECT status FROM programme_enrolments WHERE id = $1", [e])).status, "active");
});

test("password, role and switching on: a Super Admin's for every login linked to a participant, in any status", { skip }, async () => {
  const linked: Record<string, string> = {};
  for (const status of ["active", "withdrawn", "completed"]) {
    linked[status] = await login();
    await enrol(await participant(linked[status]!), status);
  }
  linked["no enrolment"] = await login();
  await participant(linked["no enrolment"]!);
  linked["teacher too"] = await login("teacher");
  await f.row("teachers", { school_id: school, full_name: `Dual ${t}`, active: true, user_id: linked["teacher too"] });
  await enrol(await participant(linked["teacher too"]!));
  const rttOnly = await login("teacher");
  await f.row("teachers", { school_id: school, full_name: `Only RTT ${t}`, active: true, user_id: rttOnly });

  const press = async (who: Who, action: "setPasswordAction" | "setRoleAction" | "setActiveAction", userId: string, more: Record<string, string>) => {
    signIn(who);
    return (await (await usersPage())[action](undefined, form({ userId, ...more }))) as State;
  };
  const password = () => ({ password: `Set-by-staff-${randomUUID()}` });
  const updates = (id: string) => fake.calls("PUT", `/admin/users/${id}`).length;
  for (const [status, id] of Object.entries(linked)) {
    const role = status === "teacher too" ? "teacher" : "member";
    const asked = updates(id);
    assert.equal((await press(pa, "setPasswordAction", id, password()))?.error, ONLY.users, `password, ${status}`);
    assert.equal((await press(pa, "setRoleAction", id, { role: "observer" }))?.error, ONLY.users, `role, ${status}`);
    assert.equal(updates(id), asked, `${status}: the sign-in service was not asked`);
    // The emergency stop stays with both; only a Super Admin takes it back.
    assert.ok((await press(pa, "setActiveAction", id, { active: "false" }))?.ok, `off, ${status}`);
    assert.equal((await press(pa, "setActiveAction", id, { active: "true" }))?.error, ONLY.users, `on, ${status}`);
    assert.deepEqual(await one("SELECT active, role::text FROM users WHERE id = $1", [id]), { active: false, role });
    assert.ok((await press(sa, "setActiveAction", id, { active: "true" }))?.ok, `on again, ${status}`);
    assert.ok((await press(sa, "setPasswordAction", id, password()))?.ok, `new password by a super admin, ${status}`);
  }
  for (const way of ["login_password", "login_role", "login_switched_on"]) assert.equal((await refusals(pa, way)).length, Object.keys(linked).length, way);
  // A teacher of RTT only: as before.
  assert.ok((await press(pa, "setPasswordAction", rttOnly, password()))?.ok);
  assert.ok((await press(pa, "setActiveAction", rttOnly, { active: "false" }))?.ok);
  assert.ok((await press(pa, "setActiveAction", rttOnly, { active: "true" }))?.ok);
  assert.ok((await press(pa, "setRoleAction", rttOnly, { role: "observer" }))?.ok);
});

test("somebody who has worked keeps the login: refused for a Super Admin too, in words", { skip }, async () => {
  const [a, b] = [await login(), await login()];
  const p = await participant(a);
  const e = await enrol(p);
  // A private note, written past the rules of the workbook: only that it exists matters here.
  await pg.query("SET session_replication_role = replica");
  await pg.query(
    "INSERT INTO workbook_notes (id, user_id, programme_id, enrolment_id, activity_id, version_id, block_id, body) VALUES ($1, $2, $3, $4, $5, $6, 'note', 'Invented')",
    [randomUUID(), a, ASCEND, e, randomUUID(), randomUUID()],
  );
  await pg.query("SET session_replication_role = origin");
  for (const userId of [b, ""]) {
    const r = await update(sa, "ascend-participants", p, await profileForm(p, { userId }));
    assert.ok(r?.error?.includes(words.adminData.dbError.participantLoginFixed), JSON.stringify(r));
  }
  assert.equal((await one("SELECT user_id FROM ascend_participants WHERE id = $1", [p])).user_id, a);
});
