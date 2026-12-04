// /api/documents: an ASCEND participant's consent form, handed in and read
// back (spec 172, AS-02/AS-03; ADR-16) -- the real route handlers against
// Postgres and an in-process Storage (./_storage.ts).
//
// Who: the participant's own login and programme admins; anyone else gets the
// answer a missing document gets (404). What: the bytes decide the type, a
// renamed HTML file or a body cut short is refused, the size is capped. The
// record: the file, the consent and its audit row commit together, a new form
// supersedes the old one, a view is audited first and refused if it cannot be.
// Her own hand-in is for a programme she is enrolled in and only while there is
// no valid form (SEC-4), and only while her profile is active (spec 172 L-2);
// an admin may replace one and file for any programme. An attempt's evidence
// is read by her, the admins and the trainers who may review it (AP-E).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { stubSupabaseServer, request } from "./_ui.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { startFakeStorage, type FakeStorage } from "./_storage.js";
import { withRowFault } from "./_fake_gotrue.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { createClient } = webRequire("@supabase/supabase-js") as typeof import("@supabase/supabase-js");
const ASCEND = "00000000-0000-0000-0000-000000000102";
const RTT = "00000000-0000-0000-0000-000000000101";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32), Buffer.from("IEND\xaeB`\x82", "latin1")]);

const uploadRoute = () => import("../../apps/web/src/app/api/documents/route.ts");
const readRoute = () => import("../../apps/web/src/app/api/documents/[id]/route.ts");

async function upload(fields: Record<string, string>, file: Buffer | null, headers: Record<string, string> = {}, name = "consent.pdf") {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  if (file) fd.set("file", new Blob([file], { type: "application/pdf" }), name);
  const { POST } = await uploadRoute();
  return POST(new Request("http://app.test/api/documents", { method: "POST", body: fd, headers: { host: "app.test", ...headers } }));
}
async function read(id: string) {
  const { GET } = await readRoute();
  return GET(new Request(`http://app.test/api/documents/${id}`), { params: Promise.resolve({ id }) });
}

/** She is enrolled in an ASCEND cohort: her own hand-in is only for a programme she is in. */
async function enrol(f: Fixture, t: string, participant: string) {
  const cohort = await f.row("cohorts", { programme_id: ASCEND, code: `c${t.slice(-6)}`, label: `Consent ${t}` });
  return f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohort, ascend_participant_id: participant });
}

type Ctx = { f: Fixture; storage: FakeStorage; t: string; participant: string; dolma: string; admin: string; other: string };

async function withWorld(body: (x: Ctx) => Promise<void>) {
  await withClient(async (c) => {
    const t = tag("docs");
    const f = fixture(c, t);
    const storage = await startFakeStorage();
    try {
      request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
      const dolma = await f.user("member", "dolma");
      const admin = await f.user("programme_admin", "pa");
      const other = await f.user("member", "other");
      const participant = await f.row("ascend_participants", { full_name: `Dolma ${t}`, institution_kind: "na", user_id: dolma });
      f.defer(`DELETE FROM files WHERE id IN (SELECT file_id FROM consent_documents WHERE participant_id = $1)`, [participant]);
      f.defer(`UPDATE consent_documents SET supersedes_id = NULL WHERE participant_id = $1`, [participant]);
      f.defer(`DELETE FROM consent_documents WHERE participant_id = $1`, [participant]);
      await body({ f, storage, t, participant, dolma, admin, other });
    } finally {
      signIn(null);
      request.supabaseAdmin = undefined;
      await storage.close();
      await f.cleanup();
    }
  });
}

