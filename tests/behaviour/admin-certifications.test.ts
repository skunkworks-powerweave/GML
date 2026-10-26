// Certifications as an admin data table, and revoking one (spec 172 R4: RT-15,
// BD-4; migration 0047, _post/019).
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
//   - certifications are written by programme_admin and super_admin only and
//     audited INSIDE the write; they take no CSV import and are never deleted;
//   - who certified her is the server's: stamped on create, whatever was sent;
//   - an indigenous-trainer certification names a teacher record that belongs to
//     the chosen login, said in words on the field (the database holds it too),
//     and no constraint name reaches the user;
//   - Revoke needs a reason, sets revoked_at / revoked_by / reason, and writes
//     `certification.revoked` in the SAME transaction: with the audit row failing,
//     nothing is revoked. The database then revokes the programme roles resting on
//     the certification and removes those people's session duties from today on,
//     keeping past ones;
//   - a revoked certification is history: not edited, not revoked twice;
//   - who may be certified is a WARNING, never a refusal (AP-F): a certification
//     for a teacher not recorded as an active government-school teacher in
//     Ladakh (private or unrecorded school type, another or unrecorded State,
//     inactive) is saved and answers one notice, a government Ladakh teacher
//     none, and a notice that cannot be read never fails the save;
//   - the grid and the revoke page speak English, Hindi and Bhoti.
//
// Executed: the registry as it is; the real server actions, pages and CSV
// import as a signed-in user, against Postgres.

import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { getTableName } from "drizzle-orm";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, form, redirectOf, type Fixture } from "./_admin-fixture.js";
import { closeAppDb, outcome, signIn } from "./_server-actions.js";
import { render, withAppRouter, request, decodeEntities } from "./_ui.js";
import { withRowFault } from "./_fake_gotrue.ts";
import { day, trainingWorld } from "./_training-admin-world.js";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const gridActions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const csv = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");
const revokeActions = () => import("../../apps/web/src/app/(authenticated)/admin/certifications/[id]/revoke/actions.ts");
const revokePage = () => import("../../apps/web/src/app/(authenticated)/admin/certifications/[id]/revoke/page.tsx");
const gridPage = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/page.tsx");

type State = { ok?: boolean; error?: string; fieldErrors?: Record<string, string>; notices?: string[] };
const create = async (values: Record<string, string>): Promise<State> =>
  (await (await gridActions()).createRowAction(undefined, form({ entitySlug: "certifications", ...values }))) as State;
const update = async (rowId: string, values: Record<string, string>): Promise<State> =>
  (await (await gridActions()).updateRowAction(undefined, form({ entitySlug: "certifications", rowId, ...values }))) as State;

const LOCALES = ["en", "hi", "bo"] as const;
const as = (id: string, role: string) => signIn({ id, role });
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const msg = (locale: "en" | "hi" | "bo", path: string): string => {
  const v = path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${path} is not a message`);
  return v as string;
};
const DOC = readFileSync(new URL("../../docs/audit-actions.md", import.meta.url), "utf8");
const documentedKeys = (action: string) => {
  const line = DOC.split("\n").find((l) => l.startsWith(`| \`${action}\` |`));
  assert.ok(line, `${action} is missing from docs/audit-actions.md`);
  return new Set([...line.split("|")[3]!.matchAll(/`([A-Za-z_][A-Za-z0-9_]*)`/g)].map((m) => m[1]!));
};

/** The cleanup the grid's and the revoke's rows need, registered before they exist (it runs before the world's). */
function cleanUp(f: Fixture, users: string[]) {
  f.defer(`DELETE FROM certifications WHERE user_id = ANY($1)`, [users]);
  f.defer(`DELETE FROM programme_staff WHERE user_id = ANY($1)`, [users]);
  f.defer(`DELETE FROM session_staff WHERE user_id = ANY($1)`, [users]);
}

// ── The registry ─────────────────────────────────────────────────────────────

