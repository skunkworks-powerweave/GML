// Programme staff as an admin data table (spec 172 R4: RT-16; migration 0047,
// _post/019).
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
//   - programme staff are written by programme_admin and super_admin only and
//     audited INSIDE the write; who assigned a role is the server's;
//   - an indigenous trainer needs her OWN certification, live on the start date:
//     each way of failing it is refused in words on the field, before the
//     database's trigger would, and no constraint name reaches the user;
//   - the cohort is one of the programme's, and the end is not before the start;
//   - ending a role (Valid to) removes the person's later session duties, and an
//     edit that would leave a scheduled duty invalid is refused with a sentence;
//   - a revoked role is history: not edited;
//   - a CSV names the person, programme and cohort, reports an indigenous
//     trainer without a certification by line, and a repeated line by its line;
//   - the grid names people, roles and programmes in English, Hindi and Bhoti.
//
// Executed: the registry as it is; the real server actions, page and CSV import
// as a signed-in user, against Postgres.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { getTableName } from "drizzle-orm";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, form, type Fixture } from "./_admin-fixture.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { render, withAppRouter, request, decodeEntities } from "./_ui.js";
import { day, RTT_ALL, trainingWorld } from "./_training-admin-world.js";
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
  (await (await gridActions()).createRowAction(undefined, form({ entitySlug: "programme-staff", ...values }))) as State;
const update = async (rowId: string, values: Record<string, string>): Promise<State> =>
  (await (await gridActions()).updateRowAction(undefined, form({ entitySlug: "programme-staff", rowId, ...values }))) as State;

const as = (id: string, role: string) => signIn({ id, role });
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const msg = (locale: "en" | "hi" | "bo", path: string): string => {
  const v = path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${path} is not a message`);
  return v as string;
};
const NO_NAMES = /violates|constraint|programme_staff_|certifications_|session_staff_/i;

function cleanUp(f: Fixture, users: string[]) {
  f.defer(`DELETE FROM certifications WHERE user_id = ANY($1)`, [users]);
  f.defer(`DELETE FROM programme_staff WHERE user_id = ANY($1)`, [users]);
  f.defer(`DELETE FROM session_staff WHERE user_id = ANY($1)`, [users]);
}

test("programme staff are an admin-only data table audited inside the write; the revoke columns are not form fields", () => {
  const e = ADMIN_ENTITIES["programme-staff"];
  assert.ok(e, "programme-staff is not registered");
  assert.equal(getTableName(e.table), "programme_staff");
  assert.deepEqual([...e.readRoles].sort(), ["programme_admin", "super_admin"]);
  assert.deepEqual([...(e.mutateRoles ?? e.readRoles)].sort(), ["programme_admin", "super_admin"]);
  assert.equal(e.auditInTransaction, true);
  assert.match(e.auditName ?? "", /^[a-z_]+$/, "a hyphenated slug needs an auditName (docs/audit-actions.md)");
  for (const f of ["revokedAt", "revokedByUserId", "revokeReason", "assignedByUserId"]) assert.ok(!e.formFields.includes(f), `${f} is a form field`);
  assert.deepEqual(e.writeStamp!({ userId: "u1", op: "create" }), { assignedByUserId: "u1" });
  assert.ok(e.formFields.includes("engagement"), "engagement is recorded, and only shown (tests/governance/test_184)");
});

test("a role is made in the grid; an indigenous trainer needs her own live certification, refused in words", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("ps-grid");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const dolkar = await w.teacherOf("Dolkar");
      const stanzin = await w.teacherOf("Stanzin");
      cleanUp(f, [dolkar.user, stanzin.user, w.member]);
      as(w.admin, "programme_admin");
      const base = { userId: dolkar.user, programmeId: w.programme, staffRole: "indigenous_trainer", engagement: "staff", validFrom: day(-10) };

      // A plain role: made, stamped, audited in the write.
      const trainer = await create({ userId: w.member, programmeId: w.programme, cohortId: w.cohort, staffRole: "trainer", engagement: "volunteer", assignedByUserId: w.sadmin });
      assert.equal(trainer.ok, true, JSON.stringify(trainer));
      const row = (await c.query(`SELECT id, assigned_by_user_id, engagement, cohort_id, valid_from::text AS valid_from FROM programme_staff WHERE user_id = $1`, [w.member])).rows[0];
      assert.deepEqual([row.assigned_by_user_id, row.engagement, row.cohort_id, row.valid_from], [w.admin, "volunteer", w.cohort, day(0)], "stamped by the administrator; blank start is today");
      const log = await c.query(`SELECT action, user_id FROM audit_log WHERE entity_type = 'programme-staff' AND entity_id = $1`, [row.id]);
      assert.deepEqual(log.rows, [{ action: "admin.row.create", user_id: w.admin }]);

      // An indigenous trainer, every way of failing the certification.
      const none = await create(base);
      assert.match(none.fieldErrors?.certificationId ?? "", /needs her own certification/, JSON.stringify(none));
      assert.doesNotMatch(JSON.stringify(none), NO_NAMES);
      const othersCert = await w.certify(stanzin);
      const someoneElses = await create({ ...base, certificationId: othersCert });
      assert.match(someoneElses.fieldErrors?.certificationId ?? "", /belongs to someone else/, JSON.stringify(someoneElses));
      const late = await w.certify(dolkar, { certified_on: day(-5), revoked_at: new Date().toISOString(), revoke_reason: "test" });
      const revoked = await create({ ...base, certificationId: late });
      assert.match(revoked.fieldErrors?.certificationId ?? "", /not live on the role's start date/, JSON.stringify(revoked));
      await c.query(`UPDATE certifications SET revoked_at = NULL, revoke_reason = NULL WHERE id = $1`, [late]);
      const tooEarly = await create({ ...base, certificationId: late });
      assert.match(tooEarly.fieldErrors?.certificationId ?? "", /not live on the role's start date/, "the role starts before the certification was awarded");
      assert.doesNotMatch(JSON.stringify([someoneElses, revoked, tooEarly]), NO_NAMES);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM programme_staff WHERE user_id = ANY($1)`, [[dolkar.user, stanzin.user]])).rows[0].n, 0, "refusals added nothing");

      const ok = await create({ ...base, validFrom: day(-3), certificationId: late });
      assert.equal(ok.ok, true, JSON.stringify(ok));

      // The cohort is the programme's; the end is not before the start.
      const cohort = await create({ userId: w.member, programmeId: w.programme, cohortId: RTT_ALL, staffRole: "support" });
      assert.match(cohort.fieldErrors?.cohortId ?? "", /belongs to RTT/, JSON.stringify(cohort));
      const backwards = await create({ userId: w.member, programmeId: w.programme, staffRole: "support", validFrom: day(-1), validTo: day(-2) });
      assert.match(backwards.fieldErrors?.validTo ?? "", /cannot be before the start date/, JSON.stringify(backwards));
      const unknown = await create({ userId: w.member, programmeId: w.programme, staffRole: "chief" });
      assert.equal(unknown.ok, false);
      assert.ok(unknown.fieldErrors?.staffRole, JSON.stringify(unknown));

      // Only an administrator writes.
      as(w.teacherUser, "teacher");
      await assert.rejects(create({ userId: w.member, programmeId: w.programme, staffRole: "support" }), (e: unknown) => String((e as { digest?: string }).digest).includes("/forbidden"));
    } finally {
      await f.cleanup();
    }
  });
});

