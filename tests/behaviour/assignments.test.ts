// Assignments (spec 172, R6: AS-10..12): the database rules in raw SQL, and a
// participant's attempt through the library and the approvals queue.
//
// An attempt is hers only while her enrolment is open and in the task's
// cohort; once submitted it never changes; "changes requested" opens the next
// attempt, approved and rejected are final; files change only on a draft. A
// task that needs review is submitted through the queue, the draft becoming
// submitted inside the approval's transaction with its audit row; one that
// does not is final at submitted.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import "./_ui.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { closeAppDb } from "./_server-actions.js";
import { withRowFault } from "./_fake_gotrue.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const appDb = () => (webRequire("@gml/db") as typeof import("@gml/db")).db;
type PgError = { code?: string; constraint?: string };
const rule = (e: PgError) => e.code === "23514";

async function world(f: Fixture, t: string) {
  const programme = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `P ${t}`, workflow: "tracking" });
  const c1 = await f.row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
  const c2 = await f.row("cohorts", { programme_id: programme, code: "C2", label: `C2 ${t}` });
  const person = async (name: string, cohort: string, status = "active", userId: string | null = null) => {
    const p = await f.row("ascend_participants", { full_name: `${name} ${t}`, institution_kind: "na", user_id: userId });
    return f.row("programme_enrolments", {
      programme_id: programme,
      cohort_id: cohort,
      ascend_participant_id: p,
      status,
      ended_on: status === "withdrawn" ? "2026-01-01" : null,
    });
  };
  const task = (values: Record<string, unknown> = {}) => f.row("assignments", { programme_id: programme, cohort_id: c1, title: `Task ${t}`, ...values });
  return { programme, c1, c2, person, task };
}
/** Submitted attempts cannot be deleted by design; the fixture's cleanup bypasses the triggers. */
const cleanup = async (f: Fixture) => {
  await f.c.query(`SET session_replication_role = replica`);
  try {
    await f.cleanup();
  } finally {
    await f.c.query(`SET session_replication_role = origin`);
  }
};