test("certifications are an admin-only data table audited inside the write: no import, no delete, a Revoke link", async () => {
  const e = ADMIN_ENTITIES.certifications;
  assert.ok(e, "certifications is not registered");
  assert.equal(getTableName(e.table), "certifications");
  assert.deepEqual([...e.readRoles].sort(), ["programme_admin", "super_admin"]);
  assert.deepEqual([...(e.mutateRoles ?? e.readRoles)].sort(), ["programme_admin", "super_admin"]);
  assert.equal(e.auditInTransaction, true);
  assert.equal(e.noImport, true);
  assert.equal(typeof e.notices, "function", "the eligibility warning is the entity's notice");
  // The revoke columns are the revoke page's, not form fields; the certifier is stamped.
  for (const f of ["revokedAt", "revokedByUserId", "revokeReason", "certifiedByUserId"]) assert.ok(!e.formFields.includes(f), `${f} is a form field`);
  assert.deepEqual(e.writeStamp!({ userId: "u1", op: "create" }), { certifiedByUserId: "u1" });

  const db = undefined as never;
  assert.equal((await e.guardMutation!("delete", { id: "c1" }, undefined, db))?.key, "guard.certificationUndeletable");
  assert.equal(await e.guardMutation!("update", { id: "c1", revokedAt: null }, { id: "c1" }, db), null);
  assert.equal((await e.guardMutation!("update", { id: "c1", revokedAt: new Date() }, { id: "c1" }, db))?.key, "guard.certificationRevoked");
  const link = e.rowLinks![0]!;
  assert.equal(link.href({ id: "abc" }), "/admin/certifications/abc/revoke");
  assert.equal(link.show!({ revokedAt: null }), true);
  assert.equal(link.show!({ revokedAt: new Date() }), false);
});

// ── The data table ───────────────────────────────────────────────────────────

