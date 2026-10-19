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
import { Client } from "pg";
import "./_ui.js";
import { needsDatabase, withClient, tag, DATABASE_URL } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { closeAppDb } from "./_server-actions.js";
import { withRowFault } from "./_fake_gotrue.js";
import { describeWriteError } from "../../apps/web/src/admin/db-errors.ts";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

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

test("DB-1: an enrolment cannot change cohort while it has an attempt at a task of another cohort than the new one", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("asg-move-enrol");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const task = await w.task();
      const anyone = await w.task({ cohort_id: null, title: `Open ${t}` });
      const dolma = await w.person("Dolma", w.c1);
      const idle = await w.person("Idle", w.c1);
      const attempt = (taskId: string, enrolment: string) =>
        f.row("assignment_submissions", { assignment_id: taskId, programme_id: w.programme, enrolment_id: enrolment, attempt: 1 });
      const move = (enrolment: string, cohort: string) => c.query(`UPDATE programme_enrolments SET cohort_id = $2 WHERE id = $1`, [enrolment, cohort]);
      const cohortOf = async (enrolment: string) => (await c.query(`SELECT cohort_id FROM programme_enrolments WHERE id = $1`, [enrolment])).rows[0].cohort_id as string;

      // A task with no cohort is open to every cohort: an attempt at it holds nobody.
      await attempt(anyone, dolma);
      await move(dolma, w.c2);
      await move(dolma, w.c1);
      // An attempt at a task of her own cohort does.
      const held = await attempt(task, dolma);
      const error = await move(dolma, w.c2).then(() => null, (e: unknown) => e as PgError & { message?: string });
      assert.ok(error && error.code === "23514" && error.constraint === "assignment_submission_rules" && /tasks of another cohort/.test(error.message ?? ""), String(error));
      assert.equal(await cohortOf(dolma), w.c1, "the refused move changed nothing");
      // Changing anything else about her is not the rule's business.
      await c.query(`UPDATE programme_enrolments SET status = 'paused', cohort_id = cohort_id WHERE id = $1`, [dolma]);
      await c.query(`UPDATE programme_enrolments SET status = 'active' WHERE id = $1`, [dolma]);
      // Nobody without attempts is held, and once the draft is gone neither is she.
      await move(idle, w.c2);
      await c.query(`DELETE FROM assignment_submissions WHERE id = $1`, [held]);
      await move(dolma, w.c2);
      assert.equal(await cohortOf(dolma), w.c2);

      // The administrator reads the refusal in her own language, with no constraint name in it.
      for (const locale of ["en", "hi", "bo"] as const) {
        const adminData = loadMessages(locale).adminData;
        const translate = Object.assign((key: string) => key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], adminData) as string, { has: () => true });
        const words = (adminData as unknown as { dbError: Record<string, string> }).dbError.enrolmentHasAttempts;
        assert.equal(describeWriteError(translate as never, ADMIN_ENTITIES["programme-enrolments"]!, error!).text, words, locale);
        assert.ok(words.length > 0 && !words.includes("assignment_submission_rules"));
      }
    } finally {
      await cleanup(f);
    }
  });
});

test("DB-1: a move of an enrolment and an attempt at a task that race wait for each other, in either order", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("asg-race");
    const f = fixture(c, t);
    const a = new Client({ connectionString: DATABASE_URL });
    const b = new Client({ connectionString: DATABASE_URL });
    await a.connect();
    await b.connect();
    try {
      const w = await world(f, t);
      const task = await w.task();
      const dolma = await w.person("Dolma", w.c1);
      f.defer(`DELETE FROM assignment_submissions WHERE enrolment_id = $1`, [dolma]);
      const start = "INSERT INTO assignment_submissions (assignment_id, programme_id, enrolment_id, attempt) VALUES ($1, $2, $3, 1)";
      const move = "UPDATE programme_enrolments SET cohort_id = $1 WHERE id = $2";
      /** Something has started waiting on `holder`'s open transaction. */
      const waitsOn = async (holder: Client) => {
        const pid = (await holder.query("SELECT pg_backend_pid() AS pid")).rows[0].pid as number;
        const until = Date.now() + 5_000;
        while (Date.now() < until) {
          if ((await c.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [pid])).rows[0].n > 0) return true;
          await new Promise((done) => setTimeout(done, 50));
        }
        return false;
      };
      const settle = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as PgError & { message?: string });

      // The attempt is being made: the move waits for it, then finds it and is refused.
      await a.query("BEGIN");
      await a.query(start, [task, w.programme, dolma]);
      const moving = settle(b.query(move, [w.c2, dolma]));
      const movedWaited = await waitsOn(a);
      await a.query("COMMIT");
      const refusedMove = await moving;
      assert.ok(movedWaited, "the move did not wait for the attempt being made");
      assert.ok(refusedMove && /tasks of another cohort/.test(refusedMove.message ?? ""), `the move was not refused after the attempt committed: ${String(refusedMove)}`);

      // The move is being made: the attempt waits for it, then sees the new cohort and is refused.
      await c.query(`DELETE FROM assignment_submissions WHERE enrolment_id = $1`, [dolma]);
      await a.query("BEGIN");
      await a.query(move, [w.c2, dolma]);
      const starting = settle(b.query(start, [task, w.programme, dolma]));
      const startWaited = await waitsOn(a);
      await a.query("COMMIT");
      const refusedAttempt = await starting;
      assert.ok(startWaited, "the attempt did not wait for the move");
      assert.ok(refusedAttempt && /not open to this participant/.test(refusedAttempt.message ?? ""), `the attempt was not refused after the move committed: ${String(refusedAttempt)}`);
    } finally {
      await a.query("ROLLBACK").catch(() => undefined);
      await a.end();
      await b.end();
      await cleanup(f);
    }
  });
});

