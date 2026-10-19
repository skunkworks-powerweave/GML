// The assignments data table (spec 172, AS-10/AS-11): admins set tasks for a
// programme or one of its cohorts; the cohort and phase must be that
// programme's, said in words; a task someone attempted is kept.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, form, redirectOf } from "./_admin-fixture.js";
import { closeAppDb, signIn } from "./_server-actions.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const RTT = "00000000-0000-0000-0000-000000000101";
const ASCEND = "00000000-0000-0000-0000-000000000102";
const actions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
type State = { ok?: boolean; error?: string; fieldErrors?: Record<string, string> };
const create = async (values: Record<string, string>): Promise<State> =>
  (await (await actions()).createRowAction(undefined, form({ entitySlug: "assignments", ...values }))) as State;

test("admins set a task; another programme's cohort or phase is refused in words; an attempted task is kept", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("asg-admin");
    const f = fixture(c, t);
    try {
      const admin = await f.user("programme_admin", "pa");
      signIn({ id: admin, role: "programme_admin" });
      const cohort = await f.row("cohorts", { programme_id: ASCEND, code: `a${t.slice(-6)}`, label: `ASCEND ${t}` });
      const rttPhase = (await c.query(`SELECT id FROM phases WHERE programme_id = $1 LIMIT 1`, [RTT])).rows[0]?.id as string | undefined;
      const title = `Leadership plan ${t}`;
      f.defer(`DELETE FROM assignments WHERE title LIKE $1`, [`%${t}%`]);

      const wrongCohort = await create({ programmeId: RTT, cohortId: cohort, title: `x ${t}`, kind: "assignment" });
      assert.match(wrongCohort.fieldErrors?.cohortId ?? "", /belongs to/, JSON.stringify(wrongCohort));
      if (rttPhase) {
        const wrongPhase = await create({ programmeId: ASCEND, phaseId: rttPhase, title: `y ${t}`, kind: "assignment" });
        assert.match(wrongPhase.fieldErrors?.phaseId ?? "", /phase of the task's programme/, JSON.stringify(wrongPhase));
      }
      const ok = await create({ programmeId: ASCEND, cohortId: cohort, title, kind: "capstone", requiredForCompletion: "true" });
      assert.ok(ok.ok, JSON.stringify(ok));
      const [task] = (await c.query(`SELECT id, created_by_user_id, kind, required_for_completion FROM assignments WHERE title = $1`, [title])).rows;
      assert.deepEqual([task.created_by_user_id, task.kind, task.required_for_completion], [admin, "capstone", true]);

      const participant = await f.row("ascend_participants", { full_name: `Dolma ${t}`, institution_kind: "na" });
      const enrolment = await f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohort, ascend_participant_id: participant });
      await f.row("assignment_submissions", { assignment_id: task.id, programme_id: ASCEND, enrolment_id: enrolment, attempt: 1 });
      const location = await redirectOf((await actions()).deleteRowAction(form({ entitySlug: "assignments", rowId: task.id })));
      assert.ok(location && /error/.test(location), `refused: ${location}`);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM assignments WHERE id = $1`, [task.id])).rows[0].n, 1, "kept");
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

test("DB-1: an admin cannot move a task to a cohort that leaves an attempt at it by another cohort; the refusal is in words and nothing is stranded", { skip }, async () => {
  const { loadMessages } = await import("../../apps/web/src/i18n/config.ts");
  await withClient(async (c) => {
    const t = tag("asg-regroup");
    const f = fixture(c, t);
    try {
      const admin = await f.user("programme_admin", "pa");
      signIn({ id: admin, role: "programme_admin" });
      const cohort = (code: string) => f.row("cohorts", { programme_id: ASCEND, code: `${code}${t.slice(-6)}`, label: `${code} ${t}` });
      const [c1, c2] = [await cohort("a"), await cohort("b")];
      const task = await f.row("assignments", { programme_id: ASCEND, cohort_id: c1, title: `Plan ${t}` });
      const open = await f.row("assignments", { programme_id: ASCEND, cohort_id: null, title: `Open ${t}` });
      const empty = await f.row("assignments", { programme_id: ASCEND, cohort_id: c1, title: `Unattempted ${t}` });
      const dolma = await f.row("programme_enrolments", {
        programme_id: ASCEND,
        cohort_id: c1,
        ascend_participant_id: await f.row("ascend_participants", { full_name: `Dolma ${t}`, institution_kind: "na" }),
      });
      await f.row("assignment_submissions", { assignment_id: task, programme_id: ASCEND, enrolment_id: dolma, attempt: 1 });
      await f.row("assignment_submissions", { assignment_id: open, programme_id: ASCEND, enrolment_id: dolma, attempt: 1 });

      const grid = await actions();
      const regroup = async (id: string, title: string, cohortId: string | null) =>
        (await grid.updateRowAction(undefined, form({ entitySlug: "assignments", rowId: id, programmeId: ASCEND, cohortId: cohortId ?? "", title, kind: "assignment", requiresReview: "true", active: "true" }))) as State;
      const cohortOf = async (id: string) => (await c.query(`SELECT cohort_id FROM assignments WHERE id = $1`, [id])).rows[0].cohort_id as string | null;
      /** Attempts at a task of a cohort their enrolment is not in: what the participant's list and her completion silently drop. */
      const stranded = async () =>
        (await c.query(
          `SELECT count(*)::int AS n FROM assignment_submissions b JOIN assignments a ON a.id = b.assignment_id JOIN programme_enrolments e ON e.id = b.enrolment_id
            WHERE e.id = $1 AND a.cohort_id IS NOT NULL AND a.cohort_id <> e.cohort_id`,
          [dolma],
        )).rows[0].n as number;

      // Dolma has attempted both tasks (one is open to all cohorts): neither may move to the other cohort.
      const words = (loadMessages("en").adminData as unknown as { dbError: Record<string, string> }).dbError.assignmentHasOtherCohorts!;
      for (const [id, title] of [[task, `Plan ${t}`], [open, `Open ${t}`]] as const) {
        const refused = await regroup(id, title, c2);
        assert.equal(refused.ok, false, title);
        assert.equal(refused.error, words, `${title}: said in words, no constraint name`);
        assert.ok(words.length > 0 && !/assignment_submission_rules/.test(words));
      }
      assert.equal(await cohortOf(task), c1, "the refused change changed nothing");
      assert.equal(await cohortOf(open), null);
      assert.equal(await stranded(), 0);

      // Her own cohort, no cohort at all, and a task nobody attempted are all fine.
      assert.ok((await regroup(open, `Open ${t}`, c1)).ok, "to the cohort every attempt is in");
      assert.ok((await regroup(task, `Plan ${t}`, null)).ok, "opened to all cohorts");
      assert.ok((await regroup(empty, `Unattempted ${t}`, c2)).ok, "a task nobody attempted moves freely");
      assert.equal(await cohortOf(empty), c2);
      assert.equal(await stranded(), 0);
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});