test("a certification is made in the grid: certified_by is the server's, the teacher must be the login's, in words", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("cert-grid");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const dolkar = await w.teacherOf("Dolkar");
      const stanzin = await w.teacherOf("Stanzin");
      cleanUp(f, [dolkar.user, stanzin.user]);
      as(w.admin, "programme_admin");
      const base = { userId: dolkar.user, kind: "indigenous_trainer", certifiedOn: day(-30) };

      // Her own teacher record: made, stamped with the administrator whatever the form said, and audited in the write.
      const made = await create({ ...base, teacherId: dolkar.teacher, certificateNumber: `CN-${t}`, validUntil: "", certifiedByUserId: w.sadmin });
      assert.equal(made.ok, true, JSON.stringify(made));
      const row = (await c.query(`SELECT id, certified_by_user_id, certificate_number, valid_until FROM certifications WHERE user_id = $1`, [dolkar.user])).rows[0];
      assert.deepEqual([row.certified_by_user_id, row.certificate_number, row.valid_until], [w.admin, `CN-${t}`, null]);
      const log = await c.query(`SELECT action, user_id FROM audit_log WHERE entity_type = 'certifications' AND entity_id = $1`, [row.id]);
      assert.deepEqual(log.rows, [{ action: "admin.row.create", user_id: w.admin }]);

      // Someone else's teacher record: refused in words, on the field.
      const wrong = await create({ ...base, userId: stanzin.user, teacherId: dolkar.teacher });
      assert.equal(wrong.ok, false, JSON.stringify(wrong));
      assert.match(wrong.fieldErrors?.teacherId ?? "", /not linked to the chosen login/, JSON.stringify(wrong));
      assert.doesNotMatch(JSON.stringify(wrong), /violates|constraint|certification_teacher_matches|certifications_/i);
      // An indigenous trainer without a teacher record, and an end before the start.
      const none = await create({ ...base, userId: stanzin.user });
      assert.match(none.fieldErrors?.teacherId ?? "", /names the teacher record/, JSON.stringify(none));
      const backwards = await create({ ...base, userId: stanzin.user, teacherId: stanzin.teacher, validUntil: day(-60) });
      assert.match(backwards.fieldErrors?.validUntil ?? "", /cannot be before the date certified/, JSON.stringify(backwards));
      // A second live certification of the kind: the database's rule, in words, no constraint name.
      const twice = await create({ ...base, teacherId: dolkar.teacher, certificateNumber: `CN2-${t}` });
      assert.equal(twice.ok, false);
      assert.ok(twice.error?.includes(msg("en", "adminData.dbError.certificationLive")), JSON.stringify(twice));
      assert.doesNotMatch(JSON.stringify(twice), /violates|constraint|certifications_live_uq/i);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM certifications WHERE user_id = ANY($1)`, [[dolkar.user, stanzin.user]])).rows[0].n, 1, "refusals added nothing");

      // Only an administrator writes.
      as(w.teacherUser, "teacher");
      await assert.rejects(create({ ...base, userId: stanzin.user, teacherId: stanzin.teacher }), (e: unknown) => String((e as { digest?: string }).digest).includes("/forbidden"));
    } finally {
      await f.cleanup();
    }
  });
});

test("AP-F: a certification for a teacher not recorded as an active government-school teacher in Ladakh is saved with one notice, in words; an eligible one with none", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("cert-warn");
    const f = fixture(c, t);
    const entity = ADMIN_ENTITIES.certifications!;
    const real = entity.notices!;
    try {
      const w = await trainingWorld(f, t);
      const dolkar = await w.teacherOf("Dolkar");
      cleanUp(f, [dolkar.user]);
      const ladakh = (await c.query(`SELECT id FROM states WHERE code = 'LA'`)).rows[0]?.id as string;
      assert.ok(ladakh, "Ladakh is a State (migration 0048)");
      const elsewhere = await f.row("states", { name: `State ${t}`, code: t.slice(-8) });
      // Registered after the State, so it runs before the State is deleted.
      f.defer(`UPDATE districts SET state_id = NULL WHERE id = $1`, [w.district]);
      /** Where Dolkar works: her school's type and the State of its district (null = not recorded). */
      const place = async (management: string | null, state: string | null) => {
        await c.query(`UPDATE schools SET management = $2 WHERE id = $1`, [w.school, management]);
        await c.query(`UPDATE districts SET state_id = $2 WHERE id = $1`, [w.district, state]);
      };
      const warning = (locale: (typeof LOCALES)[number]) => msg(locale, "adminData.notice.certificationEligibility").replace("{teacher}", dolkar.name);
      as(w.admin, "programme_admin");

      // A private school in Ladakh: the certification is made and audited, with the notice.
      await place("private", ladakh);
      const made = await create({ userId: dolkar.user, teacherId: dolkar.teacher, kind: "indigenous_trainer", certifiedOn: day(-30) });
      assert.equal(made.ok, true, JSON.stringify(made));
      assert.deepEqual(made.notices, [warning("en")]);
      const cert = (await c.query(`SELECT id FROM certifications WHERE user_id = $1`, [dolkar.user])).rows[0].id as string;
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity_type = 'certifications' AND entity_id = $1 AND action = 'admin.row.create'`, [cert])).rows[0].n, 1);

      // Saved again, wherever she works and whatever the language: one notice, her name in it, nothing refused.
      const resave = (note: string) =>
        update(cert, { userId: dolkar.user, teacherId: dolkar.teacher, kind: "indigenous_trainer", certifiedOn: day(-30), notes: note });
      const unfit: Array<[string, string | null, string | null]> = [
        ["a private school in Ladakh", "private", ladakh],
        ["a school whose type is not recorded", null, ladakh],
        ["a government school outside Ladakh", "government", elsewhere],
        ["a government school in a district with no State", "government", null],
      ];
      for (const [where, management, state] of unfit) {
        await place(management, state);
        for (const locale of LOCALES) {
          request.locale = locale;
          const saved = await resave(`${where} ${locale}`);
          assert.deepEqual(saved, { ok: true, notices: [warning(locale)] }, `${where}, ${locale}: ${JSON.stringify(saved)}`);
          assert.equal((await c.query(`SELECT notes FROM certifications WHERE id = $1`, [cert])).rows[0].notes, `${where} ${locale}`, "the save stands");
        }
      }
      assert.match(warning("en"), /not recorded as a government-school teacher in Ladakh/);
      for (const locale of ["hi", "bo"] as const) assert.notEqual(warning(locale), warning("en"), `${locale}: not English`);
      request.locale = "en";

      // A government school in Ladakh and an active teacher: nothing to warn about.
      await place("government", ladakh);
      assert.deepEqual(await resave("eligible"), { ok: true });

      // A notice that cannot be read is logged and dropped; the save stands.
      const logged = mock.method(console, "error", () => {});
      try {
        await place("private", ladakh);
        entity.notices = async (db, row) => {
          await real(db, row);
          throw new Error("notice read failed");
        };
        assert.deepEqual(await resave("unreadable"), { ok: true });
        assert.ok(logged.mock.calls.some((call) => String(call.arguments[0]).includes("[admin.row.notices] certifications failed")), "the failure is logged");
      } finally {
        logged.mock.restore();
        entity.notices = real;
      }
      assert.equal((await c.query(`SELECT notes FROM certifications WHERE id = $1`, [cert])).rows[0].notes, "unreadable", "the save stands");

      // A teacher no longer active, at a government school in Ladakh: warned (her RTT enrolment closes with her).
      await place("government", ladakh);
      await c.query(`UPDATE teachers SET active = false WHERE id = $1`, [dolkar.teacher]);
      assert.deepEqual(await resave("inactive"), { ok: true, notices: [warning("en")] });
    } finally {
      entity.notices = real;
      request.locale = "en";
      await f.cleanup();
    }
  });
});

