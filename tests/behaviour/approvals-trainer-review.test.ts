// Trainers review their cohort's assignment attempts (spec 172, AP-E; area 2
// section 2.4, cases 2-11 at the engine level; the pages are E2's, the badge is
// approvals-badge.test.ts, the evidence route documents-api.test.ts).
//
// Executed: the real lib/approvals (queue, decision, notifications) and
// lib/programmes/review.ts against Postgres, on the app's own pool. Who
// reviews: a live trainer or indigenous-trainer role in the attempt's
// programme, of its cohort or of none, with "Reviews submissions" ticked.
// Never her own attempt, never a draft, never to reject; a revoke and a
// decision serialise.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Client } from "pg";
import { needsDatabase, withClient, tag, DATABASE_URL } from "./_harness.js";
import { closeAppDb } from "./_server-actions.js";
import { reviewWorld, appDb, day, type Who } from "./_review-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { sql } = webRequire("drizzle-orm") as typeof import("drizzle-orm");
const engine = () => import("../../apps/web/src/lib/approvals/index.ts");
const review = () => import("../../apps/web/src/lib/programmes/review.ts");
const queueIds = async (who: Who, opts: { status?: string } = {}) =>
  new Set((await (await engine()).listApprovals(appDb(), who, { limit: 1000, ...opts })).map((e) => e.id));

test("a C1 reviewer's queue holds C1's attempt, not C2's; a programme-wide reviewer has both; the request goes to her and the admins", { skip }, async () => {
  const { decidableTypes, listApprovals } = await engine();
  const { mayReviewSubmission, reviewersOf } = await review();
  await withClient(async (c) => {
    const w = await reviewWorld(c, tag("rv-scope"));
    try {
      // Case 7: a role that names no cohort covers the programme.
      const wide: Who = { id: await w.f.user("member", "wide"), role: "member" };
      await w.role(wide.id, null);
      const mine = await w.attempt(w.dolma);
      const theirs = await w.attempt(w.pema);
      const db = appDb();

      assert.deepEqual(await decidableTypes(db, w.trainer), ["assignment_submission"], "a member who reviews decides attempts and nothing else");
      const q = await queueIds(w.trainer);
      assert.ok(q.has(mine.approvalId), "C1's attempt waits on the C1 trainer");
      assert.ok(!q.has(theirs.approvalId), "C2's does not");
      assert.equal(await mayReviewSubmission(db, w.trainer.id, mine.submissionId), true);
      assert.equal(await mayReviewSubmission(db, w.trainer.id, theirs.submissionId), false);

      const all = await queueIds(wide);
      assert.ok(all.has(mine.approvalId) && all.has(theirs.approvalId), "a programme-wide reviewer sees C1 and C2");

      // Case 9: the request is sent to the admins and the in-scope reviewers, not to C2's trainer.
      const told = new Set((await c.query(`SELECT user_id FROM notifications WHERE entity_type = 'approval' AND entity_id = $1`, [mine.approvalId])).rows.map((r) => r.user_id as string));
      assert.ok(told.has(w.trainer.id) && told.has(wide.id) && told.has(w.admin.id), "her reviewers and the admins are told");
      assert.ok(!told.has(w.c2Trainer.id), "C2's trainer is not");
      assert.ok(!told.has(w.dolma.id), "nor the sender");
      assert.deepEqual(new Set(await reviewersOf(db, mine.submissionId)), new Set([w.trainer.id, wide.id]));

      // Case 10: she sees names only. A login with no name is null (the page's neutral word), never an e-mail.
      const entry = (await listApprovals(db, w.trainer)).find((e) => e.id === mine.approvalId)!;
      assert.equal(entry.submittedBy, `dolma ${w.t}`);
      const nameless: Who = { id: await w.f.user("member", "nameless"), role: "member" };
      await c.query(`UPDATE users SET name = NULL WHERE id = $1`, [nameless.id]);
      await w.enrol(nameless.id, w.c1, "Nameless");
      const hers = await w.attempt(nameless);
      const labelled = (await listApprovals(db, w.trainer)).find((e) => e.id === hers.approvalId)!;
      assert.equal(labelled.submittedBy, null, "no e-mail for a reviewer");
      const forAdmin = (await listApprovals(db, w.admin, { itemType: "assignment_submission", limit: 1000 })).find((e) => e.id === hers.approvalId)!;
      assert.match(forAdmin.submittedBy ?? "", /@example\.test$/, "an admin still sees the e-mail");
      const { approvalHistory } = await import("../../apps/web/src/lib/approvals/account-requests.ts");
      assert.equal((await approvalHistory(db, "assignment_submission", hers.submissionId, "name"))[0]!.submittedBy, null);
      assert.match((await approvalHistory(db, "assignment_submission", hers.submissionId))[0]!.submittedBy ?? "", /@example\.test$/);
    } finally {
      await w.cleanup();
    }
  });
});