test("a participant hands in her consent; it is stored as sniffed, recorded with its audit row, and read back by her and admins only", { skip }, async () => {
  await withWorld(async ({ f, storage, t, participant, dolma, admin, other }) => {
    await enrol(f, t, participant);
    signIn({ id: dolma, role: "member" });
    const res = await upload({ purpose: "consent", participantId: participant, programmeId: ASCEND }, PDF);
    assert.equal(res.status, 201, await res.clone().text());
    const { consentId, fileId } = (await res.json()) as { consentId: string; fileId: string };

    const row = (await f.c.query(`SELECT c.status, fl.bucket, fl.object_key, fl.mime_type, fl.checksum_sha256 FROM consent_documents c JOIN files fl ON fl.id = c.file_id WHERE c.id = $1`, [consentId])).rows[0];
    assert.equal(row.status, "received");
    assert.equal(row.bucket, "documents");
    assert.match(row.object_key, new RegExp(`^consent/${participant}/[0-9a-f-]{36}\\.pdf$`));
    assert.equal(row.mime_type, "application/pdf");
    assert.equal(row.checksum_sha256.length, 64);
    assert.deepEqual(storage.get("documents", row.object_key)?.body, PDF);
    const audit = (await f.c.query(`SELECT metadata FROM audit_log WHERE action = 'consent.uploaded' AND entity_id = $1`, [consentId])).rows;
    assert.equal(audit.length, 1, "audited in the same transaction");
    assert.equal(audit[0].metadata.fileId, fileId);

    const mine = await read(fileId);
    assert.equal(mine.status, 200);
    assert.equal(mine.headers.get("content-type"), "application/pdf");
    assert.equal(mine.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(Buffer.from(await mine.arrayBuffer()), PDF);
    signIn({ id: admin, role: "programme_admin" });
    assert.equal((await read(fileId)).status, 200, "an admin");
    signIn({ id: other, role: "member" });
    assert.equal((await read(fileId)).status, 404, "anyone else: as if there were none");
    assert.equal((await upload({ purpose: "consent", participantId: participant }, PDF)).status, 404, "nor hand one in for her");
    const views = (await f.c.query(`SELECT user_id FROM audit_log WHERE action = 'document.viewed' AND entity_id = $1`, [consentId])).rows;
    assert.deepEqual(views.map((v) => v.user_id).sort(), [admin, dolma].sort(), "each served view, and only those, audited");
  });
});

test("the bytes decide: a renamed HTML file, a cut-short PDF, an empty or oversized body, and bad forms are refused", { skip }, async () => {
  await withWorld(async ({ f, storage, t, participant, dolma }) => {
    await enrol(f, t, participant);
    signIn({ id: dolma, role: "member" });
    const fields = { purpose: "consent", participantId: participant, programmeId: ASCEND };
    const status = async (file: Buffer | null, f: Record<string, string> = fields, headers: Record<string, string> = {}) =>
      (await upload(f, file, headers)).status;
    assert.equal(await status(Buffer.from("<html><script>alert(1)</script></html>")), 422, "HTML renamed .pdf");
    assert.equal(await status(PDF.subarray(0, 40)), 422, "a PDF without its end");
    assert.equal(await status(null), 400, "no file");
    assert.equal(await status(Buffer.alloc(9 * 1024 * 1024 + 1, 0x25)), 413, "past 9 MiB");
    assert.equal(await status(PDF, { purpose: "assignment", participantId: participant }), 400, "an unknown purpose");
    assert.equal(await status(PDF, { purpose: "consent", participantId: "not-a-uuid", programmeId: ASCEND }), 400);
    assert.equal(await status(PDF, fields, { origin: "https://evil.example" }), 403, "a cross-site post");
    assert.equal(storage.keys("documents").length, 0, "nothing stored");
    assert.equal(await status(PNG), 201, "a photo of the form is fine");
    signIn(null);
    assert.equal(await status(PDF), 401);
  });
});

test("an admin's new form supersedes the current one; erased is 410; a view that cannot be audited is refused", { skip }, async () => {
  await withWorld(async ({ f, t, participant, dolma, admin }) => {
    await enrol(f, t, participant);
    signIn({ id: dolma, role: "member" });
    const first = (await (await upload({ purpose: "consent", participantId: participant, programmeId: ASCEND }, PDF)).json()) as { consentId: string; fileId: string };
    signIn({ id: admin, role: "programme_admin" });
    const second = (await (await upload({ purpose: "consent", participantId: participant, programmeId: ASCEND }, PNG)).json()) as { consentId: string; fileId: string };
    const rows = (await f.c.query(`SELECT id, status, supersedes_id FROM consent_documents WHERE participant_id = $1 ORDER BY created_at`, [participant])).rows;
    assert.deepEqual(rows.map((r) => [r.id, r.status, r.supersedes_id]), [
      [first.consentId, "superseded", null],
      [second.consentId, "received", first.consentId],
    ]);

    await withRowFault(f.c, "audit_log", "INSERT", `NEW.action = 'document.viewed' AND NEW.entity_id = '${second.consentId}'`, async () => {
      assert.equal((await read(second.fileId)).status, 503, "no audit, no document");
    });
    await f.c.query(`UPDATE consent_documents SET status = 'erased', erased_at = now() WHERE id = $1`, [first.consentId]);
    assert.equal((await read(first.fileId)).status, 410);

    // An upload whose audit row cannot be written leaves no consent and no object.
    // The consent id does not exist before the insert: the row is found by whose form it is (the actor here is the admin).
    await withRowFault(f.c, "audit_log", "INSERT", `NEW.action = 'consent.uploaded' AND NEW.metadata->>'participantId' = '${participant}'`, async () => {
      await assert.rejects(upload({ purpose: "consent", participantId: participant }, PDF), (err: Error & { cause?: Error }) =>
        /fault injected by a test/.test(`${err.message} ${err.cause?.message ?? ""}`),
      );
    });
    assert.equal((await f.c.query(`SELECT count(*)::int AS n FROM consent_documents WHERE participant_id = $1 AND programme_id IS NULL`, [participant])).rows[0].n, 0);
  });
});

test("her own hand-in never replaces a form that is received or verified, nor files one for a programme she is not in; an admin may do both", { skip }, async () => {
  await withWorld(async ({ f, storage, t, participant, dolma, admin }) => {
    await enrol(f, t, participant);
    const mine = (programmeId: string | null = ASCEND, file: Buffer = PDF) => {
      signIn({ id: dolma, role: "member" });
      return upload({ purpose: "consent", participantId: participant, ...(programmeId ? { programmeId } : {}) }, file);
    };
    const rows = async () => (await f.c.query(`SELECT id, status, programme_id FROM consent_documents WHERE participant_id = $1 ORDER BY created_at`, [participant])).rows;
    const review = async (id: string, change: "verified" | "rejected" | "withdrawn", note: string | null = null) => {
      const { changeConsent } = await import("../../apps/web/src/lib/documents.ts");
      assert.deepEqual(await changeConsent({ id: admin, role: "programme_admin" }, id, change, note), { ok: true });
    };
    const consentAudits = async () => (await f.c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'consent.uploaded' AND metadata->>'participantId' = $1`, [participant])).rows[0].n as number;

    // No programme named: her hand-in is for one (the page always sends it). A programme she is not enrolled in is refused as a record that is not hers; nothing stored, nothing recorded.
    assert.equal((await mine(null)).status, 400, "no programme");
    assert.equal((await mine(RTT)).status, 404);
    assert.equal((await mine(randomUUID())).status, 404);
    assert.deepEqual(await rows(), []);
    assert.equal(storage.keys("documents").length, 0);
    assert.equal(await consentAudits(), 0);

    // Her first form: allowed. While it waits for review, or once it is verified, she cannot hand in another.
    const first = (await (await mine()).json()) as { consentId: string; fileId: string };
    const objects = storage.keys("documents").length;
    assert.equal((await mine(ASCEND, PNG)).status, 409, "received");
    await review(first.consentId, "verified");
    assert.equal((await mine(ASCEND, PNG)).status, 409, "verified");
    assert.deepEqual((await rows()).map((r) => [r.id, r.status]), [[first.consentId, "verified"]], "the verified form is untouched and nothing was added");
    assert.equal(storage.keys("documents").length, objects, "the refused file was not kept");
    assert.equal(await consentAudits(), 1);

    // Once it is withdrawn, or the next one rejected, she may send another.
    await review(first.consentId, "withdrawn");
    const second = await mine(ASCEND, PNG);
    assert.equal(second.status, 201, "after a withdrawal");
    await review(((await second.json()) as { consentId: string }).consentId, "rejected", "Unsigned");
    const third = await mine();
    assert.equal(third.status, 201, "after a rejection");
    assert.deepEqual((await rows()).map((r) => r.status), ["withdrawn", "rejected", "received"]);

    // An admin keeps both powers: she replaces a verified form, and files for a programme the participant is not in.
    const current = ((await third.json()) as { consentId: string }).consentId;
    await review(current, "verified");
    signIn({ id: admin, role: "programme_admin" });
    assert.equal((await upload({ purpose: "consent", participantId: participant, programmeId: ASCEND }, PNG)).status, 201, "an admin replaces a verified form");
    assert.equal((await upload({ purpose: "consent", participantId: participant, programmeId: RTT }, PDF)).status, 201, "an admin files for any programme");
    const after = await rows();
    assert.equal(after.find((r) => r.id === current)!.status, "superseded");
    assert.ok(after.some((r) => r.programme_id === RTT));
  });
});

test("an attempt's evidence: added only to her own draft, read by her and admins, never by others", { skip }, async () => {
  const { startAttempt } = await import("../../apps/web/src/lib/assignments.ts");
  const webDb = () => (webRequire("@gml/db") as typeof import("@gml/db")).db;
  await withWorld(async ({ f, t, participant, dolma, admin, other }) => {
    const cohort = await f.row("cohorts", { programme_id: ASCEND, code: `e${t.slice(-6)}`, label: `Evidence ${t}` });
    const enrolment = await f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohort, ascend_participant_id: participant });
    const task = await f.row("assignments", { programme_id: ASCEND, cohort_id: cohort, title: `Plan ${t}` });
    f.defer(`SET session_replication_role = origin`, []);
    f.defer(`DELETE FROM files WHERE id IN (SELECT file_id FROM assignment_submission_files WHERE submission_id IN (SELECT id FROM assignment_submissions WHERE enrolment_id = $1))`, [enrolment]);
    f.defer(`DELETE FROM assignment_submission_files WHERE submission_id IN (SELECT id FROM assignment_submissions WHERE enrolment_id = $1)`, [enrolment]);
    f.defer(`DELETE FROM assignment_submissions WHERE enrolment_id = $1`, [enrolment]);
    f.defer(`SET session_replication_role = replica`, []);
    const started = await startAttempt(webDb(), { id: dolma, role: "member" }, task);
    assert.ok(started.ok, JSON.stringify(started));
    const submissionId = (started as { submissionId: string }).submissionId;
    const add = (who: { id: string; role: string }) => {
      signIn(who);
      return upload({ purpose: "assignment", submissionId }, PNG, {}, "photo.png");
    };

    assert.equal((await add({ id: other, role: "member" })).status, 404, "not someone else's attempt");
    const res = await add({ id: dolma, role: "member" });
    assert.equal(res.status, 201, await res.clone().text());
    const { fileId } = (await res.json()) as { fileId: string };
    assert.equal((await f.c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'assignment.file_added' AND entity_id = $1`, [submissionId])).rows[0].n, 1);
    assert.equal((await read(fileId)).status, 200, "hers");
    signIn({ id: admin, role: "programme_admin" });
    assert.equal((await read(fileId)).status, 200, "an admin who reviews it");
    signIn({ id: other, role: "member" });
    assert.equal((await read(fileId)).status, 404, "nobody else");

    await f.c.query(`UPDATE assignment_submissions SET status = 'submitted', submitted_at = now() WHERE id = $1`, [submissionId]);
    assert.equal((await add({ id: dolma, role: "member" })).status, 409, "no files after submitting");
  });
});

