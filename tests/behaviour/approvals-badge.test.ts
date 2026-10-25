// The Approvals menu item carries a count of the requests waiting on the
// viewer, and only for someone who decides approvals. A trainer who reviews
// submissions by her programme role alone (spec 172, AP-E) has no Approvals
// item: her count rides on the Training item.
//
// Executed: the real lib/chrome-counts.ts (loadNavCounts, which the
// authenticated layout awaits, and applyNavCounts, which the sidebar merges
// into the menu) against Postgres. ./_ui.ts replaces chrome-counts with a
// count-free stand-in for render tests, so this file uses ./_auth-harness.ts,
// which keeps it real.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closeAppDb } from "./_auth-harness.ts";
import { needsDatabase, withClient, tag } from "./_harness.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

test("the approvals badge counts what waits on an approver, and a teacher gets none", { skip }, async () => {
  const { loadNavCounts, applyNavCounts } = await import("../../apps/web/src/lib/chrome-counts.ts");
  const { pendingApprovalCount } = await import("../../apps/web/src/lib/approvals/index.ts");
  const { NAV_BY_ROLE } = await import("../../apps/web/src/config/nav.ts");
  const { createRequire } = await import("node:module");
  const { db } = createRequire(new URL("../../apps/web/package.json", import.meta.url))("@gml/db") as { db: never };
  await withClient(async (c) => {
    const t = tag("ab");
    const ids: string[] = [];
    const user = async (role: string) => {
      const id = randomUUID();
      await c.query(`INSERT INTO users (id, email, name, role) VALUES ($1, $2, $3, $4)`, [id, `${role}.${t}@example.test`, role, role]);
      ids.push(id);
      return id;
    };
    const padmin = await user("programme_admin");
    const teacher = await user("teacher");
    const mentor = await user("mentor");
    const { rows: [req] } = await c.query(
      `INSERT INTO account_requests (full_name, email, requested_role) VALUES ($1, $2, 'observer') RETURNING id`,
      [`Badge ${t}`, `badge.${t}@example.test`],
    );
    const { rows: [appr] } = await c.query(
      `INSERT INTO approvals (item_type, item_id) VALUES ('account_request', $1) RETURNING id`,
      [req.id],
    );
    try {
      const counts = await loadNavCounts(padmin, "programme_admin");
      assert.equal(typeof counts.approvals, "number", "a programme admin's menu carries the count");
      assert.ok(counts.approvals! >= 1, "including this request");
      // The same definition as the queue's: nothing is counted that /approvals would not list.
      const listed = await pendingApprovalCount(db, { id: padmin, role: "programme_admin" });
      assert.ok(Math.abs(listed - counts.approvals!) <= 5, `badge ${counts.approvals} vs queue ${listed} (other files may add requests meanwhile)`);

      assert.equal((await loadNavCounts(teacher, "teacher")).approvals, undefined, "a teacher decides nothing: no badge");
      const mentorCounts = await loadNavCounts(mentor, "mentor");
      assert.equal(typeof mentorCounts.approvals, "number", "a mentor decides teach-backs and sign-offs, so has a count");

      // Merged into the menu item the sidebar renders; no count, no badge.
      const item = (sections: ReturnType<typeof applyNavCounts>) =>
        sections.flatMap((s) => s.items as Array<{ id: string; count?: number }>).find((i) => i.id === "approvals");
      assert.equal(item(applyNavCounts(NAV_BY_ROLE.programme_admin, { approvals: 7 }))?.count, 7);
      assert.equal(item(applyNavCounts(NAV_BY_ROLE.programme_admin, {}))?.count, undefined);
    } finally {
      await c.query(`DELETE FROM approvals WHERE id = $1`, [appr.id]);
      await c.query(`DELETE FROM account_requests WHERE id = $1`, [req.id]);
      await c.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]);
    }
  });
});

test("the badge and the queue leave out a request the viewer sent herself; a request nobody sent stays", { skip }, async () => {
  const { loadNavCounts } = await import("../../apps/web/src/lib/chrome-counts.ts");
  const { listApprovals } = await import("../../apps/web/src/lib/approvals/index.ts");
  const { createRequire } = await import("node:module");
  const { db } = createRequire(new URL("../../apps/web/package.json", import.meta.url))("@gml/db") as { db: never };
  await withClient(async (c) => {
    const t = tag("abo");
    const ids: string[] = [];
    const user = async (role: string) => {
      const id = randomUUID();
      await c.query(`INSERT INTO users (id, email, name, role) VALUES ($1, $2, $3, $4)`, [id, `${role}.${t}@example.test`, role, role]);
      ids.push(id);
      return id;
    };
    const padmin = await user("programme_admin");
    const sadmin = await user("super_admin");
    // Two account requests: one sent by padmin herself, one nobody sent (the public form).
    const approvalFor = async (name: string, submittedBy: string | null) => {
      const { rows: [req] } = await c.query(
        `INSERT INTO account_requests (full_name, email, requested_role) VALUES ($1, $2, 'observer') RETURNING id`,
        [`${name} ${t}`, `${name}.${t}@example.test`],
      );
      const { rows: [appr] } = await c.query(
        `INSERT INTO approvals (item_type, item_id, submitted_by_user_id) VALUES ('account_request', $1, $2) RETURNING id`,
        [req.id, submittedBy],
      );
      return { request: req.id as string, approval: appr.id as string };
    };
    const own = await approvalFor("own", padmin);
    const open = await approvalFor("open", null);
    try {
      const listed = async (id: string, role: string) =>
        new Set((await listApprovals(db, { id, role: role as never }, { limit: 1000 })).map((e) => e.id));
      const mine = await listed(padmin, "programme_admin");
      assert.equal(mine.has(own.approval), false, "the queue does not list the request she sent");
      assert.equal(mine.has(open.approval), true, "a request with no submitter is hers to decide");
      const theirs = await listed(sadmin, "super_admin");
      assert.equal(theirs.has(own.approval), true, "another approver still sees it");
      assert.equal(theirs.has(open.approval), true);

      // The badge is the queue's count: one less for her than for the other
      // approver. Other files add and remove requests meanwhile, so read both
      // again until two readings in a row agree, and only then judge the gap.
      let gap = NaN;
      let settled = false;
      for (let i = 0; i < 10 && !settled; i++) {
        const [a, p] = [(await loadNavCounts(sadmin, "super_admin")).approvals!, (await loadNavCounts(padmin, "programme_admin")).approvals!];
        settled = a - p === gap;
        gap = a - p;
      }
      assert.ok(settled, "the two counts never settled");
      assert.equal(gap, 1, "her badge does not count the request she sent");
    } finally {
      await c.query(`DELETE FROM approvals WHERE id = ANY($1::uuid[])`, [[own.approval, open.approval]]);
      await c.query(`DELETE FROM account_requests WHERE id = ANY($1::uuid[])`, [[own.request, open.request]]);
      await c.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]);
    }
  });
});

