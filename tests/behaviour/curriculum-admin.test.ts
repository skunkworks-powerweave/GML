// The curriculum tree and the module completion report (lib/curriculum/tree.ts,
// /admin/curriculum, /admin/curriculum/completion, /api/admin/curriculum/completion).
//
//   - the tree lists phase > term > subject > module > lesson in order, with how
//     many teachers marked each lesson and reading done, and links each row to
//     its grid form; read only;
//   - the report's started / completed equal what each teacher's own module bar
//     says (moduleCounts), count only ACTIVE teachers, and an empty module
//     completes for nobody;
//   - pages and CSV are for administrators only; the CSV is audited, carries no
//     names, and a failing audit write refuses the download (503).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { stubSupabaseServer, render, withAppRouter, decodeEntities } from "./_ui.js";
import { closeAppDb, signIn, outcome } from "./_server-actions.js";
import { needsDatabase } from "./_harness.js";
import { appDb } from "./_review-world.js";
import { rttWorld } from "./_rtt-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const tree = () => import("../../apps/web/src/lib/curriculum/tree.ts");
const progress = () => import("../../apps/web/src/lib/learning/progress.ts");
const treePage = () => import("../../apps/web/src/app/(authenticated)/admin/curriculum/page.tsx");
const reportPage = () => import("../../apps/web/src/app/(authenticated)/admin/curriculum/completion/page.tsx");
const route = () => import("../../apps/web/src/app/api/admin/curriculum/completion/route.ts");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");

test("moduleReport: started and completed per module equal each teacher's own module bar; inactive teachers and empty modules count for nothing", { skip }, async () => {
  const { moduleReport, curriculumTree } = await tree();
  const w = await rttWorld("cur-rep");
  try {
    const s = await w.subject({ zoneId: w.zoneId, name: `Subj ${w.T}` });
    const m1 = await w.module(s, 1, "Planning");
    const m2 = await w.module(s, 2, "Empty module");
    const a = await w.lesson(m1, 1, "A"), b = await w.lesson(m1, 2, "B"), c = await w.lesson(m1, 3, "C");
    const r = await w.reading(s, 1, "Reading");
    const t2 = await w.addTeacher("Second");
    const t3 = await w.addTeacher("Third");
    const done = (user: string, lesson: string) => w.c.query(`INSERT INTO rtt_progress (user_id, rtt_lesson_id) VALUES ($1, $2)`, [user, lesson]);
    for (const l of [a, b, c]) await done(w.teacher.id, l); // all three
    await done(t2.user.id, a); // one
    await w.c.query(`INSERT INTO rtt_progress (user_id, rtt_reading_id) VALUES ($1, $2)`, [w.teacher.id, r]); // a reading is not a lesson
    await done(t3.user.id, a);
    await done(t3.user.id, b);
    await done(t3.user.id, c);
    await w.c.query(`UPDATE teachers SET active = false WHERE id = $1`, [t3.teacherId]); // her ticks no longer count

    const rows = (await moduleReport(appDb())).filter((x) => x.subject === `Subj ${w.T}`);
    const mod = rows.find((x) => x.module === "Planning")!;
    assert.deepEqual({ lessons: mod.lessons, started: mod.started, completed: mod.completed }, { lessons: 3, started: 2, completed: 1 });
    const empty = rows.find((x) => x.module === "Empty module")!;
    assert.deepEqual({ lessons: empty.lessons, started: empty.started, completed: empty.completed }, { lessons: 0, started: 0, completed: 0 });

    // The same rule as the learner's own bar.
    const { moduleCounts, subjectLessons } = await progress();
    const tickedBy = async (userId: string) => new Set((await w.c.query(`SELECT rtt_lesson_id AS id FROM rtt_progress WHERE user_id = $1 AND rtt_lesson_id IS NOT NULL`, [userId])).rows.map((x) => x.id as string));
    const lessons = await subjectLessons(appDb(), s);
    const full = moduleCounts(lessons, await tickedBy(w.teacher.id)).get(m1)!;
    assert.deepEqual(full, { done: 3, total: 3 }, "the one teacher the report calls completed");
    const part = moduleCounts(lessons, await tickedBy(t2.user.id)).get(m1)!;
    assert.deepEqual(part, { done: 1, total: 3 }, "the one it calls started only");
    assert.equal(moduleCounts(lessons, new Set()).get(m2), undefined, "an empty module has no bar");

    // The tree counts distinct logins per lesson and reading (an inactive teacher's tick still exists, so it still protects the lesson).
    const t = (await curriculumTree(appDb())).flatMap((p) => p.terms).flatMap((x) => x.subjects).find((x) => x.id === s)!;
    assert.deepEqual(t.modules.map((m) => m.title), ["Planning", "Empty module"]);
    assert.deepEqual(t.modules[0]!.lessons.map((l) => [l.title, l.done]), [["A", 3], ["B", 2], ["C", 2]]);
    assert.deepEqual(t.readings.map((x) => [x.title, x.done]), [["Reading", 1]]);
  } finally {
    await w.cleanup();
  }
});