test("DB-1: a task cannot change to a cohort that some attempt at it was not made from; opening it to all cohorts is always allowed", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("asg-move-task");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const task = await w.task();
      const anyone = await w.task({ cohort_id: null, title: `Open ${t}` });
      const dolma = await w.person("Dolma", w.c1);
      const tashi = await w.person("Tashi", w.c2);
      const attempt = (taskId: string, enrolment: string) =>
        f.row("assignment_submissions", { assignment_id: taskId, programme_id: w.programme, enrolment_id: enrolment, attempt: 1 });
      const regroup = (taskId: string, cohort: string | null) => c.query(`UPDATE assignments SET cohort_id = $2 WHERE id = $1`, [taskId, cohort]);
      const cohortOf = async (taskId: string) => (await c.query(`SELECT cohort_id FROM assignments WHERE id = $1`, [taskId])).rows[0].cohort_id as string | null;

      // Nobody has attempted it: the cohort changes freely.
      await regroup(task, w.c2);
      await regroup(task, w.c1);
      await attempt(task, dolma);
      await attempt(anyone, dolma);
      const tashisAttempt = await attempt(anyone, tashi);

      // An attempt by an enrolment of the old cohort holds the task there; the same for a task open to all that two cohorts attempted.
      for (const [taskId, to, why] of [[task, w.c2, "a task with an attempt from its cohort"], [anyone, w.c1, "a task with attempts from two cohorts"]] as const) {
        const error = await regroup(taskId, to).then(() => null, (e: unknown) => e as PgError & { message?: string });
        assert.ok(error && error.code === "23514" && error.constraint === "assignment_submission_rules" && /participants of other cohorts/.test(error.message ?? ""), `${why}: ${String(error)}`);
        assert.ok(!/tasks of another cohort/.test(error!.message ?? ""), "not the enrolment's reason");
      }
      assert.equal(await cohortOf(task), w.c1, "the refused change changed nothing");
      assert.equal(await cohortOf(anyone), null);
      // The same cohort again, other columns, and no cohort at all are not the rule's business.
      await regroup(task, w.c1);
      await c.query(`UPDATE assignments SET instructions = 'read first' WHERE id = $1`, [task]);
      await regroup(task, null);
      await regroup(task, w.c1);
      // Every attempt at an open task from one cohort: that cohort may take it.
      await c.query(`DELETE FROM assignment_submissions WHERE id = $1`, [tashisAttempt]);
      await regroup(anyone, w.c1);
      assert.equal(await cohortOf(anyone), w.c1);

      // The administrator reads the refusal in her own language, with no constraint name in it.
      const error = await regroup(anyone, w.c2).then(() => null, (e: unknown) => e as PgError);
      assert.ok(error && error.constraint === "assignment_submission_rules");
      for (const locale of ["en", "hi", "bo"] as const) {
        const adminData = loadMessages(locale).adminData;
        const translate = Object.assign((key: string) => key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], adminData) as string, { has: () => true });
        const dbError = (adminData as unknown as { dbError: Record<string, string> }).dbError;
        const said = describeWriteError(translate as never, ADMIN_ENTITIES.assignments!, error!).text;
        assert.equal(said, dbError.assignmentHasOtherCohorts, locale);
        assert.ok(said.length > 0 && said !== dbError.enrolmentHasAttempts && said !== dbError.check && !said.includes("assignment_submission_rules"), locale);
      }
    } finally {
      await cleanup(f);
    }
  });
});