test("a general consent counts in every programme: her own hand-in is refused while one is received or verified, and allowed once it is withdrawn", { skip }, async () => {
  await withWorld(async ({ f, storage, t, participant, dolma, admin }) => {
    await enrol(f, t, participant);
    // An admin files a form for no programme in particular; progress.ts reads it as her consent for ASCEND too.
    signIn({ id: admin, role: "programme_admin" });
    const general = (await (await upload({ purpose: "consent", participantId: participant }, PDF)).json()) as { consentId: string };
    const mine = () => {
      signIn({ id: dolma, role: "member" });
      return upload({ purpose: "consent", participantId: participant, programmeId: ASCEND }, PNG);
    };
    const rows = async () => (await f.c.query(`SELECT status, programme_id FROM consent_documents WHERE participant_id = $1 ORDER BY created_at`, [participant])).rows;
    const review = async (change: "verified" | "withdrawn") => {
      const { changeConsent } = await import("../../apps/web/src/lib/documents.ts");
      assert.deepEqual(await changeConsent({ id: admin, role: "programme_admin" }, general.consentId, change, null), { ok: true });
    };
    const objects = storage.keys("documents").length;

    assert.equal((await mine()).status, 409, "a general form waiting for review");
    await review("verified");
    assert.equal((await mine()).status, 409, "a verified general form");
    assert.deepEqual(await rows(), [{ status: "verified", programme_id: null }], "nothing added, nothing superseded");
    assert.equal(storage.keys("documents").length, objects, "the refused file was not kept");

    await review("withdrawn");
    assert.equal((await mine()).status, 201, "a withdrawn general form leaves her free to send the programme's own");
    assert.deepEqual((await rows()).map((r) => [r.status, r.programme_id]), [["withdrawn", null], ["received", ASCEND]]);
  });
});