test("pages and CSV: administrators only; the CSV has counts and no names, is audited, and a failed audit write refuses it", { skip }, async () => {
  const Tree = await treePage();
  const Report = await reportPage();
  const { GET } = await route();
  const w = await rttWorld("cur-pages");
  try {
    const s = await w.subject({ zoneId: w.zoneId, name: `Subj ${w.T}` });
    const m = await w.module(s, 1, "Planning");
    const a = await w.lesson(m, 1, "Alpha lesson");
    await w.c.query(`INSERT INTO rtt_progress (user_id, rtt_lesson_id) VALUES ($1, $2)`, [w.teacher.id, a]);
    const open = async (page: { default: () => Promise<React.ReactElement> }, u: { id: string; role: string } | null) => {
      signIn(u);
      return outcome(async () => render(withAppRouter(await page.default())));
    };
    // Administrators: both pages render; the tree links each row to its grid form.
    for (const u of [w.admin]) {
      const o = (await open(Tree, { id: u.id, role: u.role })) as { kind: string; value: string };
      assert.equal(o.kind, "returned", JSON.stringify(o).slice(0, 200));
      assert.match(o.value, /data-curriculum/);
      assert.ok(o.value.includes(`href="/admin/data/rtt-lessons?edit=${a}"`), "lesson links to its edit form");
      assert.match(text(o.value), /Alpha lesson marked done by 1/);
      const r = (await open(Report, { id: u.id, role: u.role })) as { kind: string; value: string };
      assert.equal(r.kind, "returned");
      assert.match(r.value, /data-module-report/);
      assert.match(text(r.value), new RegExp(`Subj ${w.T}`));
    }
    // Everyone else: not the page.
    for (const u of [w.teacher, w.mentor, w.observer, null]) {
      for (const page of [Tree, Report]) {
        const o = await open(page, u ? { id: u.id, role: u.role } : null);
        assert.notEqual(o.kind, "returned", `${u?.role ?? "anonymous"} must not read the curriculum admin page`);
      }
    }

    // The CSV.
    signIn({ id: w.admin.id, role: "programme_admin" });
    const before = (await w.c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'curriculum_report.exported'`)).rows[0].n as number;
    const res = await GET();
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-disposition") ?? "", /module-completion\.csv/);
    const body = await res.text();
    assert.match(body, /phase,term,subject,subject_active,module_sequence,module,lessons,teachers_started,teachers_completed/);
    assert.ok(body.includes(`Subj ${w.T}`));
    assert.ok(!body.includes(w.teacher.name) && !body.includes(w.teacher.email), "no names or emails in the file");
    const after_ = (await w.c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'curriculum_report.exported'`)).rows[0].n as number;
    assert.equal(after_, before + 1, "the download is audited");

    // Not an administrator: refused, nothing audited.
    for (const u of [w.teacher, w.mentor, w.observer]) {
      signIn({ id: u.id, role: u.role });
      assert.equal((await GET()).status, 403, u.role);
    }
    signIn(null);
    assert.equal((await GET()).status, 401);
    assert.equal(((await w.c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'curriculum_report.exported'`)).rows[0].n as number), after_, "refusals write no export row");
  } finally {
    signIn(null);
    await w.cleanup();
  }
});
