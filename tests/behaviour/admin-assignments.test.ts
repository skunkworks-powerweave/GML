// The assignments data table (spec 172, AS-10/AS-11): admins set tasks for a
// programme or one of its cohorts; the cohort and phase must be that
// programme's, said in words; a task someone attempted is kept, and keeps its
// review rule, cohort and programme.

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

test("DB-9: the grid cannot change a task's review rule, cohort or programme once it has attempts, said in words; title, instructions, due date and active stay editable", { skip }, async () => {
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
      /** The row as the grid's edit form posts it, with `over` changed. */
      const edit = async (id: string, now: { title: string; cohortId: string }, over: Record<string, string> = {}) =>
        (await grid.updateRowAction(undefined, form({ entitySlug: "assignments", rowId: id, programmeId: ASCEND, kind: "assignment", requiresReview: "true", active: "true", ...now, ...over }))) as State;
      const stateOf = async (id: string) =>
        (await c.query(`SELECT cohort_id, programme_id, requires_review, title, active FROM assignments WHERE id = $1`, [id])).rows[0] as Record<string, unknown>;
      /** Attempts at a task of a cohort their enrolment is not in: what the participant's list and her completion silently drop. */
      const stranded = async () =>
        (await c.query(
          `SELECT count(*)::int AS n FROM assignment_submissions b JOIN assignments a ON a.id = b.assignment_id JOIN programme_enrolments e ON e.id = b.enrolment_id
            WHERE e.id = $1 AND a.cohort_id IS NOT NULL AND a.cohort_id <> e.cohort_id`,
          [dolma],
        )).rows[0].n as number;

      // Dolma has attempted both tasks (one is open to all cohorts): neither changes its cohort, review rule or programme,
      // whatever it changes to -- another cohort, none, the one everyone is in.
      const now = { [task]: { title: `Plan ${t}`, cohortId: c1 }, [open]: { title: `Open ${t}`, cohortId: "" } };
      const dbError = (loadMessages("en").adminData as unknown as { dbError: Record<string, string> }).dbError;
      const words = dbError.assignmentKeepsRules!;
      assert.ok(words.length > 0 && !/assignment_keeps_submissions/.test(words));
      const refusals: Array<[string, string, Record<string, string>]> = [
        ["the cohort, to another", task, { cohortId: c2 }],
        ["the cohort, to none", task, { cohortId: "" }],
        ["the cohort of a task open to all", open, { cohortId: c1 }],
        ["the review rule", task, { requiresReview: "false" }],
        ["the review rule of a task open to all", open, { requiresReview: "false" }],
        ["the programme", open, { programmeId: RTT }],
      ];
      for (const [what, id, over] of refusals) {
        const before = await stateOf(id);
        const refused = await edit(id, now[id]!, over);
        assert.equal(refused.ok, false, `${what}: ${JSON.stringify(refused)}`);
        assert.equal(refused.error, words, `${what}: said in words, no constraint name`);
        assert.deepEqual(await stateOf(id), before, `${what}: the refused change changed nothing`);
      }
      assert.equal(await stranded(), 0);

      // What is not the rule's business stays editable: title, instructions, due date, active (close it, then reopen).
      const renamed = await edit(task, now[task]!, { title: `Plan v2 ${t}`, instructions: "read first", dueOn: "2026-12-01", active: "false" });
      assert.ok(renamed.ok, JSON.stringify(renamed));
      assert.deepEqual(await stateOf(task), { cohort_id: c1, programme_id: ASCEND, requires_review: true, title: `Plan v2 ${t}`, active: false });
      assert.ok((await edit(task, { title: `Plan v2 ${t}`, cohortId: c1 }, { active: "true" })).ok, "reopened");

      // A task nobody attempted still takes all three.
      const free = { title: `Unattempted ${t}`, cohortId: c1 };
      assert.ok((await edit(empty, free, { cohortId: c2 })).ok, "its cohort");
      assert.ok((await edit(empty, { ...free, cohortId: c2 }, { cohortId: "", requiresReview: "false" })).ok, "its review rule and cohort");
      assert.ok((await edit(empty, free, { cohortId: "", programmeId: RTT })).ok, "its programme");
      assert.equal((await stateOf(empty)).programme_id, RTT);
      assert.equal(await stranded(), 0);
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});