test("a trainer who reviews her cohort's attempts reads its submitted evidence, audited; not a draft's, not another cohort's, not after a revoke", { skip }, async () => {
  const { startAttempt } = await import("../../apps/web/src/lib/assignments.ts");
  const webDb = () => (webRequire("@gml/db") as typeof import("@gml/db")).db;
  await withWorld(async ({ f, t, participant, dolma }) => {
    const cohort = await f.row("cohorts", { programme_id: ASCEND, code: `r${t.slice(-6)}`, label: `Review ${t}` });
    const otherCohort = await f.row("cohorts", { programme_id: ASCEND, code: `q${t.slice(-6)}`, label: `Other ${t}` });
    const enrolment = await f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohort, ascend_participant_id: participant });
    const task = await f.row("assignments", { programme_id: ASCEND, cohort_id: cohort, title: `Plan ${t}` });
    f.defer(`SET session_replication_role = origin`, []);
    f.defer(`DELETE FROM files WHERE id IN (SELECT file_id FROM assignment_submission_files WHERE submission_id IN (SELECT id FROM assignment_submissions WHERE enrolment_id = $1))`, [enrolment]);
    f.defer(`DELETE FROM assignment_submission_files WHERE submission_id IN (SELECT id FROM assignment_submissions WHERE enrolment_id = $1)`, [enrolment]);
    f.defer(`DELETE FROM assignment_submissions WHERE enrolment_id = $1`, [enrolment]);
    f.defer(`SET session_replication_role = replica`, []);
    const trainer = await f.user("member", "stanzin");
    const role = await f.row("programme_staff", { user_id: trainer, programme_id: ASCEND, cohort_id: cohort, staff_role: "trainer", reviews_submissions: true });
    const elsewhere = await f.user("member", "iqbal");
    await f.row("programme_staff", { user_id: elsewhere, programme_id: ASCEND, cohort_id: otherCohort, staff_role: "trainer", reviews_submissions: true });

    const started = await startAttempt(webDb(), { id: dolma, role: "member" }, task);
    assert.ok(started.ok, JSON.stringify(started));
    const submissionId = (started as { submissionId: string }).submissionId;
    signIn({ id: dolma, role: "member" });
    const { fileId } = (await (await upload({ purpose: "assignment", submissionId }, PNG, {}, "photo.png")).json()) as { fileId: string };
    const views = async () => (await f.c.query(`SELECT user_id FROM audit_log WHERE action = 'document.viewed' AND entity_id = $1`, [submissionId])).rows.map((r) => r.user_id);

    signIn({ id: trainer, role: "member" });
    assert.equal((await read(fileId)).status, 404, "a draft is not hers to see");
    await f.c.query(`UPDATE assignment_submissions SET status = 'submitted', submitted_at = now() WHERE id = $1`, [submissionId]);
    assert.equal((await read(fileId)).status, 200, "submitted: her cohort's reviewer reads it");
    assert.deepEqual(await views(), [trainer], "and the view is audited");
    signIn({ id: elsewhere, role: "member" });
    assert.equal((await read(fileId)).status, 404, "another cohort's reviewer does not");
    await f.c.query(`UPDATE programme_staff SET revoked_at = now(), revoke_reason = 't' WHERE id = $1`, [role]);
    signIn({ id: trainer, role: "member" });
    assert.equal((await read(fileId)).status, 404, "revoked: not on the next request");
    assert.deepEqual(await views(), [trainer], "refused views are not audited");
  });
});