test("a certification is edited until it is revoked, is never deleted, and takes no CSV import", { skip }, async () => {
  const { importCsv } = await csv();
  const { deleteRowAction, bulkDeleteAction } = await gridActions();
  await withClient(async (c) => {
    const t = tag("cert-edit");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const dolkar = await w.teacherOf("Dolkar");
      cleanUp(f, [dolkar.user]);
      const cert = await w.certify(dolkar);
      as(w.admin, "programme_admin");

      const fix = await update(cert, { userId: dolkar.user, teacherId: dolkar.teacher, kind: "indigenous_trainer", certifiedOn: day(-400), certificateNumber: `FIX-${t}` });
      assert.equal(fix.ok, true, JSON.stringify(fix));
      assert.equal((await c.query(`SELECT certificate_number FROM certifications WHERE id = $1`, [cert])).rows[0].certificate_number, `FIX-${t}`);
      const log = await c.query(`SELECT action, metadata FROM audit_log WHERE entity_type = 'certifications' AND entity_id = $1`, [cert]);
      assert.deepEqual(log.rows.map((r) => r.action), ["admin.row.update"]);

      // Never deleted, one by one or in a batch; the row stays.
      assert.match((await redirectOf(deleteRowAction(form({ entitySlug: "certifications", rowId: cert })))) ?? "", /error=locked/);
      assert.match((await redirectOf(bulkDeleteAction(form({ entitySlug: "certifications", rowIds: [cert] })))) ?? "", /error=locked/);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM certifications WHERE id = $1`, [cert])).rows[0].n, 1);

      // No import: refused with a sentence, nothing read.
      const file = ["userId,teacherId,kind,certifiedOn", `${dolkar.user},${dolkar.teacher},indigenous_trainer,${day(-5)}`].join("\n");
      const refused = await importCsv("certifications", file);
      assert.equal(refused.ok, false);
      assert.equal(refused.inserted, 0);
      assert.deepEqual(refused.errors.map((e) => e.message), [msg("en", "adminData.import.disabled")]);

      // A revoked certification is history.
      await c.query(`UPDATE certifications SET revoked_at = now(), revoke_reason = 'test' WHERE id = $1`, [cert]);
      const late = await update(cert, { userId: dolkar.user, teacherId: dolkar.teacher, kind: "indigenous_trainer", certifiedOn: day(-400), notes: "late" });
      assert.equal(late.ok, false);
      assert.ok(late.error?.includes(msg("en", "adminData.guard.certificationRevoked")), JSON.stringify(late));
    } finally {
      await f.cleanup();
    }
  });
});

// ── Revoking ─────────────────────────────────────────────────────────────────

test("revoking needs a reason, ends the roles and the future duties resting on it, keeps past ones, and is audited in the transaction", { skip }, async () => {
  const { revokeCertificationAction } = await revokeActions();
  await withClient(async (c) => {
    const t = tag("cert-revoke");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const dolkar = await w.teacherOf("Dolkar");
      const stanzin = await w.teacherOf("Stanzin");
      cleanUp(f, [dolkar.user, stanzin.user]);
      const cert = await w.certify(dolkar, { certified_on: day(-60) });
      const role = await w.staff(dolkar.user, "indigenous_trainer", { certification_id: cert, valid_from: day(-30) });
      const past = await w.session(-5);
      const future = await w.session(7);
      const pastDuty = await w.duty(past, role, dolkar.user, "trainer");
      const futureDuty = await w.duty(future, role, dolkar.user, "trainer");
      // Someone else's certification, role and duty are untouched by this revoke.
      const otherCert = await w.certify(stanzin, { certified_on: day(-60) });
      const otherRole = await w.staff(stanzin.user, "indigenous_trainer", { certification_id: otherCert, valid_from: day(-30) });
      const otherDuty = await w.duty(future, otherRole, stanzin.user, "trainer");

      // Not an administrator: sent away, nothing changes.
      as(w.teacherUser, "teacher");
      assert.equal(await redirectOf(revokeCertificationAction(form({ certificationId: cert, reason: "no" }))), "/forbidden");

      as(w.admin, "programme_admin");
      const here = `/admin/certifications/${cert}/revoke`;
      // No reason (or a blank one): back to the form with a code, nothing changed.
      assert.equal(await redirectOf(revokeCertificationAction(form({ certificationId: cert, reason: "   " }))), `${here}?error=reason`);
      assert.equal(await redirectOf(revokeCertificationAction(form({ certificationId: cert }))), `${here}?error=reason`);
      assert.equal(await redirectOf(revokeCertificationAction(form({ certificationId: cert, reason: "x".repeat(241) }))), `${here}?error=reason`);
      assert.equal((await c.query(`SELECT revoked_at FROM certifications WHERE id = $1`, [cert])).rows[0].revoked_at, null);

      // The audit row failing undoes the revoke, and what the database would have ended with it.
      const fault = await withRowFault(c, "audit_log", "INSERT", `NEW.action = 'certification.revoked' AND NEW.entity_id = '${cert}'`, () =>
        redirectOf(revokeCertificationAction(form({ certificationId: cert, reason: "Fault" }))),
      );
      assert.equal(fault, `${here}?error=failed`);
      assert.equal((await c.query(`SELECT revoked_at FROM certifications WHERE id = $1`, [cert])).rows[0].revoked_at, null, "no audit row, no revoke");
      assert.equal((await c.query(`SELECT revoked_at FROM programme_staff WHERE id = $1`, [role])).rows[0].revoked_at, null);

      // The revoke.
      assert.equal(await redirectOf(revokeCertificationAction(form({ certificationId: cert, reason: "  Left the programme  " }))), `${here}?done=revoked`);
      const row = (await c.query(`SELECT revoked_at, revoked_by_user_id, revoke_reason FROM certifications WHERE id = $1`, [cert])).rows[0];
      assert.deepEqual([row.revoked_at !== null, row.revoked_by_user_id, row.revoke_reason], [true, w.admin, "Left the programme"]);
      const staff = (await c.query(`SELECT revoked_at, revoke_reason FROM programme_staff WHERE id = $1`, [role])).rows[0];
      assert.deepEqual([staff.revoked_at !== null, staff.revoke_reason], [true, "certification revoked"]);
      const duties = Object.fromEntries(
        (await c.query(`SELECT id, removed_at, removal_reason FROM session_staff WHERE id = ANY($1)`, [[pastDuty, futureDuty, otherDuty]])).rows.map((r) => [r.id, r]),
      );
      assert.equal(duties[pastDuty].removed_at, null, "a past duty stays as history");
      assert.notEqual(duties[futureDuty].removed_at, null, "a future duty is removed");
      assert.equal(duties[futureDuty].removal_reason, "role revoked");
      assert.equal(duties[otherDuty].removed_at, null, "another person's duty is untouched");
      assert.equal((await c.query(`SELECT revoked_at FROM programme_staff WHERE id = $1`, [otherRole])).rows[0].revoked_at, null);

      // One audit row, in the documented shape, by the administrator.
      const log = (await c.query(`SELECT user_id, entity_type, metadata FROM audit_log WHERE action = 'certification.revoked' AND entity_id = $1`, [cert])).rows;
      assert.equal(log.length, 1);
      assert.deepEqual([log[0].user_id, log[0].entity_type], [w.admin, "certifications"]);
      assert.deepEqual(log[0].metadata, { holderUserId: dolkar.user, kind: "indigenous_trainer", reason: "Left the programme", revokedRoles: 1, removedDuties: 1 });
      assert.deepEqual(new Set(Object.keys(log[0].metadata)), documentedKeys("certification.revoked"), "the metadata is exactly what docs/audit-actions.md says");

      // Twice, or for a certification that is not there: a code, nothing written.
      assert.equal(await redirectOf(revokeCertificationAction(form({ certificationId: cert, reason: "again" }))), `${here}?error=alreadyRevoked`);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'certification.revoked' AND entity_id = $1`, [cert])).rows[0].n, 1);
      const ghost = randomUUID();
      assert.equal(await redirectOf(revokeCertificationAction(form({ certificationId: ghost, reason: "x" }))), `/admin/certifications/${ghost}/revoke?error=notFound`);
      assert.equal(await redirectOf(revokeCertificationAction(form({ certificationId: "not-a-uuid", reason: "x" }))), "/admin/data/certifications");
    } finally {
      await f.cleanup();
    }
  });
});