test("ending a role removes later duties; an edit that strands a scheduled duty is refused in words; a revoked role is not edited", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("ps-edit");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      cleanUp(f, [w.member]);
      const role = await w.staff(w.member, "trainer", { valid_from: day(-30) });
      const soon = await w.session(3);
      const later = await w.session(7);
      const soonDuty = await w.duty(soon, role, w.member, "trainer");
      const laterDuty = await w.duty(later, role, w.member, "trainer");
      as(w.admin, "programme_admin");
      const same = { userId: w.member, programmeId: w.programme, staffRole: "trainer", engagement: "staff", validFrom: day(-30) };

      // A different role would leave the trainer duties invalid: the database says no, and the sentence says why.
      const stranded = await update(role, { ...same, staffRole: "training_observer" });
      assert.equal(stranded.ok, false, JSON.stringify(stranded));
      assert.ok(stranded.error?.includes(msg("en", "adminData.dbError.dutyKeepsRoleScheduled")), JSON.stringify(stranded));
      assert.doesNotMatch(JSON.stringify(stranded), NO_NAMES);
      assert.equal((await c.query(`SELECT staff_role FROM programme_staff WHERE id = $1`, [role])).rows[0].staff_role, "trainer");

      // Ending the role after the first session removes the later duty and keeps the first.
      const ended = await update(role, { ...same, validTo: day(5) });
      assert.equal(ended.ok, true, JSON.stringify(ended));
      const duties = Object.fromEntries((await c.query(`SELECT id, removed_at, removal_reason FROM session_staff WHERE id = ANY($1)`, [[soonDuty, laterDuty]])).rows.map((r) => [r.id, r]));
      assert.equal(duties[soonDuty].removed_at, null);
      assert.equal(duties[laterDuty].removal_reason, "role ended");
      const updated = await c.query(`SELECT metadata FROM audit_log WHERE entity_type = 'programme-staff' AND entity_id = $1 AND action = 'admin.row.update'`, [role]);
      assert.equal(updated.rows.length, 1, "only the update that landed is audited");

      // A revoked role is history.
      await c.query(`UPDATE programme_staff SET revoked_at = now(), revoke_reason = 'test' WHERE id = $1`, [role]);
      const history = await update(role, { ...same, validTo: day(6) });
      assert.equal(history.ok, false);
      assert.ok(history.error?.includes(msg("en", "adminData.guard.staffRoleRevoked")), JSON.stringify(history));
    } finally {
      await f.cleanup();
    }
  });
});