test("she requests changes with a comment, approves the next attempt, may not reject; the decision is hers, audited, and final", { skip }, async () => {
  const { decideApproval, decisionsFor } = await engine();
  const { startAttempt } = await import("../../apps/web/src/lib/assignments.ts");
  await withClient(async (c) => {
    const w = await reviewWorld(c, tag("rv-decide"));
    try {
      const db = appDb();
      const first = await w.attempt(w.dolma);
      const decide = (approvalId: string, decision: "approved" | "changes_requested" | "rejected", comment: string | null, actor: Who = w.trainer) =>
        decideApproval(db, { approvalId, decision, comment, actor });

      assert.deepEqual(decisionsFor("assignment_submission", "scope"), ["approved", "changes_requested"]);
      assert.deepEqual(await decide(first.approvalId, "changes_requested", null), { ok: false, error: "comment_required" });
      assert.deepEqual(await decide(first.approvalId, "rejected", "No"), { ok: false, error: "decision_not_allowed" }, "rejecting stays an admin's");
      assert.deepEqual(await decide(first.approvalId, "changes_requested", "Add a timeline"), { ok: true, approvalId: first.approvalId });

      const row = (await c.query(`SELECT status, feedback, decided_by_user_id FROM assignment_submissions WHERE id = $1`, [first.submissionId])).rows[0];
      assert.deepEqual(row, { status: "changes_requested", feedback: "Add a timeline", decided_by_user_id: w.trainer.id });
      const audit = (await c.query(`SELECT user_id, metadata FROM audit_log WHERE action = 'approval.decided' AND entity_id = $1`, [first.submissionId])).rows;
      assert.deepEqual(audit.map((a) => [a.user_id, a.metadata.decision]), [[w.trainer.id, "changes_requested"]]);
      await assert.rejects(c.query(`UPDATE assignment_submissions SET feedback = 'x' WHERE id = $1`, [first.submissionId]), /cannot change|kept/, "immutable (_post/021)");

      // Her next attempt is allowed; the trainer approves it.
      const second = await w.attempt(w.dolma);
      assert.equal((await c.query(`SELECT attempt FROM assignment_submissions WHERE id = $1`, [second.submissionId])).rows[0].attempt, 2);
      assert.deepEqual(await decide(second.approvalId, "approved", null), { ok: true, approvalId: second.approvalId });
      assert.deepEqual(await startAttempt(db, w.dolma, w.task), { ok: false, error: "not_open" }, "an approved task takes no new attempt");

      // An admin may still reject.
      const pemas = await w.attempt(w.pema);
      assert.deepEqual(await decide(pemas.approvalId, "rejected", "Not this task", w.admin), { ok: true, approvalId: pemas.approvalId });
    } finally {
      await w.cleanup();
    }
  });
});

test("never her own attempt, never a draft", { skip }, async () => {
  const { decideApproval } = await engine();
  const { mayReviewSubmission } = await review();
  const { startAttempt } = await import("../../apps/web/src/lib/assignments.ts");
  await withClient(async (c) => {
    const w = await reviewWorld(c, tag("rv-self"));
    try {
      const db = appDb();
      // Case 5: the trainer is also a participant of C1.
      await w.enrol(w.trainer.id, w.c1, "Stanzin");
      const own = await w.attempt(w.trainer);
      assert.ok(!(await queueIds(w.trainer)).has(own.approvalId), "her own attempt is not in her queue");
      assert.equal(await mayReviewSubmission(db, w.trainer.id, own.submissionId), false);
      assert.deepEqual(await decideApproval(db, { approvalId: own.approvalId, decision: "approved", actor: w.trainer }), { ok: false, error: "own_request" });
      // Sent by someone else, it is still hers: her participant login decides.
      await c.query(`UPDATE approvals SET submitted_by_user_id = NULL WHERE id = $1`, [own.approvalId]);
      assert.ok(!(await queueIds(w.trainer)).has(own.approvalId));
      assert.deepEqual(await decideApproval(db, { approvalId: own.approvalId, decision: "approved", actor: w.trainer }), { ok: false, error: "not_allowed" });
      assert.equal((await c.query(`SELECT status FROM approvals WHERE id = $1`, [own.approvalId])).rows[0].status, "pending");

      // Case 8: a draft is nobody's to review.
      const draft = await startAttempt(db, w.dolma, w.task);
      assert.ok(draft.ok);
      assert.equal(await mayReviewSubmission(db, w.trainer.id, (draft as { submissionId: string }).submissionId), false);
    } finally {
      await w.cleanup();
    }
  });
});

