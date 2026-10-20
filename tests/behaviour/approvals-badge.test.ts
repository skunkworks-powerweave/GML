// The Approvals menu item carries a count of the requests waiting on the
// viewer, and only for someone who decides approvals.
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