test("the rules hold for every writer: who may attempt, frozen once submitted, the next attempt only after changes requested", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("asg-rules");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const task = await w.task();
      const dolma = await w.person("Dolma", w.c1);
      const elsewhere = await w.person("Other", w.c2);
      const gone = await w.person("Gone", w.c1, "withdrawn");
      const attempt = (enrolment: string, n = 1, extra: Record<string, unknown> = {}) =>
        f.row("assignment_submissions", { assignment_id: task, programme_id: w.programme, enrolment_id: enrolment, attempt: n, ...extra });

      await assert.rejects(attempt(elsewhere), rule, "another cohort's");
      await assert.rejects(attempt(gone), rule, "a withdrawn enrolment");
      const a1 = await attempt(dolma);
      await assert.rejects(attempt(dolma, 2), rule, "not while one is open");
      const file = await f.row("files", { bucket: "documents", object_key: `assignment/${t}/1.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      await f.row("assignment_submission_files", { submission_id: a1, file_id: file });

      await c.query(`UPDATE assignment_submissions SET body = 'My plan', status = 'submitted', submitted_at = now() WHERE id = $1`, [a1]);
      await assert.rejects(c.query(`UPDATE assignment_submissions SET body = 'changed' WHERE id = $1`, [a1]), rule, "the answer is frozen");
      await assert.rejects(c.query(`UPDATE assignment_submissions SET status = 'draft', submitted_at = NULL WHERE id = $1`, [a1]), rule, "no way back to draft");
      await assert.rejects(c.query(`DELETE FROM assignment_submissions WHERE id = $1`, [a1]), rule, "a submitted attempt is kept");
      const file2 = await f.row("files", { bucket: "documents", object_key: `assignment/${t}/2.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      await assert.rejects(f.row("assignment_submission_files", { submission_id: a1, file_id: file2 }), rule, "no files after submitting");

      await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now(), feedback = 'More detail' WHERE id = $1`, [a1]);
      await assert.rejects(c.query(`UPDATE assignment_submissions SET status = 'approved' WHERE id = $1`, [a1]), rule, "a decision is final");
      await assert.rejects(attempt(dolma, 3), rule, "numbered one past the last");
      const a2 = await attempt(dolma, 2);
      await c.query(`UPDATE assignment_submissions SET status = 'submitted', submitted_at = now(), body = 'v2' WHERE id = $1`, [a2]);
      await c.query(`UPDATE assignment_submissions SET status = 'approved', decided_at = now() WHERE id = $1`, [a2]);
      await assert.rejects(attempt(dolma, 3), rule, "approved is final");

      const closed = await w.task({ active: false, cohort_id: null });
      await assert.rejects(f.row("assignment_submissions", { assignment_id: closed, programme_id: w.programme, enrolment_id: dolma, attempt: 1 }), rule, "a closed task");
    } finally {
      await cleanup(f);
    }
  });
});

test("DB-7: a file cannot be moved off a submitted attempt onto a draft", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("asg-move");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const task = await w.task();
      const dolma = await w.person("Dolma", w.c1);
      const attempt = (n: number) => f.row("assignment_submissions", { assignment_id: task, programme_id: w.programme, enrolment_id: dolma, attempt: n });
      const a1 = await attempt(1);
      const file = await f.row("files", { bucket: "documents", object_key: `assignment/${t}/1.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      const link = await f.row("assignment_submission_files", { submission_id: a1, file_id: file });
      await c.query(`UPDATE assignment_submissions SET body = 'My plan', status = 'submitted', submitted_at = now() WHERE id = $1`, [a1]);
      await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now(), feedback = 'More detail' WHERE id = $1`, [a1]);
      const a2 = await attempt(2);

      await assert.rejects(
        c.query(`UPDATE assignment_submission_files SET submission_id = $2 WHERE id = $1`, [link, a2]),
        (e: PgError) => e.code === "23514" && e.constraint === "assignment_file_while_draft",
        "the submitted attempt keeps its evidence",
      );
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM assignment_submission_files WHERE submission_id = $1`, [a1])).rows[0].n, 1);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM assignment_submission_files WHERE submission_id = $1`, [a2])).rows[0].n, 0);
    } finally {
      await cleanup(f);
    }
  });
});

test("her attempt through the library and the queue: submitted with its audit row in one transaction, sent back, tried again", { skip }, async () => {
  const lib = await import("../../apps/web/src/lib/assignments.ts");
  const approvals = await import("../../apps/web/src/lib/approvals/index.ts");
  await withClient(async (c) => {
    const t = tag("asg-flow");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const user = await f.user("member", "dolma");
      const admin = { id: await f.user("programme_admin", "pa"), role: "programme_admin" as const };
      const me = { id: user, role: "member" as const };
      await w.person("Dolma", w.c1, "active", user);
      const task = await w.task();
      f.defer(`DELETE FROM approvals WHERE item_type = 'assignment_submission' AND submitted_by_user_id = $1`, [user]);
      const db = appDb();

      const started = await lib.startAttempt(db, me, task);
      assert.ok(started.ok, JSON.stringify(started));
      const id = (started as { submissionId: string }).submissionId;
      assert.deepEqual(await lib.startAttempt(db, me, task), { ok: false, error: "in_progress" });
      const stranger = { id: await f.user("member", "x"), role: "member" as const };
      assert.deepEqual(await lib.startAttempt(db, stranger, task), { ok: false, error: "not_found" }, "not enrolled");
      assert.equal(await lib.ownAttempt(db, stranger.id, id), null, "and never sees hers");
      assert.deepEqual(await lib.saveDraft(db, me, id, { body: "x", linkUrl: "javascript:alert(1)" }), { ok: false, error: "invalid_link" });

      const submit = () => approvals.submitForApproval(db, { itemType: "assignment_submission", itemId: id, actor: me });
      assert.deepEqual(await submit(), { ok: false, error: "not_allowed" }, "an empty draft");
      assert.deepEqual(await lib.saveDraft(db, me, id, { body: "My leadership plan", linkUrl: "https://example.org/plan" }), { ok: true });
      await withRowFault(c, "audit_log", "INSERT", `NEW.action = 'approval.submitted'`, async () => {
        await assert.rejects(submit());
      });
      assert.equal((await c.query(`SELECT status FROM assignment_submissions WHERE id = $1`, [id])).rows[0].status, "draft", "no audit row, no submission");

      const sent = await submit();
      assert.ok(sent.ok, JSON.stringify(sent));
      const row = (await c.query(`SELECT status, submitted_by_user_id FROM assignment_submissions WHERE id = $1`, [id])).rows[0];
      assert.deepEqual(row, { status: "submitted", submitted_by_user_id: user });
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'approval.submitted' AND entity_id = $1`, [id])).rows[0].n, 1);
      assert.equal((await submit()).ok, false, "a second tab finds no draft");

      const decided = await approvals.decideApproval(db, { approvalId: (sent as { approvalId: string }).approvalId, decision: "changes_requested", comment: "Add a timeline", actor: admin });
      assert.ok(decided.ok, JSON.stringify(decided));
      const after = (await c.query(`SELECT status, feedback, decided_by_user_id FROM assignment_submissions WHERE id = $1`, [id])).rows[0];
      assert.deepEqual(after, { status: "changes_requested", feedback: "Add a timeline", decided_by_user_id: admin.id });
      const again = await lib.startAttempt(db, me, task);
      assert.ok(again.ok);
      assert.equal((await c.query(`SELECT attempt FROM assignment_submissions WHERE id = $1`, [(again as { submissionId: string }).submissionId])).rows[0].attempt, 2);

      // A reflection needs no review: final at submitted, audited.
      const reflection = await w.task({ kind: "reflection", requires_review: false });
      const r = await lib.startAttempt(db, me, reflection);
      const rid = (r as { submissionId: string }).submissionId;
      await lib.saveDraft(db, me, rid, { body: "What I learnt", linkUrl: null });
      assert.deepEqual(await lib.submitWithoutReview(db, me, rid), { ok: true });
      assert.equal((await c.query(`SELECT status FROM assignment_submissions WHERE id = $1`, [rid])).rows[0].status, "submitted");
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'assignment.submitted' AND entity_id = $1`, [rid])).rows[0].n, 1);
      assert.deepEqual(await lib.submitWithoutReview(db, me, id), { ok: false, error: "not_draft" }, "a reviewed task goes through the queue");
    } finally {
      await cleanup(f);
    }
  });
});

test("a closed enrolment's draft can no longer change, in the library or in the database", { skip }, async () => {
  const lib = await import("../../apps/web/src/lib/assignments.ts");
  await withClient(async (c) => {
    const t = tag("asg-closed");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const user = await f.user("member", "dolma");
      const me = { id: user, role: "member" as const };
      const enrolment = await w.person("Dolma", w.c1, "active", user);
      const task = await w.task();
      const started = await lib.startAttempt(appDb(), me, task);
      const id = (started as { submissionId: string }).submissionId;
      await c.query(`UPDATE programme_enrolments SET status = 'withdrawn', ended_on = '2026-06-01' WHERE id = $1`, [enrolment]);
      assert.deepEqual(await lib.saveDraft(appDb(), me, id, { body: "late", linkUrl: null }), { ok: false, error: "not_draft" });
      await assert.rejects(c.query(`UPDATE assignment_submissions SET body = 'late' WHERE id = $1`, [id]), rule, "the database refuses it too");
    } finally {
      await cleanup(f);
    }
  });
});
