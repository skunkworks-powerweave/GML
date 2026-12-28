// One cohort, four places (spec 174, WP 9.1): the administrator's figures and
// CSV, the participant's own page, My record, and what her phone gets. Every
// person and activity of the cohort that tests count by hand, compared one by one.

import { appProvider, closeAppDb, phone, resetRequest, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { needsDatabase } from "./_harness.js";
import { cohortWorld, type Built } from "./_workbook-cohort.js";
import { ASCEND, workbookWorld } from "./_workbook-world.js";

const skip = needsDatabase();
let p: AppProvider;
let x: Awaited<ReturnType<typeof workbookWorld>>;
let b: Built;
before(async () => {
  if (skip) return;
  p = await appProvider();
  x = await workbookWorld(p.pg, "wb4");
  b = await cohortWorld(x, p.pg);
  x.f.defer("DELETE FROM audit_log WHERE user_id = $1", [x.admin]);
});
after(async () => {
  if (skip) return;
  await x.finish();
  await p.close();
  await closeAppDb();
});

/** The export, as an administrator's browser gets it. */
async function csv(): Promise<Record<string, string>[]> {
  const admin = await p.account(x.admin);
  resetRequest({ "x-real-ip": "198.19.0.2" });
  const { signInWithPassword } = await import("../../apps/web/src/auth.ts");
  assert.equal((await signInWithPassword(admin.email, admin.password)).error, null);
  const { GET } = await import("../../apps/web/src/app/api/admin/programmes/workbook/export/route.ts");
  const res = await GET(new Request(`http://app.test/api/admin/programmes/workbook/export?cohort=${b.cohort}`));
  assert.equal(res.status, 200);
  const [head, ...rows] = (await res.text()).replace(/^\uFEFF/, "").trim().split(/\r\n/).map((l) => l.split(","));
  return rows.map((r) => Object.fromEntries(head!.map((k, i) => [k, r[i]!])));
}

/**
 * What the administrator's report calls it / what she sees, for C (confirm), S (hand in), P (reviewed), F (opens later) and
 * X (stopped); then "done of required" in the report and on her page, and the lines of My record. By hand, from
 * _workbook-cohort.ts and plan E7. "-": not in that list.
 */
const EXPECTED: Record<string, string> = {
  one: "completed/done completed/submitted completed/done scheduled/not_open -/closed | 3 of 4, 3 of 4 | 3",
  two: "exempt/exempt started/ready pending_review/waiting scheduled/not_open completed/submitted | 1 of 4, 1 of 4 | 1",
  // Sent back, and she is writing again: the report counts what was sent, she sees her new draft.
  three: "not_started/not_started not_started/not_started changes_requested/ready scheduled/not_open -/closed | 0 of 4, 0 of 4 | 0",
  four: "started/in_progress not_started/not_started pending_review/waiting scheduled/not_open -/closed | 0 of 4, 0 of 4 | 0",
  // Her programme is over: what she did not do is closed to her. F opened after that and is not hers.
  five: "not_started/closed completed/submitted not_started/closed -/- -/closed | 1 of 3, 1 of 3 | 1",
  // Withdrawn: in no figure, and she reads her own work.
  six: "-/- -/submitted -/- -/- -/- | 0 of 0, - | 1",
  seven: "not_started/not_started not_started/not_started rejected/rejected scheduled/not_open -/closed | 0 of 4, 0 of 4 | 0",
};

test("the same person has the same standing in the report, the CSV, her own page, My record and her phone", { skip }, async () => {
  const { db } = await import("@gml/db");
  const { progressRows, progressFilter } = await import("../../apps/web/src/lib/workbook/metrics.ts");
  const { workbookHome } = await import("../../apps/web/src/lib/workbook/state.ts");
  const { myRecord } = await import("../../apps/web/src/lib/learning/record.ts");
  const { questionReport } = await import("../../apps/web/src/lib/quizzes/report.ts");
  // A result of an assessment: in My record under its own heading, and nowhere among the workbook.
  const quiz = await x.f.row("quizzes", { slug: `four-${x.t}`, title: `ASSESSMENT ${x.t}`, programme_id: ASCEND, active: false });
  await x.f.row("quiz_submissions", { quiz_id: quiz, user_id: b.p.one!.user, score: 73, passed: true });
  const alone = (what: unknown, where: string) => assert.doesNotMatch(JSON.stringify(what), /ASSESSMENT|quiz/i, where);

  const report = await progressRows(db, progressFilter({ cohort: b.cohort }).filter);
  const file = await csv();
  alone(report, "the report");
  alone(file, "the CSV");
  const seen: Record<string, string> = {};
  for (const [name, who] of Object.entries(b.p)) {
    const mine = report.filter((r) => r.enrolmentId === who.enrolment);
    const lines = file.filter((l) => l.enrolment_ref === who.enrolment);
    assert.equal(lines.length, mine.length, `${name}: lines of the CSV`);
    const page = (await workbookHome(db, who.user)).enrolments.find((e) => e.enrolmentId === who.enrolment)!;
    const boot = (await phone.bootstrap((await p.signedIn(who.user)).accessToken)).body;
    const onPhone = boot.enrolments.find((e) => e.id === who.enrolment)!.workbook!;
    alone(page, `${name}: her page`);
    alone(onPhone, `${name}: her phone`);

    const states = [b.C, b.S, b.P, b.F, b.X].map((w) => {
      const r = mine.find((m) => m.activityId === w.activity);
      const l = lines.find((m) => m.activity_code === r?.activityCode);
      assert.equal(l?.state, r?.state, `${name}: the CSV`);
      const own = page.modules.flatMap((m) => m.activities).find((a) => a.activityId === w.activity);
      const ph = onPhone.modules.flatMap((m) => m.activities).find((a) => a.id === w.activity);
      assert.deepEqual([ph?.state, ph?.done, ph?.dueOn, ph?.required], [own?.state, own?.done, own?.dueOn, own?.required], `${name}: the phone`);
      if (r && own) assert.deepEqual([r.dueOn, r.required], [own.dueOn, own.required], `${name}: due and required`);
      return `${r?.state ?? "-"}/${own?.state ?? "-"}`;
    });
    const counts = page.modules[0]?.counts;
    assert.deepEqual(onPhone.modules[0]?.counts, counts, `${name}: the count on the phone`);
    const required = mine.filter((r) => r.required && r.state !== "exempt");

    const rec = await myRecord(db, { id: who.user, role: "member" });
    assert.deepEqual(boot.record.workbook.map((w) => w.title), rec.workbook.map((w) => w.title), `${name}: My record on the phone`);
    alone(rec.workbook, `${name}: My record, workbook`);
    assert.deepEqual(rec.assessments.map((q) => q.title), name === "one" ? [`ASSESSMENT ${x.t}`] : []);
    seen[name] = `${states.join(" ")} | ${required.filter((r) => r.state === "completed").length} of ${required.length}, ${counts ? `${counts.done} of ${counts.required}` : "-"} | ${rec.workbook.length}`;
  }
  assert.deepEqual(seen, EXPECTED);
  assert.doesNotMatch(JSON.stringify(await questionReport(db, quiz)), new RegExp(b.S.activity), "and no workbook in a quiz report");
});