test("a deactivated profile hands in no consent of her own; an admin still may, and her earlier form is still hers to read (L-2)", { skip }, async () => {
  await withWorld(async ({ f, storage, t, participant, dolma, admin }) => {
    await enrol(f, t, participant);
    signIn({ id: dolma, role: "member" });
    const earlier = (await (await upload({ purpose: "consent", participantId: participant, programmeId: ASCEND }, PDF)).json()) as { consentId: string; fileId: string };
    const { changeConsent } = await import("../../apps/web/src/lib/documents.ts");
    assert.deepEqual(await changeConsent({ id: admin, role: "programme_admin" }, earlier.consentId, "withdrawn", null), { ok: true });
    await f.c.query(`UPDATE ascend_participants SET active = false WHERE id = $1`, [participant]);

    const objects = storage.keys("documents").length;
    signIn({ id: dolma, role: "member" });
    assert.equal((await upload({ purpose: "consent", participantId: participant, programmeId: ASCEND }, PNG)).status, 404, "her profile is deactivated");
    assert.equal(storage.keys("documents").length, objects, "nothing stored");
    assert.equal((await read(earlier.fileId)).status, 200, "viewing her earlier form is unchanged");
    signIn({ id: admin, role: "programme_admin" });
    assert.equal((await upload({ purpose: "consent", participantId: participant, programmeId: ASCEND }, PNG)).status, 201, "an admin files for her");
  });
});
