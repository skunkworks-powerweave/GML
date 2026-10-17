// Session staff as an admin data table (spec 172 R4: RT-16; migration 0047,
// _post/019).
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
//   - session duties are written by programme_admin and super_admin only and
//     audited INSIDE the write; the person is the programme role's (whatever was
//     typed) and who assigned the duty is the server's;
//   - a duty the database refuses (a role that is not live on the session date,
//     a duty that does not fit the role, another cohort, a cancelled session, an
//     expired certification, an inactive login, the same person twice) is refused
//     with a sentence in the user's language that says WHY, never a constraint name;
//   - a duty is never deleted, one by one or in a batch: it is REMOVED, by giving
//     a removal reason, and the server stamps when and by whom; a removed duty is
//     history, a live one keeps its session, role and responsibility;
//   - a CSV names the session and the programme role, and reports an invalid duty
//     by line, in the user's language;
//   - the grid names sessions (title, date, programme) and roles in English,
//     Hindi and Bhoti.
//
// Executed: the registry as it is; the real server actions, page and CSV import
// as a signed-in user, against Postgres.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getTableName } from "drizzle-orm";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, form, redirectOf, type Fixture } from "./_admin-fixture.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { render, withAppRouter, request, decodeEntities } from "./_ui.js";
import { day, trainingWorld, type TrainingWorld } from "./_training-admin-world.js";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const gridActions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const csv = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");
const gridPage = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/page.tsx");

type State = { ok?: boolean; error?: string; fieldErrors?: Record<string, string> };
const create = async (values: Record<string, string>): Promise<State> =>
  (await (await gridActions()).createRowAction(undefined, form({ entitySlug: "session-staff", ...values }))) as State;
const update = async (rowId: string, values: Record<string, string>): Promise<State> =>
  (await (await gridActions()).updateRowAction(undefined, form({ entitySlug: "session-staff", rowId, ...values }))) as State;