test("no grant without a live reviewing role: flag off, an assistant, ended, revoked, a revoked certification; a revoke after the page refuses the post", { skip }, async () => {
  const { decideApproval, decidableTypes } = await engine();
  await withClient(async (c) => {
    const w = await reviewWorld(c, tag("rv-none"));
    try {
      const db = appDb();
      const sent = await w.attempt(w.dolma);
      const member = async (label: string) => ({ id: await w.f.user("member", label), role: "member" as const });
      const refused = async (who: Who, why: string) => {
        assert.deepEqual(await decidableTypes(db, who), [], `${why}: decides nothing`);
        assert.equal((await queueIds(who)).size, 0, `${why}: an empty queue`);
        assert.deepEqual(await decideApproval(db, { approvalId: sent.approvalId, decision: "approved", actor: who }), { ok: false, error: "not_allowed" }, why);
      };

      const off = await member("off");
      await w.role(off.id, w.c1, { reviews_submissions: false });
      await refused(off, "the flag off");
      const assistant = await member("assistant");
      await w.role(assistant.id, w.c1, { staff_role: "assistant_trainer", reviews_submissions: false });
      await assert.rejects(w.role(assistant.id, w.c1, { staff_role: "assistant_trainer" }), /programme_staff_reviews_check/, "an assistant cannot hold the flag");
      await refused(assistant, "an assistant");
      const ended = await member("ended");
      await w.role(ended.id, w.c1, { valid_from: day(-30), valid_to: day(-1) });
      await refused(ended, "a role that ended yesterday");
      const revoked = await member("revoked");
      await w.role(revoked.id, w.c1, { revoked_at: new Date(), revoke_reason: "left" });
      await refused(revoked, "a revoked role");

      // An indigenous trainer reviews while her certification is live, and not once it is revoked.
      const district = await w.f.row("districts", { name: `D ${w.t}`, code: w.t.slice(-12) });
      const zone = await w.f.row("zones", { district_id: district, name: `Z ${w.t}` });
      const school = await w.f.row("schools", { zone_id: zone, name: `S ${w.t}`, code: `s${w.t.slice(-11)}` });
      const indigenous = await member("indigenous");
      const teacher = await w.f.row("teachers", { school_id: school, full_name: `Dolkar ${w.t}`, user_id: indigenous.id });
      const cert = await w.f.row("certifications", { user_id: indigenous.id, teacher_id: teacher, kind: "indigenous_trainer", certified_on: day(-100) });
      await w.role(indigenous.id, w.c1, { staff_role: "indigenous_trainer", certification_id: cert });
      assert.ok((await queueIds(indigenous)).has(sent.approvalId), "a certified indigenous trainer reviews");
      await c.query(`UPDATE certifications SET revoked_at = now(), revoke_reason = 't' WHERE id = $1`, [cert]);
      await refused(indigenous, "a revoked certification");

      // The trainer saw it on her page; the role is revoked before she posts.
      assert.ok((await queueIds(w.trainer)).has(sent.approvalId));
      await c.query(`UPDATE programme_staff SET revoked_at = now(), revoke_reason = 'moved' WHERE id = $1`, [w.trainerRole]);
      await refused(w.trainer, "revoked between the page and the post");
      assert.equal((await c.query(`SELECT status FROM approvals WHERE id = $1`, [sent.approvalId])).rows[0].status, "pending");
    } finally {
      await w.cleanup();
    }
  });
});

