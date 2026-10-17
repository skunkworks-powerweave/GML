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