const as = (id: string, role: string) => signIn({ id, role });
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const msg = (locale: "en" | "hi" | "bo", path: string): string => {
  const v = path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${path} is not a message`);
  return v as string;
};
const NO_NAMES = /violates|constraint|session_staff_|programme_staff_|rtt_sessions_|_consistent|trigger/i;

function cleanUp(f: Fixture, users: string[]) {
  f.defer(`DELETE FROM certifications WHERE user_id = ANY($1)`, [users]);
  f.defer(`DELETE FROM programme_staff WHERE user_id = ANY($1)`, [users]);
  f.defer(`DELETE FROM session_staff WHERE user_id = ANY($1)`, [users]);
}

/** The people, their roles and a few sessions: a trainer, an assistant, a trainer of one cohort. */
async function staffed(f: Fixture, w: TrainingWorld) {
  const trainer = await f.user("member", "trainer");
  const assistant = await f.user("member", "assistant");
  const cohortTrainer = await f.user("member", "cohorttrainer");
  const trainerRole = await w.staff(trainer, "trainer", { valid_from: day(-30) });
  const assistantRole = await w.staff(assistant, "assistant_trainer", { valid_from: day(-30) });
  const cohortRole = await w.staff(cohortTrainer, "trainer", { valid_from: day(-30), cohort_id: w.cohort });
  cleanUp(f, [trainer, assistant, cohortTrainer]);
  return { trainer, assistant, cohortTrainer, trainerRole, assistantRole, cohortRole, people: [trainer, assistant, cohortTrainer] };
}

test("session staff are an admin-only data table audited inside the write; a duty is removed, never deleted", async () => {
  const e = ADMIN_ENTITIES["session-staff"];
  assert.ok(e, "session-staff is not registered");
  assert.equal(getTableName(e.table), "session_staff");
  assert.deepEqual([...e.readRoles].sort(), ["programme_admin", "super_admin"]);
  assert.deepEqual([...(e.mutateRoles ?? e.readRoles)].sort(), ["programme_admin", "super_admin"]);
  assert.equal(e.auditInTransaction, true);
  assert.match(e.auditName ?? "", /^[a-z_]+$/, "a hyphenated slug needs an auditName (docs/audit-actions.md)");
  for (const f of ["removedAt", "removedByUserId", "assignedAt", "assignedByUserId"]) assert.ok(!e.formFields.includes(f), `${f} is a form field`);

  assert.deepEqual(e.writeStamp!({ userId: "u1", op: "create" }), { assignedByUserId: "u1" });
  // Giving a removal reason removes the duty, once; the server stamps when and by whom.
  const stamp = e.writeStamp!({ userId: "u1", op: "update", before: { removedAt: null }, after: { removalReason: "ill" } });
  assert.deepEqual(Object.keys(stamp).sort(), ["removedAt", "removedByUserId"]);
  assert.deepEqual(e.writeStamp!({ userId: "u1", op: "update", before: { removedAt: null }, after: { removalReason: null } }), {});

  const db = undefined as never;
  const live = { id: "d1", removedAt: null, rttSessionId: "s", programmeStaffId: "p", responsibility: "trainer" };
  assert.equal((await e.guardMutation!("delete", live, undefined, db))?.key, "guard.dutyUndeletable");
  assert.equal(await e.guardMutation!("update", live, { ...live, removalReason: "ill" }, db), null);
  assert.equal((await e.guardMutation!("update", live, { ...live, responsibility: "support" }, db))?.key, "guard.dutyKeepsPlace");
  assert.equal((await e.guardMutation!("update", { ...live, removedAt: new Date() }, { ...live }, db))?.key, "guard.dutyRemoved");
});

test("a duty is made in the grid: the person is the role's, the assigner the server's, every refusal in words", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("ss-grid");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const s = await staffed(f, w);
      const dolkar = await w.teacherOf("Dolkar");
      cleanUp(f, [dolkar.user]);
      const session = await w.session(5);
      as(w.admin, "programme_admin");

      // Made without a person; a person typed for someone else is ignored; audited in the write.
      const made = await create({ rttSessionId: session, programmeStaffId: s.trainerRole, responsibility: "trainer", userId: s.assistant, assignedByUserId: w.sadmin });
      assert.equal(made.ok, true, JSON.stringify(made));
      const row = (await c.query(`SELECT id, user_id, assigned_by_user_id, removed_at FROM session_staff WHERE rtt_session_id = $1`, [session])).rows[0];
      assert.deepEqual([row.user_id, row.assigned_by_user_id, row.removed_at], [s.trainer, w.admin, null]);
      const log = await c.query(`SELECT action, user_id FROM audit_log WHERE entity_type = 'session-staff' AND entity_id = $1`, [row.id]);
      assert.deepEqual(log.rows, [{ action: "admin.row.create", user_id: w.admin }]);

      const refused = async (why: string, values: Record<string, string>, key: string) => {
        const r = await create(values);
        assert.equal(r.ok, false, `${why}: ${JSON.stringify(r)}`);
        assert.ok(r.error?.includes(msg("en", `adminData.${key}`)), `${why}: ${JSON.stringify(r)}`);
        assert.doesNotMatch(JSON.stringify(r), NO_NAMES, why);
      };
      // The same person twice on a session.
      await refused("the same person twice", { rttSessionId: session, programmeStaffId: s.trainerRole, responsibility: "support" }, "dbError.dutyAlreadyOnSession");
      await refused("an assistant as trainer", { rttSessionId: session, programmeStaffId: s.assistantRole, responsibility: "trainer" }, "dbError.dutyDoesNotFit");
      await refused("a role for another cohort", { rttSessionId: await w.session(6, w.otherCohort), programmeStaffId: s.cohortRole, responsibility: "trainer" }, "dbError.dutyOtherCohort");
      const later = await f.user("member", "later");
      cleanUp(f, [later]);
      await refused("a role that starts after the session", { rttSessionId: session, programmeStaffId: await w.staff(later, "trainer", { valid_from: day(10) }), responsibility: "trainer" }, "dbError.dutyRoleNotLive");
      const cancelled = await w.session(8);
      await c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [cancelled]);
      await refused("a cancelled session", { rttSessionId: cancelled, programmeStaffId: s.trainerRole, responsibility: "trainer" }, "dbError.dutySessionCancelled");
      const cert = await w.certify(dolkar, { valid_until: day(30) });
      const indigenous = await w.staff(dolkar.user, "indigenous_trainer", { certification_id: cert, valid_from: day(-30) });
      await refused("a certification that has expired by then", { rttSessionId: await w.session(60), programmeStaffId: indigenous, responsibility: "trainer" }, "dbError.dutyCertificationNotLive");
      const gone = await f.user("member", "gone");
      cleanUp(f, [gone]);
      const goneRole = await w.staff(gone, "trainer", { valid_from: day(-30) });
      await c.query(`UPDATE users SET active = false WHERE id = $1`, [gone]);
      await refused("an inactive login", { rttSessionId: session, programmeStaffId: goneRole, responsibility: "trainer" }, "dbError.dutyLoginInactive");

      // A role that is not there: the field, in words.
      const ghost = await create({ rttSessionId: session, programmeStaffId: randomUUID(), responsibility: "trainer" });
      assert.equal(ghost.ok, false);
      assert.match(ghost.fieldErrors?.programmeStaffId ?? "", /refers to a row that does not exist/, JSON.stringify(ghost));
      // A duty cannot be born removed.
      const born = await create({ rttSessionId: await w.session(9), programmeStaffId: s.trainerRole, responsibility: "trainer", removalReason: "never" });
      assert.match(born.fieldErrors?.removalReason ?? "", /leave this empty when adding/, JSON.stringify(born));
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM session_staff WHERE user_id = ANY($1)`, [[...s.people, dolkar.user, gone, later]])).rows[0].n, 1, "refusals added nothing");

      // The same refusal, said in each language.
      for (const locale of ["hi", "bo"] as const) {
        request.locale = locale;
        const r = await create({ rttSessionId: session, programmeStaffId: s.assistantRole, responsibility: "trainer" });
        assert.ok(r.error?.includes(msg(locale, "adminData.dbError.dutyDoesNotFit")), `${locale}: ${JSON.stringify(r)}`);
        assert.ok(!r.error?.includes(msg("en", "adminData.dbError.dutyDoesNotFit")), `${locale}: English leaked`);
        assert.doesNotMatch(JSON.stringify(r), NO_NAMES);
      }
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});