test("DB-1: a change of a task's cohort, an attempt at the task and a move of her enrolment that race wait for each other, in either order", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("asg-race-task");
    const f = fixture(c, t);
    const a = new Client({ connectionString: DATABASE_URL });
    const b = new Client({ connectionString: DATABASE_URL });
    await a.connect();
    await b.connect();
    try {
      const w = await world(f, t);
      const task = await w.task({ cohort_id: null });
      const dolma = await w.person("Dolma", w.c1);
      f.defer(`DELETE FROM assignment_submissions WHERE enrolment_id = $1`, [dolma]);
      const start = "INSERT INTO assignment_submissions (assignment_id, programme_id, enrolment_id, attempt) VALUES ($1, $2, $3, 1)";
      const regroup = "UPDATE assignments SET cohort_id = $1 WHERE id = $2";
      const move = "UPDATE programme_enrolments SET cohort_id = $1 WHERE id = $2";
      /** Something has started waiting on `holder`'s open transaction. */
      const waitsOn = async (holder: Client) => {
        const pid = (await holder.query("SELECT pg_backend_pid() AS pid")).rows[0].pid as number;
        const until = Date.now() + 5_000;
        while (Date.now() < until) {
          if ((await c.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [pid])).rows[0].n > 0) return true;
          await new Promise((done) => setTimeout(done, 50));
        }
        return false;
      };
      const settle = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as PgError & { message?: string });
      const reset = async () => {
        await c.query(`DELETE FROM assignment_submissions WHERE enrolment_id = $1`, [dolma]);
        await c.query(`UPDATE assignments SET cohort_id = NULL WHERE id = $1`, [task]);
        await c.query(`UPDATE programme_enrolments SET cohort_id = $2 WHERE id = $1`, [dolma, w.c1]);
      };

      // The attempt is being made at a task open to all: the change to the other cohort waits for it, then finds it and is refused.
      await a.query("BEGIN");
      await a.query(start, [task, w.programme, dolma]);
      const regrouping = settle(b.query(regroup, [w.c2, task]));
      const regroupWaited = await waitsOn(a);
      await a.query("COMMIT");
      const refusedChange = await regrouping;
      assert.ok(regroupWaited, "the change did not wait for the attempt being made");
      assert.ok(refusedChange && /participants of other cohorts/.test(refusedChange.message ?? ""), `the change was not refused after the attempt committed: ${String(refusedChange)}`);

      // The change is being made: the attempt waits for it, then sees the new cohort and is refused.
      await reset();
      await a.query("BEGIN");
      await a.query(regroup, [w.c2, task]);
      const starting = settle(b.query(start, [task, w.programme, dolma]));
      const startWaited = await waitsOn(a);
      await a.query("COMMIT");
      const refusedAttempt = await starting;
      assert.ok(startWaited, "the attempt did not wait for the change");
      assert.ok(refusedAttempt && /not open to this participant/.test(refusedAttempt.message ?? ""), `the attempt was not refused after the change committed: ${String(refusedAttempt)}`);

      // Her enrolment is being moved (the task is open to all, so the move is allowed): the change to her old cohort waits, then sees where she is and is refused.
      await reset();
      await c.query(start, [task, w.programme, dolma]);
      await a.query("BEGIN");
      await a.query(move, [w.c2, dolma]);
      const regroupingBack = settle(b.query(regroup, [w.c1, task]));
      const backWaited = await waitsOn(a);
      await a.query("COMMIT");
      const refusedBack = await regroupingBack;
      assert.ok(backWaited, "the change did not wait for the move");
      assert.ok(refusedBack && /participants of other cohorts/.test(refusedBack.message ?? ""), `the change was not refused after the move committed: ${String(refusedBack)}`);

      // The change is being made to her cohort: the move waits for it, then finds the task and is refused.
      await reset();
      await c.query(start, [task, w.programme, dolma]);
      await a.query("BEGIN");
      await a.query(regroup, [w.c1, task]);
      const moving = settle(b.query(move, [w.c2, dolma]));
      const moveWaited = await waitsOn(a);
      await a.query("COMMIT");
      const refusedMove = await moving;
      assert.ok(moveWaited, "the move did not wait for the change");
      assert.ok(refusedMove && /tasks of another cohort/.test(refusedMove.message ?? ""), `the move was not refused after the change committed: ${String(refusedMove)}`);
    } finally {
      await a.query("ROLLBACK").catch(() => undefined);
      await a.end();
      await b.end();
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