test("a CSV names person, programme and cohort, and reports a missing certification and a repeated line by line", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("ps-csv");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const dolkar = await w.teacherOf("Dolkar");
      cleanUp(f, [dolkar.user, w.member]);
      as(w.admin, "programme_admin");
      const programmeCode = `T${t.slice(-22)}`;
      const email = (await c.query(`SELECT email FROM users WHERE id = $1`, [w.member])).rows[0].email as string;
      const dolkarEmail = (await c.query(`SELECT email FROM users WHERE id = $1`, [dolkar.user])).rows[0].email as string;
      for (const locale of ["en", "hi", "bo"] as const) {
        await c.query(`DELETE FROM programme_staff WHERE user_id = ANY($1)`, [[dolkar.user, w.member]]);
        request.locale = locale;
        const file = [
          "user,programme,cohort,staffRole,engagement,validFrom",
          `${email},${programmeCode},${programmeCode} · C1,trainer,staff,${day(-20)}`,
          // the same person, role, programme and start again
          `${email},${programmeCode},${programmeCode} · C1,trainer,staff,${day(-20)}`,
          // an indigenous trainer without her certification
          `${dolkarEmail},${programmeCode},,indigenous_trainer,staff,${day(-20)}`,
          // a programme that is not there
          `${email},No such programme ${t},,support,staff,${day(-20)}`,
        ].join("\n");
        const r = await importCsv("programme-staff", file);
        assert.equal(r.inserted, 1, `${locale}: ${JSON.stringify(r)}`);
        const byLine = Object.fromEntries(r.errors.map((e) => [e.row, e.message]));
        assert.deepEqual(Object.keys(byLine).sort(), ["3", "4", "5"], `${locale}: ${JSON.stringify(r.errors)}`);
        assert.ok(byLine[3]!.includes(msg(locale, "adminData.import.repeatsLine").replace("{line}", "2")), `${locale}: line 3 repeats line 2: ${byLine[3]}`);
        assert.ok(byLine[4]!.includes(msg(locale, "adminData.validation.staffNeedsCertification")), `${locale}: line 4 needs a certification: ${byLine[4]}`);
        assert.ok(byLine[5]!.startsWith("programmeId:"), `${locale}: line 5 names no programme: ${byLine[5]}`);
        assert.doesNotMatch(JSON.stringify(r.errors), NO_NAMES);
        const rows = (await c.query(`SELECT staff_role, cohort_id, assigned_by_user_id FROM programme_staff WHERE user_id = $1`, [w.member])).rows;
        assert.deepEqual(rows, [{ staff_role: "trainer", cohort_id: w.cohort, assigned_by_user_id: w.admin }], `${locale}: the good line, with its cohort named and the importer stamped`);
      }
      // The same file again: the record is reported as already there, not added a second time.
      request.locale = "en";
      const again = await importCsv("programme-staff", ["user,programme,staffRole,validFrom", `${email},${programmeCode},trainer,${day(-20)}`].join("\n"));
      assert.equal(again.inserted, 0);
      assert.match(again.errors[0]?.message ?? "", /looks like a record already/i);
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});

test("the grid names people, roles and programmes in English, Hindi and Bhoti", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("ps-ui");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const dolkar = await w.teacherOf("Dolkar");
      cleanUp(f, [dolkar.user, w.member]);
      const cert = await w.certify(dolkar);
      const role = await w.staff(dolkar.user, "indigenous_trainer", { certification_id: cert, valid_from: day(-30), cohort_id: w.cohort });
      await w.staff(w.member, "training_observer", { engagement: "volunteer" });
      const { default: Grid } = await gridPage();
      request.cookies = { "gml-device": "desktop" };
      for (const locale of ["en", "hi", "bo"] as const) {
        as(w.admin, "programme_admin");
        request.locale = locale;
        const html = text(await render(withAppRouter(await Grid({ params: Promise.resolve({ entity: "programme-staff" }), searchParams: Promise.resolve({}) }))));
        assert.ok(html.includes(msg(locale, "adminData.entities.programme-staff.label")), `${locale}: the title`);
        assert.ok(html.includes(`Dolkar ${t}`) && html.includes(`Tracking ${t}`) && html.includes(`C1 ${t}`), `${locale}: person, programme and cohort by name`);
        assert.ok(!html.includes(dolkar.user) && !html.includes(role) && !html.includes(cert), `${locale}: no ids`);
        for (const v of ["indigenous_trainer", "training_observer"]) assert.ok(html.includes(msg(locale, `adminData.entities.programme-staff.enum.staffRole.${v}`)), `${locale}: role ${v}`);
        assert.ok(html.includes(msg(locale, "adminData.entities.programme-staff.enum.engagement.volunteer")), `${locale}: engagement`);
        // The certification picker names the person and the kind, in the viewer's language.
        assert.ok(html.includes(msg(locale, "adminData.references.certificationKind.indigenous_trainer")), `${locale}: the certification's kind`);
        assert.ok(html.includes(`Dolkar ${t}`) && html.includes(msg(locale, "adminData.entities.programme-staff.help.certificationId")), `${locale}: help`);
        if (locale !== "en") assert.ok(!html.includes(msg("en", "adminData.entities.programme-staff.label")), `${locale}: English title`);
      }
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});