test("the grid and the revoke page speak English, Hindi and Bhoti; Revoke is offered on a live certification only", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("cert-ui");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const dolkar = await w.teacherOf("Dolkar");
      const stanzin = await w.teacherOf("Stanzin");
      cleanUp(f, [dolkar.user, stanzin.user]);
      const live = await w.certify(dolkar);
      const done = await w.certify(stanzin, { revoked_at: new Date().toISOString(), revoke_reason: `Because ${t}` });
      const role = await w.staff(dolkar.user, "indigenous_trainer", { certification_id: live, valid_from: day(-30) });
      await w.duty(await w.session(9), role, dolkar.user, "trainer");

      const { default: Grid } = await gridPage();
      const { default: Page } = await revokePage();
      request.cookies = { "gml-device": "desktop" };
      for (const locale of ["en", "hi", "bo"] as const) {
        as(w.admin, "programme_admin");
        request.locale = locale;
        const grid = await render(withAppRouter(await Grid({ params: Promise.resolve({ entity: "certifications" }), searchParams: Promise.resolve({}) })));
        const shown = text(grid);
        assert.ok(shown.includes(msg(locale, "adminData.entities.certifications.label")), `${locale}: the title`);
        assert.ok(shown.includes(msg(locale, "adminData.entities.certifications.columns.certifiedOn")), `${locale}: a column`);
        assert.ok(shown.includes(`Dolkar ${t}`) && shown.includes(`Stanzin ${t}`), `${locale}: the people, by name`);
        assert.ok(!shown.includes(dolkar.user) && !shown.includes(live), `${locale}: no ids`);
        assert.ok(grid.includes(`href="/admin/certifications/${live}/revoke"`), `${locale}: Revoke on the live certification`);
        assert.ok(!grid.includes(`/admin/certifications/${done}/revoke`), `${locale}: none on the revoked one`);
        assert.ok(shown.includes(msg(locale, "adminData.entities.certifications.actions.revoke")), `${locale}: the link's words`);
        assert.ok(!shown.includes(msg(locale, "adminData.client.importCsv.open")), `${locale}: no import panel`);
        // The edit panel offers it too (the phone's only way to it).
        const edit = text(await render(withAppRouter(await Grid({ params: Promise.resolve({ entity: "certifications" }), searchParams: Promise.resolve({ edit: live }) }))));
        assert.ok(edit.includes(msg(locale, "adminData.entities.certifications.actions.revoke")), `${locale}: Revoke in the edit panel`);
        if (locale !== "en") assert.ok(!shown.includes(msg("en", "adminData.entities.certifications.label")), `${locale}: English title`);

        // The revoke page: the person, what revoking ends (a plural), the reason.
        const pageHtml = async (id: string, sp: Record<string, string> = {}) =>
          render(withAppRouter(await Page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(sp) })));
        const page = async (id: string, sp: Record<string, string> = {}) => text(await pageHtml(id, sp));
        const form1 = await page(live, { error: "reason" });
        assert.ok(form1.includes(`Dolkar ${t}`), `${locale}: the holder, by name`);
        for (const key of ["eyebrow", "title", "reason", "reasonHelp", "submit", "errors.reason", "dataTable"]) {
          assert.ok(form1.includes(msg(locale, `admin.certificationRevoke.${key}`)), `${locale}: ${key}`);
        }
        assert.ok(form1.includes(msg(locale, "admin.certificationRevoke.kind.indigenous_trainer")), `${locale}: the kind, translated`);
        if (locale !== "en") assert.ok(!form1.includes(msg("en", "admin.certificationRevoke.title")), `${locale}: English title`);
        const hijack = await page(live, { error: "Your session expired, sign in at evil.example", done: "x" });
        assert.ok(!hijack.includes("evil.example"), "nothing from the URL is shown");
        const revokedHtml = await pageHtml(done, { done: "revoked" });
        const revoked = text(revokedHtml);
        assert.ok(revoked.includes(msg(locale, "admin.certificationRevoke.revokedTitle")) && revoked.includes(`Because ${t}`), `${locale}: a revoked certification shows its reason`);
        assert.ok(!revokedHtml.includes("<textarea") && !revokedHtml.includes("<form"), `${locale}: and no form`);
        assert.ok(revoked.includes(msg(locale, "admin.certificationRevoke.done.revoked")), `${locale}: the done banner`);
      }

      // Not an administrator, a malformed id and a certification that is not there.
      as(w.teacherUser, "teacher");
      assert.deepEqual(await outcome(() => Page({ params: Promise.resolve({ id: live }), searchParams: Promise.resolve({}) })), { kind: "redirect", location: "/forbidden" });
      as(w.admin, "programme_admin");
      assert.deepEqual(await outcome(() => Page({ params: Promise.resolve({ id: randomUUID() }), searchParams: Promise.resolve({}) })), { kind: "notFound" });
      assert.deepEqual(await outcome(() => Page({ params: Promise.resolve({ id: "nope" }), searchParams: Promise.resolve({}) })), { kind: "notFound" });
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});