test("a duty is never deleted: it is removed with a reason, by whom and when stamped, and then it is history", { skip }, async () => {
  const { deleteRowAction, bulkDeleteAction } = await gridActions();
  await withClient(async (c) => {
    const t = tag("ss-remove");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const s = await staffed(f, w);
      const session = await w.session(5);
      const duty = await w.duty(session, s.trainerRole, s.trainer, "trainer");
      as(w.admin, "programme_admin");
      const same = { rttSessionId: session, programmeStaffId: s.trainerRole, responsibility: "trainer" };

      // No hard delete, singly or in a batch; the row stays.
      assert.match((await redirectOf(deleteRowAction(form({ entitySlug: "session-staff", rowId: duty })))) ?? "", /error=locked/);
      assert.match((await redirectOf(bulkDeleteAction(form({ entitySlug: "session-staff", rowIds: [duty] })))) ?? "", /error=locked/);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM session_staff WHERE id = $1`, [duty])).rows[0].n, 1);

      // A live duty keeps its place: changing the responsibility (or session, or role) is refused in words.
      const moved = await update(duty, { ...same, responsibility: "support" });
      assert.equal(moved.ok, false);
      assert.ok(moved.error?.includes(msg("en", "adminData.guard.dutyKeepsPlace")), JSON.stringify(moved));

      // Removing it: a reason, and the server stamps the rest.
      const removed = await update(duty, { ...same, removalReason: "Fell ill" });
      assert.equal(removed.ok, true, JSON.stringify(removed));
      const row = (await c.query(`SELECT removed_at, removed_by_user_id, removal_reason FROM session_staff WHERE id = $1`, [duty])).rows[0];
      assert.deepEqual([row.removed_at !== null, row.removed_by_user_id, row.removal_reason], [true, w.admin, "Fell ill"]);
      const log = await c.query(`SELECT metadata FROM audit_log WHERE entity_type = 'session-staff' AND entity_id = $1 AND action = 'admin.row.update'`, [duty]);
      assert.equal(log.rows.length, 1);
      assert.deepEqual(Object.keys(log.rows[0].metadata.changes).sort(), ["removalReason", "removedAt", "removedByUserId"], "the audit row carries the stamps");

      // History: not edited again, and still not deleted.
      const again = await update(duty, { ...same, removalReason: "Changed my mind" });
      assert.equal(again.ok, false);
      assert.ok(again.error?.includes(msg("en", "adminData.guard.dutyRemoved")), JSON.stringify(again));
      assert.match((await redirectOf(deleteRowAction(form({ entitySlug: "session-staff", rowId: duty })))) ?? "", /error=locked/);

      // Her place on the session is free again: she can be staffed once more.
      const back = await create({ ...same, responsibility: "support" });
      assert.equal(back.ok, true, JSON.stringify(back));
    } finally {
      await f.cleanup();
    }
  });
});

test("a CSV names the session and the role, and reports an invalid duty by line in the user's language", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("ss-csv");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const s = await staffed(f, w);
      const one = await w.session(5);
      const two = await w.session(6);
      const titleOf = async (id: string) => (await c.query(`SELECT title FROM rtt_sessions WHERE id = $1`, [id])).rows[0].title as string;
      as(w.admin, "programme_admin");
      for (const locale of ["en", "hi", "bo"] as const) {
        await c.query(`DELETE FROM session_staff WHERE user_id = ANY($1)`, [s.people]);
        request.locale = locale;
        const file = [
          "rttSession,programmeStaffId,responsibility",
          // the session by title; the role by id
          `${await titleOf(one)},${s.trainerRole},trainer`,
          // an assistant cannot take the trainer duty
          `${await titleOf(two)},${s.assistantRole},trainer`,
          // a session that is not there
          `No such session ${t},${s.trainerRole},trainer`,
        ].join("\n");
        const r = await importCsv("session-staff", file);
        assert.equal(r.inserted, 1, `${locale}: ${JSON.stringify(r)}`);
        const byLine = Object.fromEntries(r.errors.map((e) => [e.row, e.message]));
        assert.deepEqual(Object.keys(byLine).sort(), ["3", "4"], `${locale}: ${JSON.stringify(r.errors)}`);
        assert.ok(byLine[3]!.includes(msg(locale, "adminData.dbError.dutyDoesNotFit")), `${locale}: line 3 says why: ${byLine[3]}`);
        assert.ok(byLine[4]!.startsWith("rttSessionId:"), `${locale}: line 4 names no session: ${byLine[4]}`);
        assert.doesNotMatch(JSON.stringify(r.errors), NO_NAMES);
        if (locale !== "en") assert.ok(!byLine[3]!.includes(msg("en", "adminData.dbError.dutyDoesNotFit")), `${locale}: English leaked`);
        const rows = (await c.query(`SELECT rtt_session_id, user_id, assigned_by_user_id FROM session_staff WHERE user_id = ANY($1)`, [s.people])).rows;
        assert.deepEqual(rows, [{ rtt_session_id: one, user_id: s.trainer, assigned_by_user_id: w.admin }], `${locale}: the person is the role's, the importer stamped`);
      }
      // Removing a duty by CSV: the id and a reason.
      request.locale = "en";
      const [{ id }] = (await c.query(`SELECT id FROM session_staff WHERE user_id = $1`, [s.trainer])).rows;
      const removal = await importCsv("session-staff", ["id,removalReason", `${id},Cancelled by the school`].join("\n"));
      assert.equal(removal.updated, 1, JSON.stringify(removal));
      assert.notEqual((await c.query(`SELECT removed_at FROM session_staff WHERE id = $1`, [id])).rows[0].removed_at, null);
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});

test("the grid names the session (title, date, programme) and the role in English, Hindi and Bhoti", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("ss-ui");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const s = await staffed(f, w);
      const session = await w.session(5);
      const duty = await w.duty(session, s.trainerRole, s.trainer, "trainer");
      const title = (await c.query(`SELECT title FROM rtt_sessions WHERE id = $1`, [session])).rows[0].title as string;
      const { default: Grid } = await gridPage();
      request.cookies = { "gml-device": "desktop" };
      for (const locale of ["en", "hi", "bo"] as const) {
        as(w.admin, "programme_admin");
        request.locale = locale;
        const html = text(await render(withAppRouter(await Grid({ params: Promise.resolve({ entity: "session-staff" }), searchParams: Promise.resolve({}) }))));
        assert.ok(html.includes(msg(locale, "adminData.entities.session-staff.label")), `${locale}: the title`);
        assert.ok(html.includes(`${title} · ${day(5)} · T${t.slice(-22)}`), `${locale}: the session by title, date and programme`);
        assert.ok(html.includes(`trainer ${t} · ${msg(locale, "adminData.references.staffRole.trainer")} · T${t.slice(-22)}`), `${locale}: the role by person, role and programme`);
        assert.ok(html.includes(msg(locale, "adminData.entities.session-staff.enum.responsibility.trainer")), `${locale}: the duty`);
        assert.ok(!html.includes(duty) && !html.includes(session) && !html.includes(s.trainerRole), `${locale}: no ids`);
        assert.ok(html.includes(msg(locale, "adminData.entities.session-staff.help.removalReason")), `${locale}: the removal help`);
        if (locale !== "en") assert.ok(!html.includes(msg("en", "adminData.entities.session-staff.label")), `${locale}: English title`);
      }
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});
