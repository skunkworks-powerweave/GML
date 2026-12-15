// MEL M2: the digital ASCEND consent form.
//
// Runs the real lib, actions and pages on the app's own pool. Rows are
// committed, so each test removes what it made; the evidence table refuses
// DELETE by design, so cleanup runs in session_replication_role = replica on
// the test's own connection (triggers off for that connection only).
// audit_log is append-only and stays, tagged by entity.
//
// What this pins:
//   - only the participant's own login submits: no participant id is accepted,
//     administrators and mentors are refused, a profile and an open enrolment
//     are needed,
//   - all ten commitments, Part C and the declaration are individually required,
//   - the evidence is immutable; only the erasure of its consent redacts it,
//   - one current consent: a second submission is refused (also in a race),
//     allowed again after a rejection; a paper form on file also blocks it,
//   - retention never touches a digital consent,
//   - reading is for her and for administrators, audited first, nothing personal
//     in the audit rows,
//   - the pages: the form is bilingual with nothing pre-ticked, the queue links
//     a digital consent to its read page and never to /api/documents/null.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { stubSupabaseServer, render, withAppRouter, openingTags, attr, elements } from "./_ui.js";
import { closeAppDb, signIn, outcome, form } from "./_server-actions.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { appDb } from "./_review-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const ASCEND = "00000000-0000-0000-0000-000000000102";
const consentLib = () => import("../../apps/web/src/lib/mel/consent.ts");
const documents = () => import("../../apps/web/src/lib/documents.ts");
const instruments = () => import("../../apps/web/src/lib/mel/instruments.ts");
const COMMITMENTS = Array.from({ length: 10 }, (_, i) => String(i + 1));
const todayIst = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

type Person = { f: Fixture; t: string; user: string; participant: string; enrolment: string; cohort: string };

/** A member login with a profile and an open ASCEND enrolment; cleanup tolerates the evidence trigger. */
async function world(c: import("pg").Client, label: string) {
  const t = tag(label);
  const f = fixture(c, t);
  f.defer("RESET session_replication_role", []);
  const cohort = await f.row("cohorts", { programme_id: ASCEND, code: `c${t.slice(-8)}`, label: `Consent ${t}` });
  const person = async (name: string, enrol = true, extra: Record<string, unknown> = {}): Promise<Person> => {
    const user = await f.user("member", name);
    await c.query(`UPDATE users SET email = $2 WHERE id = $1`, [user, `${name}.${t}@example.test`]);
    const participant = await f.row("ascend_participants", {
      full_name: `${name} Person ${t}`,
      institution_kind: "na",
      user_id: user,
      designation: "Principal",
      phone: "+919876543210",
      ...extra,
    });
    // Registered after the profile, so they run before its delete (children first; the evidence has no cascade).
    f.defer(`DELETE FROM ascend_consent_submissions WHERE participant_id = $1`, [participant]);
    f.defer(`UPDATE consent_documents SET supersedes_id = NULL WHERE participant_id = $1`, [participant]);
    f.defer(`DELETE FROM consent_documents WHERE participant_id = $1`, [participant]);
    const enrolment = enrol ? await f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohort, ascend_participant_id: participant }) : "";
    return { f, t, user, participant, enrolment, cohort };
  };
  // Registered last, so it runs first: the evidence and consent rows go with triggers off.
  const finish = async () => {
    f.defer("SET session_replication_role = replica", []);
    await f.cleanup();
  };
  const valid = (over: Record<string, unknown> = {}) => ({
    partA: {
      fullName: `Dolma Namgyal ${t}`,
      designation: "Principal",
      zone: "Leh",
      institution: "GHS Leh",
      qualification: "M.Ed",
      totalExperienceYears: "20",
      timeInCurrent: { years: "3", months: "4" },
      previousTraining: { attended: true, details: `Workshop ${t}` },
      mobile: "+91 98765 43210",
      email: `dolma.${t}@example.test`,
    },
    commitments: Object.fromEntries(COMMITMENTS.map((n) => [n, true])),
    partC: true,
    declaration: true,
    signerName: `Dolma Namgyal ${t}`,
    place: "Leh",
    ...over,
  });
  return { t, f, c, cohort, person, valid, finish };
}

