// /api/documents: an ASCEND participant's consent form, handed in and read
// back (spec 172, AS-02/AS-03; ADR-16) -- the real route handlers against
// Postgres and an in-process Storage (./_storage.ts).
//
// Who: the participant's own login and programme admins; anyone else gets the
// answer a missing document gets (404). What: the bytes decide the type, a
// renamed HTML file or a body cut short is refused, the size is capped. The
// record: the file, the consent and its audit row commit together, a new form
// supersedes the old one, a view is audited first and refused if it cannot be.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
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
  await withWorld(async ({ f, storage, participant, dolma, admin, other }) => {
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
  await withWorld(async ({ storage, participant, dolma }) => {
    signIn({ id: dolma, role: "member" });
    const fields = { purpose: "consent", participantId: participant };
    const status = async (file: Buffer | null, f: Record<string, string> = fields, headers: Record<string, string> = {}) =>
      (await upload(f, file, headers)).status;
    assert.equal(await status(Buffer.from("<html><script>alert(1)</script></html>")), 422, "HTML renamed .pdf");
    assert.equal(await status(PDF.subarray(0, 40)), 422, "a PDF without its end");
    assert.equal(await status(null), 400, "no file");
    assert.equal(await status(Buffer.alloc(9 * 1024 * 1024 + 1, 0x25)), 413, "past 9 MiB");
    assert.equal(await status(PDF, { purpose: "assignment", participantId: participant }), 400, "an unknown purpose");
    assert.equal(await status(PDF, { purpose: "consent", participantId: "not-a-uuid" }), 400);
    assert.equal(await status(PDF, fields, { origin: "https://evil.example" }), 403, "a cross-site post");
    assert.equal(storage.keys("documents").length, 0, "nothing stored");
    assert.equal(await status(PNG), 201, "a photo of the form is fine");
    signIn(null);
    assert.equal(await status(PDF), 401);
  });
});

test("a new form supersedes the current one; erased is 410; a view that cannot be audited is refused", { skip }, async () => {
  await withWorld(async ({ f, participant, dolma, admin }) => {
    signIn({ id: dolma, role: "member" });
    const first = (await (await upload({ purpose: "consent", participantId: participant, programmeId: ASCEND }, PDF)).json()) as { consentId: string; fileId: string };
    const second = (await (await upload({ purpose: "consent", participantId: participant, programmeId: ASCEND }, PNG)).json()) as { consentId: string; fileId: string };
    const rows = (await f.c.query(`SELECT id, status, supersedes_id FROM consent_documents WHERE participant_id = $1 ORDER BY created_at`, [participant])).rows;
    assert.deepEqual(rows.map((r) => [r.id, r.status, r.supersedes_id]), [
      [first.consentId, "superseded", null],
      [second.consentId, "received", first.consentId],
    ]);

    signIn({ id: admin, role: "programme_admin" });
    await withRowFault(f.c, "audit_log", "INSERT", `NEW.action = 'document.viewed'`, async () => {
      assert.equal((await read(second.fileId)).status, 503, "no audit, no document");
    });
    await f.c.query(`UPDATE consent_documents SET status = 'erased', erased_at = now() WHERE id = $1`, [first.consentId]);
    assert.equal((await read(first.fileId)).status, 410);

    // An upload whose audit row cannot be written leaves no consent and no object.
    await withRowFault(f.c, "audit_log", "INSERT", `NEW.action = 'consent.uploaded'`, async () => {
      await assert.rejects(upload({ purpose: "consent", participantId: participant }, PDF));
    });
    assert.equal((await f.c.query(`SELECT count(*)::int AS n FROM consent_documents WHERE participant_id = $1 AND programme_id IS NULL`, [participant])).rows[0].n, 0);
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