test("before the cap: 205 newer attempts out of her scope do not push hers out of her queue", { skip }, async () => {
  const { listApprovals } = await engine();
  await withClient(async (c) => {
    const w = await reviewWorld(c, tag("rv-cap"));
    try {
      const hers = await w.attempt(w.dolma);
      const pemaEnrolment = (await c.query(`SELECT e.id FROM programme_enrolments e JOIN ascend_participants a ON a.id = e.ascend_participant_id WHERE a.user_id = $1`, [w.pema.id])).rows[0].id;
      // Inside a transaction that is rolled back: no other file's queue ever sees the 205.
      const rolledBack = new Error("rolled back");
      await assert.rejects(
        appDb().transaction(async (tx) => {
          await tx.execute(sql`
            WITH tasks AS (
              INSERT INTO assignments (programme_id, cohort_id, title)
              SELECT ${w.programme}, ${w.c2}, 'Cap ' || g FROM generate_series(1, 205) g RETURNING id
            ), attempts AS (
              INSERT INTO assignment_submissions (assignment_id, programme_id, enrolment_id, status, body, submitted_at)
              SELECT id, ${w.programme}, ${pemaEnrolment}, 'submitted', 'x', now() FROM tasks RETURNING id
            )
            INSERT INTO approvals (item_type, item_id, submitted_by_user_id, submitted_at)
            SELECT 'assignment_submission', id, ${w.pema.id}, now() + interval '1 minute' FROM attempts`);
          const admin = new Set((await listApprovals(tx as never, w.admin, { itemType: "assignment_submission" })).map((e) => e.id));
          assert.equal(admin.has(hers.approvalId), false, "behind 200 newer requests in an unscoped queue");
          const mine = await listApprovals(tx as never, w.trainer);
          assert.ok(mine.some((e) => e.id === hers.approvalId), "her queue still lists it");
          assert.ok(mine.every((e) => e.submittedByUserId !== w.pema.id), "and none of C2's");
          throw rolledBack;
        }),
        (err) => err === rolledBack,
      );
    } finally {
      await w.cleanup();
    }
  });
});

test("a revoke and a decision serialise: a revoke that came first refuses the decision; a decision that came first holds the revoke", { skip }, async () => {
  const { decideApproval } = await engine();
  await withClient(async (c) => {
    const w = await reviewWorld(c, tag("rv-race"));
    const [other, third] = [new Client({ connectionString: DATABASE_URL }), new Client({ connectionString: DATABASE_URL })];
    await other.connect();
    await third.connect();
    try {
      const db = appDb();
      const pid = async (k: Client) => (await k.query(`SELECT pg_backend_pid() AS p`)).rows[0].p as number;
      /** Wait until `query` finds a backend waiting on a lock (pg_blocking_pids). */
      const waitFor = async (query: string, param: number) => {
        for (let i = 0; i < 100; i++) {
          if ((await c.query(query, [param])).rows[0].n > 0) return;
          await new Promise((r) => setTimeout(r, 50));
        }
        assert.fail("nothing ever waited");
      };
      /** Some backend waits on a lock that `holder` holds. */
      const blockedBy = (holder: number) => waitFor(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`, holder);
      /** The backend `waiter` waits on someone's lock. */
      const waiting = (waiter: number) => waitFor(`SELECT cardinality(pg_blocking_pids($1)) AS n`, waiter);

      // The revoke comes first and is still open: the decision waits for it, then reads it and is refused.
      const first = await w.attempt(w.dolma);
      await other.query("BEGIN");
      await other.query(`UPDATE programme_staff SET revoked_at = now(), revoke_reason = 'race' WHERE id = $1`, [w.trainerRole]);
      const late = decideApproval(db, { approvalId: first.approvalId, decision: "approved", actor: w.trainer });
      await blockedBy(await pid(other));
      await other.query("COMMIT");
      assert.deepEqual(await late, { ok: false, error: "not_allowed" });
      assert.equal((await c.query(`SELECT status FROM approvals WHERE id = $1`, [first.approvalId])).rows[0].status, "pending");

      // The decision comes first: it holds her role FOR SHARE, so the revoke waits until it commits.
      const role = await w.role(w.trainer.id, w.c1);
      await other.query("BEGIN");
      await other.query(`SELECT 1 FROM approvals WHERE id = $1 FOR UPDATE`, [first.approvalId]); // holds the decision at its write
      const early = decideApproval(db, { approvalId: first.approvalId, decision: "approved", actor: w.trainer });
      await blockedBy(await pid(other));
      const thirdPid = await pid(third);
      const revoke = third.query(`UPDATE programme_staff SET revoked_at = now(), revoke_reason = 'race' WHERE id = $1`, [role]);
      await waiting(thirdPid); // the revoke waits on the decision's FOR SHARE
      await other.query("COMMIT");
      assert.deepEqual(await early, { ok: true, approvalId: first.approvalId });
      await revoke;
      const after = (await c.query(`SELECT status, decided_by_user_id FROM approvals WHERE id = $1`, [first.approvalId])).rows[0];
      assert.deepEqual(after, { status: "approved", decided_by_user_id: w.trainer.id });
      assert.notEqual((await c.query(`SELECT revoked_at FROM programme_staff WHERE id = $1`, [role])).rows[0].revoked_at, null);
    } finally {
      await other.end().catch(() => {});
      await third.end().catch(() => {});
      await w.cleanup();
    }
  });
});
