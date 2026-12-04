// A programme whose attempts trainers review (spec 172, AP-E): committed rows,
// for tests that call the real lib/approvals and lib/programmes/review.ts.
//
// An ASCEND-like tracking programme with cohorts C1 and C2, a programme-wide
// task that needs review, one participant login in each cohort, an admin, and
// a reviewing trainer for each cohort. `role` adds more programme roles,
// `attempt` sends a participant's attempt to the queue the way her page does.
//
// Submitted attempts cannot be deleted by design, so `cleanup` runs with the
// triggers off (as tests/behaviour/assignments.test.ts does).

import { createRequire } from "node:module";
import type { Client } from "pg";
import { fixture, type Fixture } from "./_admin-fixture.js";

const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
export const appDb = () => (webRequire("@gml/db") as typeof import("@gml/db")).db;

const DAY = 86_400_000;
/** A calendar day in Asia/Kolkata, `n` days from today. */
export const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + n * DAY));

export type Who = { id: string; role: "member" | "teacher" | "programme_admin" | "super_admin" | "mentor" };

export type ReviewWorld = {
  f: Fixture;
  t: string;
  programme: string;
  c1: string;
  c2: string;
  task: string;
  admin: Who;
  /** Participant logins: dolma in C1, pema in C2. */
  dolma: Who;
  pema: Who;
  /** Reviewing trainers (the flag ticked): one for C1, one for C2; `trainerRole` is the C1 trainer's role. */
  trainer: Who;
  trainerRole: string;
  c2Trainer: Who;
  /** A programme role for `user`: a trainer of `cohort` (null: programme-wide) with the flag, unless `values` say otherwise. */
  role: (user: string, cohort: string | null, values?: Record<string, unknown>) => Promise<string>;
  /** `user`, a participant in `cohort`; returns the enrolment. */
  enrol: (user: string | null, cohort: string, name?: string) => Promise<string>;
  /** Her attempt at the task, written and sent for review: the attempt and its approval request. */
  attempt: (who: Who) => Promise<{ submissionId: string; approvalId: string }>;
  cleanup: () => Promise<void>;
};

export async function reviewWorld(c: Client, t: string): Promise<ReviewWorld> {
  const f = fixture(c, t);
  const programme = await f.row("programmes", { code: `R${t.slice(-22)}`, name: `Review ${t}`, workflow: "tracking" });
  // Run last (the fixture undoes in reverse): the rows the app wrote for this programme.
  f.defer(`DELETE FROM assignment_submissions WHERE programme_id = $1`, [programme]);
  f.defer(
    `DELETE FROM approvals WHERE item_type = 'assignment_submission' AND item_id IN (SELECT id FROM assignment_submissions WHERE programme_id = $1)`,
    [programme],
  );
  f.defer(
    `DELETE FROM notifications WHERE entity_id IN (SELECT id::text FROM assignment_submissions WHERE programme_id = $1
       UNION SELECT a.id::text FROM approvals a JOIN assignment_submissions s ON s.id = a.item_id WHERE s.programme_id = $1)`,
    [programme],
  );
  const c1 = await f.row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
  const c2 = await f.row("cohorts", { programme_id: programme, code: "C2", label: `C2 ${t}` });
  const task = await f.row("assignments", { programme_id: programme, title: `Plan ${t}` });

  const enrol = async (user: string | null, cohort: string, name = "Learner") => {
    const p = await f.row("ascend_participants", { full_name: `${name} ${t}`, institution_kind: "na", user_id: user });
    return f.row("programme_enrolments", { programme_id: programme, cohort_id: cohort, ascend_participant_id: p });
  };
  const role = (user: string, cohort: string | null, values: Record<string, unknown> = {}) =>
    f.row("programme_staff", { user_id: user, programme_id: programme, cohort_id: cohort, staff_role: "trainer", reviews_submissions: true, ...values });

  const admin: Who = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };
  const dolma: Who = { id: await f.user("member", "dolma"), role: "member" };
  const pema: Who = { id: await f.user("member", "pema"), role: "member" };
  await enrol(dolma.id, c1, "Dolma");
  await enrol(pema.id, c2, "Pema");
  const trainer: Who = { id: await f.user("member", "stanzin"), role: "member" };
  const trainerRole = await role(trainer.id, c1);
  const c2Trainer: Who = { id: await f.user("member", "iqbal"), role: "member" };
  await role(c2Trainer.id, c2);

  const attempt = async (who: Who) => {
    const { startAttempt, saveDraft } = await import("../../apps/web/src/lib/assignments.ts");
    const { submitForApproval } = await import("../../apps/web/src/lib/approvals/index.ts");
    const db = appDb();
    const started = await startAttempt(db, who, task);
    if (!started.ok) throw new Error(`startAttempt: ${started.error}`);
    await saveDraft(db, who, started.submissionId, { body: "My plan", linkUrl: null });
    const sent = await submitForApproval(db, { itemType: "assignment_submission", itemId: started.submissionId, actor: who });
    if (!sent.ok) throw new Error(`submitForApproval: ${sent.error}`);
    return { submissionId: started.submissionId, approvalId: sent.approvalId };
  };

  const cleanup = async () => {
    await c.query(`SET session_replication_role = replica`);
    try {
      await f.cleanup();
    } finally {
      await c.query(`SET session_replication_role = origin`);
    }
  };
  return { f, t, programme, c1, c2, task, admin, dolma, pema, trainer, trainerRole, c2Trainer, role, enrol, attempt, cleanup };
}