test("a trainer who reviews (a member login) gets her count as reviews on the Training item, not approvals; a revoke takes it away", { skip }, async () => {
  const { loadNavCounts, applyNavCounts } = await import("../../apps/web/src/lib/chrome-counts.ts");
  await withClient(async (c) => {
    const t = tag("abr");
    const one = async (q: string, params: unknown[]) => (await c.query(q, params)).rows[0].id as string;
    const user = (label: string, role: string) =>
      one(`INSERT INTO users (id, email, name, role) VALUES ($1, $2, $3, $4) RETURNING id`, [randomUUID(), `${label}.${t}@example.test`, label, role]);
    const trainer = await user("trainer", "member");
    const learner = await user("learner", "member");
    const programme = await one(`INSERT INTO programmes (code, name, workflow) VALUES ($1, $2, 'tracking') RETURNING id`, [`B${t.slice(-22)}`, `Badge ${t}`]);
    try {
      const cohort = await one(`INSERT INTO cohorts (programme_id, code, label) VALUES ($1, 'C1', $2) RETURNING id`, [programme, `C1 ${t}`]);
      const person = await one(`INSERT INTO ascend_participants (full_name, institution_kind, user_id) VALUES ($1, 'na', $2) RETURNING id`, [`Learner ${t}`, learner]);
      const enrolment = await one(`INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id) VALUES ($1, $2, $3) RETURNING id`, [programme, cohort, person]);
      const task = await one(`INSERT INTO assignments (programme_id, cohort_id, title) VALUES ($1, $2, $3) RETURNING id`, [programme, cohort, `Task ${t}`]);
      const attempt = await one(
        `INSERT INTO assignment_submissions (assignment_id, programme_id, enrolment_id, status, body, submitted_at, submitted_by_user_id) VALUES ($1, $2, $3, 'submitted', 'x', now(), $4) RETURNING id`,
        [task, programme, enrolment, learner],
      );
      await c.query(`INSERT INTO approvals (item_type, item_id, submitted_by_user_id) VALUES ('assignment_submission', $1, $2)`, [attempt, learner]);
      const role = await one(
        `INSERT INTO programme_staff (user_id, programme_id, cohort_id, staff_role, reviews_submissions) VALUES ($1, $2, $3, 'trainer', true) RETURNING id`,
        [trainer, programme, cohort],
      );

      const counts = await loadNavCounts(trainer, "member");
      assert.equal(counts.reviews, 1, "the attempt of her cohort waits on her");
      assert.equal(counts.approvals, undefined, "a member has no Approvals item");
      const training = applyNavCounts([{ section: "main", items: [{ id: "training" }, { id: "approvals" }] }], counts)[0]!.items as Array<{ id: string; count?: number }>;
      assert.deepEqual(training, [{ id: "training", count: 1 }, { id: "approvals" }]);
      assert.equal((await loadNavCounts(learner, "member")).reviews, undefined, "the participant decides nothing");

      await c.query(`UPDATE programme_staff SET revoked_at = now(), revoke_reason = 't' WHERE id = $1`, [role]);
      assert.equal((await loadNavCounts(trainer, "member")).reviews, undefined, "revoked: no badge on the next request");
    } finally {
      await c.query(`SET session_replication_role = replica`);
      try {
        await c.query(`DELETE FROM approvals WHERE item_id IN (SELECT id FROM assignment_submissions WHERE programme_id = $1)`, [programme]);
        await c.query(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [[trainer, learner]]);
        for (const table of ["assignment_submissions", "assignments", "programme_staff", "programme_enrolments", "cohorts"]) {
          await c.query(`DELETE FROM ${table} WHERE programme_id = $1`, [programme]);
        }
        await c.query(`DELETE FROM ascend_participants WHERE user_id = $1`, [learner]);
        await c.query(`DELETE FROM programmes WHERE id = $1`, [programme]);
        await c.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[trainer, learner]]);
      } finally {
        await c.query(`SET session_replication_role = origin`);
      }
    }
  });
});