const digitalCount = async (c: import("pg").Client, participant: string) =>
  Number((await c.query(`SELECT count(*) FROM consent_documents WHERE participant_id = $1 AND source = 'digital'`, [participant])).rows[0].count);

test("a participant's own submission is a received digital consent with immutable evidence", { skip }, async () => {
  const { submitDigitalConsent } = await consentLib();
  const { instrumentHash } = await instruments();
  await withClient(async (c) => {
    const w = await world(c, "mel-c1");
    try {
      const p = await w.person("dolma");
      const res = await submitDigitalConsent(appDb(), { id: p.user, role: "member" }, w.valid());
      assert.equal(res.ok, true, JSON.stringify(res));
      const consentId = (res as { consentId: string }).consentId;

      const consent = (await c.query(`SELECT * FROM consent_documents WHERE id = $1`, [consentId])).rows[0];
      assert.equal(consent.source, "digital");
      assert.equal(consent.file_id, null, "no file: the record is the form");
      assert.equal(consent.status, "received");
      assert.equal(consent.programme_id, ASCEND);
      assert.equal(consent.participant_id, p.participant);
      assert.equal(consent.uploaded_by_user_id, p.user);

      const sub = (await c.query(`SELECT s.*, s.signed_on::text AS signed_on_text, i.version, i.content_sha256, i.kind FROM ascend_consent_submissions s JOIN mel_instruments i ON i.id = s.instrument_id WHERE s.consent_document_id = $1`, [consentId])).rows[0];
      assert.equal(sub.kind, "consent");
      assert.equal(sub.version, "ascend-consent-v2");
      assert.equal(sub.content_sha256, instrumentHash("consent"), "the hash of the exact text she was shown");
      assert.equal(sub.method, "typed_acknowledgement");
      assert.equal(sub.signed_on_text, todayIst());
      assert.equal(sub.signer_name, `Dolma Namgyal ${w.t}`);
      assert.equal(sub.place, "Leh");
      assert.equal(sub.part_a.fullName, `Dolma Namgyal ${w.t}`);
      assert.equal(sub.part_a.mobile, "+919876543210", "separators stripped");
      assert.deepEqual(sub.part_a.timeInCurrent, { years: 3, months: 4 });
      assert.deepEqual(sub.acknowledgements.commitments, Object.fromEntries(COMMITMENTS.map((n) => [n, true])));
      assert.equal(sub.acknowledgements.partC, true);
      assert.equal(sub.acknowledgements.declaration, true);
      assert.equal(sub.redacted_at, null);

      // The audit row: ids, the version and the hash. No name, e-mail, place or answer.
      const audit = (await c.query(`SELECT action, user_id, metadata FROM audit_log WHERE entity_id = $1`, [consentId])).rows;
      assert.deepEqual(audit.map((r) => r.action), ["consent.submitted"]);
      assert.equal(audit[0].user_id, p.user);
      const text = JSON.stringify(audit[0].metadata);
      for (const secret of [`Dolma Namgyal ${w.t}`, `dolma.${w.t}@example.test`, "Leh", "Workshop", "9876543210", "Principal"]) {
        assert.ok(!text.includes(secret), `audit must not contain ${secret}`);
      }
      assert.equal(audit[0].metadata.instrument, "ascend-consent-v2");

      // The evidence cannot be changed or deleted by anyone, including this connection.
      const refused = async (sql: string, params: unknown[] = []) => assert.rejects(c.query(sql, params), (e: { code?: string; constraint?: string }) => e.code === "23514" && /final|rules|_check$/.test(e.constraint ?? ""));
      await refused(`UPDATE ascend_consent_submissions SET signer_name = 'Someone Else' WHERE consent_document_id = $1`, [consentId]);
      await refused(`UPDATE ascend_consent_submissions SET place = 'x' WHERE consent_document_id = $1`, [consentId]);
      await refused(`DELETE FROM ascend_consent_submissions WHERE consent_document_id = $1`, [consentId]);
      // Redaction is only for an erased consent.
      await refused(`UPDATE ascend_consent_submissions SET part_a = NULL, acknowledgements = NULL, signer_name = NULL, place = NULL, redacted_at = now() WHERE consent_document_id = $1`, [consentId]);
      // The consent keeps its source and its (absent) file.
      await refused(`UPDATE consent_documents SET source = 'upload' WHERE id = $1`, [consentId]);
      // A digital consent without evidence, and evidence under an upload consent, are refused by the schema.
      const anyFile = await w.f.row("files", { bucket: "documents", object_key: `consent/${w.t}/x.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      await assert.rejects(c.query(`UPDATE consent_documents SET file_id = $2 WHERE id = $1`, [consentId, anyFile]), (e: { code?: string }) => e.code === "23514");
      const { rows: [{ id: instrumentId }] } = await c.query(`SELECT id FROM mel_instruments WHERE kind = 'consent' AND version = 'ascend-consent-v2'`);
      await refused(`UPDATE mel_instruments SET content_sha256 = repeat('a', 64) WHERE id = $1`, [instrumentId]);
      await refused(`DELETE FROM mel_instruments WHERE id = $1`, [instrumentId]);
    } finally {
      await w.finish();
    }
  });
});

test("every commitment, Part C and the declaration are individually required; only her own login submits", { skip }, async () => {
  const { submitDigitalConsent } = await consentLib();
  await withClient(async (c) => {
    const w = await world(c, "mel-c2");
    try {
      const p = await w.person("tsering");
      const me = { id: p.user, role: "member" };
      const refuse = async (raw: unknown, key: string, code: string) => {
        const res = await submitDigitalConsent(appDb(), me, raw);
        assert.equal(res.ok, false);
        assert.equal((res as { error: string }).error, "invalid");
        assert.equal((res as { errors: Record<string, string> }).errors[key], code, `${key}: ${JSON.stringify(res)}`);
        assert.equal(await digitalCount(c, p.participant), 0, "nothing was written");
      };
      for (const n of COMMITMENTS) {
        await refuse(w.valid({ commitments: { ...Object.fromEntries(COMMITMENTS.map((k) => [k, true])), [n]: false } }), `commitments.${n}`, "must_agree");
      }
      await refuse(w.valid({ commitments: {} }), "commitments.1", "must_agree");
      await refuse(w.valid({ partC: false }), "partC", "must_agree");
      await refuse(w.valid({ partC: "on" }), "partC", "must_agree");
      await refuse(w.valid({ declaration: false }), "declaration", "must_agree");
      await refuse(w.valid({ signerName: "   " }), "signerName", "required");
      await refuse(w.valid({ place: "" }), "place", "required");
      await refuse(w.valid({ signerName: "x".repeat(161) }), "signerName", "too_long");
      await refuse(w.valid({ signerName: "a\u0000b" }), "signerName", "required");
      const a = (over: Record<string, unknown>) => ({ ...w.valid().partA, ...over });
      await refuse(w.valid({ partA: a({ email: "not-an-email" }) }), "partA.email", "invalid");
      await refuse(w.valid({ partA: a({ mobile: "call me" }) }), "partA.mobile", "invalid");
      await refuse(w.valid({ partA: a({ mobile: "" }) }), "partA.mobile", "required");
      await refuse(w.valid({ partA: a({ totalExperienceYears: "61" }) }), "partA.totalExperienceYears", "invalid");
      await refuse(w.valid({ partA: a({ totalExperienceYears: "" }) }), "partA.totalExperienceYears", "required");
      await refuse(w.valid({ partA: a({ timeInCurrent: { years: "1", months: "12" } }) }), "partA.timeInCurrent", "invalid");
      await refuse(w.valid({ partA: a({ previousTraining: { attended: true, details: " " } }) }), "partA.previousTrainingDetails", "required");
      await refuse(w.valid({ partA: a({ previousTraining: {} }) }), "partA.previousTraining", "required");
      await refuse(w.valid({ partA: a({ fullName: "" }) }), "partA.fullName", "required");
      await refuse(null, "partA.fullName", "required");

      // "No" to previous training needs no details.
      const none = await submitDigitalConsent(appDb(), me, w.valid({ partA: a({ previousTraining: { attended: false, details: "ignored" } }) }));
      assert.equal(none.ok, true);
      const { rows: [row] } = await c.query(`SELECT part_a FROM ascend_consent_submissions WHERE participant_id = $1`, [p.participant]);
      assert.deepEqual(row.part_a.previousTraining, { attended: false, details: "" });
    } finally {
      await w.finish();
    }
  });
});

test("administrators, mentors and logins without a profile or an open enrolment cannot submit; no participant id is taken", { skip }, async () => {
  const { submitDigitalConsent } = await consentLib();
  await withClient(async (c) => {
    const w = await world(c, "mel-c3");
    try {
      const target = await w.person("target");
      // Administrators and others: refused whatever they send, and nothing is written for her.
      for (const role of ["programme_admin", "super_admin", "mentor", "observer"]) {
        const login = await w.f.user(role, `x-${role}`);
        const raw = { ...w.valid(), participantId: target.participant, participant_id: target.participant };
        assert.deepEqual(await submitDigitalConsent(appDb(), { id: login, role }, raw), { ok: false, error: "forbidden" }, role);
      }
      assert.equal(await digitalCount(c, target.participant), 0);

      // A teacher login with no ASCEND profile.
      const teacher = await w.f.user("teacher", "tt");
      assert.equal(((await submitDigitalConsent(appDb(), { id: teacher, role: "teacher" }, w.valid())) as { error?: string }).error, "not_found");
      // A role claimed by the caller is checked against the login row, not trusted.
      const adminLogin = await w.f.user("programme_admin", "claims-member");
      await w.f.row("ascend_participants", { full_name: `Admin Person ${w.t}`, institution_kind: "na", user_id: adminLogin });
      assert.equal(((await submitDigitalConsent(appDb(), { id: adminLogin, role: "member" }, w.valid())) as { error?: string }).error, "forbidden");

      // No open enrolment (withdrawn); a deactivated profile; a deactivated login.
      const gone = await w.person("gone");
      await c.query(`UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date WHERE id = $1`, [gone.enrolment]);
      assert.equal(((await submitDigitalConsent(appDb(), { id: gone.user, role: "member" }, w.valid())) as { error?: string }).error, "not_enrolled");
      const dormant = await w.person("dormant", true, { active: false });
      assert.equal(((await submitDigitalConsent(appDb(), { id: dormant.user, role: "member" }, w.valid())) as { error?: string }).error, "not_found");
      const off = await w.person("off");
      await c.query(`UPDATE users SET active = false WHERE id = $1`, [off.user]);
      assert.equal(((await submitDigitalConsent(appDb(), { id: off.user, role: "member" }, w.valid())) as { error?: string }).error, "forbidden");
      for (const p of [gone, dormant, off]) assert.equal(await digitalCount(c, p.participant), 0);

      // Never enrolled in ASCEND at all.
      const never = await w.person("never", false);
      assert.equal(((await submitDigitalConsent(appDb(), { id: never.user, role: "member" }, w.valid())) as { error?: string }).error, "not_enrolled");
    } finally {
      await w.finish();
    }
  });
});

test("one current consent: refused while one counts, also in a race; allowed again after a rejection", { skip }, async () => {
  const { submitDigitalConsent } = await consentLib();
  const { changeConsent } = await documents();
  await withClient(async (c) => {
    const w = await world(c, "mel-c4");
    try {
      const p = await w.person("lhamo");
      const me = { id: p.user, role: "member" };
      const pa = { id: await w.f.user("programme_admin", "pa"), role: "programme_admin" as const };

      // Two submissions at once: exactly one wins.
      const results = await Promise.all([submitDigitalConsent(appDb(), me, w.valid()), submitDigitalConsent(appDb(), me, w.valid())]);
      assert.deepEqual(results.map((r) => r.ok).sort(), [false, true]);
      assert.equal((results.find((r) => !r.ok) as { error: string }).error, "conflict");
      assert.equal(await digitalCount(c, p.participant), 1);
      const first = (results.find((r) => r.ok) as { consentId: string }).consentId;

      // Verified: still refused (she cannot undo a verification).
      assert.deepEqual(await changeConsent(pa, first, "verified", null), { ok: true });
      assert.equal(((await submitDigitalConsent(appDb(), me, w.valid())) as { error?: string }).error, "conflict");

      // Withdrawn by an admin: she may submit again; the old row stays as the record.
      assert.deepEqual(await changeConsent(pa, first, "withdrawn", null), { ok: true });
      const second = await submitDigitalConsent(appDb(), me, w.valid());
      assert.equal(second.ok, true);
      const secondId = (second as { consentId: string }).consentId;

      // Rejected with a note: submit again.
      assert.deepEqual(await changeConsent(pa, secondId, "rejected", "Name missing"), { ok: true });
      const third = await submitDigitalConsent(appDb(), me, w.valid());
      assert.equal(third.ok, true);
      const rows = (await c.query(`SELECT id, status FROM consent_documents WHERE participant_id = $1 ORDER BY created_at`, [p.participant])).rows;
      assert.deepEqual(rows.map((r) => r.status), ["withdrawn", "rejected", "received"]);
      assert.equal(Number((await c.query(`SELECT count(*) FROM ascend_consent_submissions WHERE participant_id = $1`, [p.participant])).rows[0].count), 3, "every submission keeps its evidence");

      // A paper form on file also blocks it.
      const other = await w.person("paper");
      const file = await w.f.row("files", { bucket: "documents", object_key: `consent/${w.t}/paper.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      await w.f.row("consent_documents", { participant_id: other.participant, programme_id: ASCEND, file_id: file, status: "received" });
      assert.equal(((await submitDigitalConsent(appDb(), { id: other.user, role: "member" }, w.valid())) as { error?: string }).error, "conflict");
    } finally {
      await w.finish();
    }
  });
});

test("erasing a digital consent redacts its evidence in the same statement and keeps the row", { skip }, async () => {
  const { submitDigitalConsent, readDigitalConsent } = await consentLib();
  const { changeConsent } = await documents();
  await withClient(async (c) => {
    const w = await world(c, "mel-c5");
    try {
      const p = await w.person("erase");
      const pa = { id: await w.f.user("programme_admin", "pa"), role: "programme_admin" as const };
      const sa = { id: await w.f.user("super_admin", "sa"), role: "super_admin" as const };
      const res = await submitDigitalConsent(appDb(), { id: p.user, role: "member" }, w.valid());
      const id = (res as { consentId: string }).consentId;

      assert.deepEqual(await changeConsent(pa, id, "erased", null), { ok: false, error: "forbidden" }, "only a super admin erases");
      assert.equal((await readDigitalConsent(appDb(), pa, id)).status, "ok");
      assert.deepEqual(await changeConsent(sa, id, "erased", null), { ok: true });

      const consent = (await c.query(`SELECT status, erased_at, source, file_id FROM consent_documents WHERE id = $1`, [id])).rows[0];
      assert.equal(consent.status, "erased");
      assert.ok(consent.erased_at);
      assert.equal(consent.source, "digital");
      const sub = (await c.query(`SELECT * FROM ascend_consent_submissions WHERE consent_document_id = $1`, [id])).rows[0];
      assert.ok(sub, "the evidence row stays");
      assert.equal(sub.part_a, null);
      assert.equal(sub.acknowledgements, null);
      assert.equal(sub.signer_name, null);
      assert.equal(sub.place, null);
      assert.ok(sub.redacted_at);
      assert.equal(sub.method, "typed_acknowledgement", "the non-personal facts stay");
      assert.ok(sub.instrument_id && sub.signed_on && sub.submitted_at);
      // The data is not recoverable: it cannot be written back either.
      await assert.rejects(c.query(`UPDATE ascend_consent_submissions SET signer_name = 'back' WHERE consent_document_id = $1`, [id]), (e: { code?: string }) => e.code === "23514");
      // And nothing is served: not to an admin, not to her.
      assert.equal((await readDigitalConsent(appDb(), pa, id)).status, "gone");
      assert.equal((await readDigitalConsent(appDb(), { id: p.user, role: "member" }, id)).status, "gone");
      // She may submit again after an erasure.
      assert.equal((await submitDigitalConsent(appDb(), { id: p.user, role: "member" }, w.valid())).ok, true);
    } finally {
      await w.finish();
    }
  });
});

test("reading a digital consent: hers or an administrator's, audited first, nothing personal in the audit", { skip }, async () => {
  const { submitDigitalConsent, readDigitalConsent } = await consentLib();
  await withClient(async (c) => {
    const w = await world(c, "mel-c6");
    try {
      const p = await w.person("reader");
      const stranger = await w.person("stranger");
      const pa = { id: await w.f.user("programme_admin", "pa"), role: "programme_admin" as const };
      const mentor = { id: await w.f.user("mentor", "mm"), role: "mentor" as const };
      const consentId = ((await submitDigitalConsent(appDb(), { id: p.user, role: "member" }, w.valid())) as { consentId: string }).consentId;

      for (const who of [pa, { id: p.user, role: "member" }]) {
        const read = await readDigitalConsent(appDb(), who, consentId);
        assert.equal(read.status, "ok");
        const rec = (read as { record: { participant: { name: string }; submission: { signerName: string; partA: Record<string, unknown> }; instrument: { version: string } } }).record;
        assert.equal(rec.participant.name, `reader Person ${w.t}`);
        assert.equal(rec.submission.signerName, `Dolma Namgyal ${w.t}`);
        assert.equal(rec.instrument.version, "ascend-consent-v2");
      }
      assert.equal((await readDigitalConsent(appDb(), { id: stranger.user, role: "member" }, consentId)).status, "not_found", "another participant");
      assert.equal((await readDigitalConsent(appDb(), mentor, consentId)).status, "not_found", "a mentor");
      assert.equal((await readDigitalConsent(appDb(), pa, "not-an-id")).status, "not_found");
      assert.equal((await readDigitalConsent(appDb(), pa, "00000000-0000-4000-8000-000000000999")).status, "not_found");

      const views = (await c.query(`SELECT user_id, metadata FROM audit_log WHERE entity_id = $1 AND action = 'document.viewed' ORDER BY created_at`, [consentId])).rows;
      assert.deepEqual(views.map((v) => v.user_id), [pa.id, p.user], "each successful read, and only those, is recorded");
      for (const v of views) {
        assert.deepEqual(v.metadata, { participantId: p.participant, source: "digital" });
      }

      // An upload consent is not readable here.
      const file = await w.f.row("files", { bucket: "documents", object_key: `consent/${w.t}/u.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      const upload = await w.f.row("consent_documents", { participant_id: stranger.participant, programme_id: ASCEND, file_id: file });
      assert.equal((await readDigitalConsent(appDb(), pa, upload)).status, "not_found");
    } finally {
      await w.finish();
    }
  });
});

test("retention never lists or deletes a digital consent", { skip }, async () => {
  const { submitDigitalConsent } = await consentLib();
  const retention = await import("../../apps/web/src/lib/consent-retention.ts");
  await withClient(async (c) => {
    const w = await world(c, "mel-c7");
    const before = process.env.CONSENT_ORIGINAL_DELETION;
    try {
      const p = await w.person("old");
      const id = ((await submitDigitalConsent(appDb(), { id: p.user, role: "member" }, w.valid())) as { consentId: string }).consentId;
      // Her enrolment ended a year ago: an upload consent would be due now.
      await c.query(`UPDATE programme_enrolments SET status = 'completed', ended_on = current_date - 400 WHERE id = $1`, [p.enrolment]);
      const today = todayIst();
      const listed = await retention.consentRetention(appDb(), today);
      assert.ok(!listed.some((r) => r.consentId === id), "a digital consent is not in the retention report");
      assert.deepEqual(await retention.consentRetention(appDb(), today, { consentIds: [id] }), []);
      const sa = { id: await w.f.user("super_admin", "sa"), role: "super_admin" as const };
      process.env.CONSENT_ORIGINAL_DELETION = "enabled";
      const run = await retention.deleteDueOriginals(appDb(), sa, [id], today);
      assert.ok(run.ok ? !run.deleted.includes(id) : true, JSON.stringify(run));
      const row = (await c.query(`SELECT status, original_deleted_at FROM consent_documents WHERE id = $1`, [id])).rows[0];
      assert.equal(row.status, "received");
      assert.equal(row.original_deleted_at, null);
      assert.equal((await c.query(`SELECT 1 FROM ascend_consent_submissions WHERE consent_document_id = $1 AND part_a IS NOT NULL`, [id])).rowCount, 1, "evidence intact");
    } finally {
      if (before === undefined) delete process.env.CONSENT_ORIGINAL_DELETION;
      else process.env.CONSENT_ORIGINAL_DELETION = before;
      await w.finish();
    }
  });
});

test("pages: a bilingual form with nothing pre-ticked; the queue and her page never link /api/documents/null", { skip }, async () => {
  const consentPage = await import("../../apps/web/src/app/(authenticated)/programmes/consent/page.tsx");
  const programmesPage = await import("../../apps/web/src/app/(authenticated)/programmes/page.tsx");
  const queuePage = await import("../../apps/web/src/app/(authenticated)/admin/programmes/consent/page.tsx");
  const viewPage = await import("../../apps/web/src/app/(authenticated)/admin/programmes/consent/[id]/page.tsx");
  const { submitConsentAction } = await import("../../apps/web/src/app/(authenticated)/programmes/consent/actions.ts");
  await withClient(async (c) => {
    const w = await world(c, "mel-c8");
    try {
      const p = await w.person("pages");
      const me = { id: p.user, role: "member", email: `pages.${w.t}@example.test` };
      const html = async (run: () => Promise<unknown>) => String(((await outcome(async () => render(withAppRouter(await run())))) as { value: unknown }).value);

      // Before: her programme page offers the online form; no /api/documents/null.
      signIn(me);
      let page = await html(() => programmesPage.default());
      assert.ok(page.includes('href="/programmes/consent"'), "the online form is offered");
      assert.ok(!page.includes("/api/documents/null"));

      // The form: English and Hindi, ten commitments + Part C + declaration, none ticked, typed-acknowledgement notice, prefilled from her profile.
      page = await html(() => consentPage.default());
      const boxes = openingTags(page, "input").filter((tg) => attr(tg, "type") === "checkbox");
      assert.equal(boxes.length, 12);
      assert.equal(boxes.filter((tg) => /\bchecked\b/.test(tg)).length, 0, "nothing is pre-ticked");
      assert.deepEqual(boxes.map((tg) => attr(tg, "name")), [...COMMITMENTS.map((n) => `commitment.${n}`), "partC", "declaration"]);
      assert.ok(page.includes("Participant Consent and Commitment Form") && page.includes("प्रतिभागी सहमति एवं प्रतिबद्धता प्रपत्र"));
      assert.ok(page.includes("not legally equivalent"), "the typed acknowledgement is labelled");
      assert.ok(page.includes(`pages Person ${w.t}`) && page.includes("+919876543210") && page.includes(`pages.${w.t}@example.test`), "prefilled from her profile");
      assert.ok(!page.includes("/api/documents"));

      // The action: a refusal brings the codes and her typed values back; an administrator is turned away.
      const fields = (extra: Record<string, string> = {}) => ({
        "partA.fullName": `Dolma Namgyal ${w.t}`,
        "partA.designation": "Principal",
        "partA.zone": "Leh",
        "partA.institution": "GHS Leh",
        "partA.qualification": "M.Ed",
        "partA.totalExperienceYears": "20",
        "partA.timeInCurrent.years": "3",
        "partA.timeInCurrent.months": "4",
        "partA.previousTraining": "no",
        "partA.mobile": "9876543210",
        "partA.email": `d.${w.t}@example.test`,
        ...Object.fromEntries(COMMITMENTS.map((n) => [`commitment.${n}`, "on"])),
        partC: "on",
        declaration: "on",
        signerName: `Dolma Namgyal ${w.t}`,
        place: "Leh",
        ...extra,
      });
      const { "commitment.4": _skipped, ...partial } = fields();
      const refused = await outcome(() => submitConsentAction(undefined, form(partial)));
      assert.equal(refused.kind, "returned");
      const state = (refused as { value: { error?: string; errors?: Record<string, string>; values?: Record<string, string> } }).value;
      assert.equal(state.error, "invalid");
      assert.deepEqual(state.errors, { "commitments.4": "must_agree" });
      assert.equal(state.values?.["partA.fullName"], `Dolma Namgyal ${w.t}`);
      assert.equal(await digitalCount(c, p.participant), 0);
      signIn({ id: await w.f.user("programme_admin", "pa"), role: "programme_admin" });
      assert.deepEqual(await outcome(() => submitConsentAction(undefined, form(fields()))), { kind: "redirect", location: "/forbidden" });
      assert.equal(await digitalCount(c, p.participant), 0);

      signIn(me);
      assert.deepEqual(await outcome(() => submitConsentAction(undefined, form(fields()))), { kind: "redirect", location: "/programmes/consent" });
      const { rows: [consent] } = await c.query(`SELECT id, status FROM consent_documents WHERE participant_id = $1`, [p.participant]);
      assert.equal(consent.status, "received");

      // After: her record is read-only on her page; her programme page links the record, not a file.
      page = await html(() => consentPage.default());
      assert.ok(page.includes("data-consent-record") && !page.includes("data-consent-form"));
      assert.ok(page.includes(`Dolma Namgyal ${w.t}`));
      page = await html(() => programmesPage.default());
      assert.ok(page.includes("data-digital-record") && !page.includes("/api/documents/null"));

      // The administrators' queue links the read page; the read page shows the record; programme admins and super admins only.
      const pa = { id: await w.f.user("programme_admin", "pa2"), role: "programme_admin" };
      signIn(pa);
      page = await html(() => queuePage.default({ searchParams: Promise.resolve({}) }));
      const row = elements(page, "li").find((li) => attr(li.open, "data-consent-id") === consent.id);
      assert.ok(row, "the digital consent is in the queue");
      assert.ok(row.inner.includes(`href="/admin/programmes/consent/${consent.id}"`), "read through its own page");
      assert.ok(!page.includes("/api/documents/null"));
      page = await html(() => viewPage.default({ params: Promise.resolve({ id: consent.id }) }));
      assert.ok(page.includes("data-consent-record") && page.includes(`pages Person ${w.t}`));
      assert.ok(!page.includes("/api/documents"));
      signIn(me);
      assert.deepEqual(await outcome(async () => viewPage.default({ params: Promise.resolve({ id: consent.id }) })), { kind: "redirect", location: "/forbidden" }, "a participant is not an administrator");
      signIn(pa);
      assert.deepEqual(await outcome(async () => viewPage.default({ params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000999" }) })), { kind: "notFound" });
    } finally {
      signIn(null);
      await w.finish();
    }
  });
});
