// The tracking line of each participant (Cycle 1, P7f): the list of the ASCEND
// monitoring page and its CSV say the same numbers, and both are compared with
// a count made by hand here. And the build stamp. Invented people only.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { stubSupabaseServer, render, withAppRouter, decodeEntities, openingTags, attr } from "./_ui.js";
import { closeAppDb, signIn, outcome } from "./_server-actions.js";
import { needsDatabase, withClient } from "./_harness.js";
import { appDb } from "./_review-world.js";
import { ASCEND, workbookWorld, type Person } from "./_workbook-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const Papa = createRequire(new URL("../../apps/web/package.json", import.meta.url))("papaparse") as {
  parse<T>(text: string, o: object): { data: T[] };
};
const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

test("the tracking line of the page and of the file, against a count by hand", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "track");
    x.f.defer(`DELETE FROM audit_log WHERE user_id = $1`, [x.admin]);
    try {
      const db = await appDb();
      const cohort = await x.newCohort("track");
      const elsewhere = await x.newCohort("else");
      const [a, b, gone] = [await x.person("alfa", { cohortId: cohort }), await x.person("bravo", { cohortId: cohort }), await x.person("gone", { cohortId: cohort })];
      await c.query(`UPDATE users SET last_seen_at = now() WHERE id = $1`, [a.user]);
      await c.query(`UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date WHERE id = $1`, [gone.enrolment]);

      // Sessions: three held, one cancelled after A was marked, one cancelled in another cohort.
      let seq = 0;
      const session = async (cohortId: string) => {
        const id = await x.f.row("rtt_sessions", { programme_id: ASCEND, cohort_id: cohortId, sequence: ++seq, title: `S${seq} ${x.t}`, type: "in_person", scheduled_at: new Date(Date.now() - 86_400_000) });
        x.f.defer(`DELETE FROM rtt_attendance WHERE rtt_session_id = $1`, [id]);
        return id;
      };
      const [s1, s2, s3, s4, s5] = [await session(cohort), await session(cohort), await session(cohort), await session(cohort), await session(elsewhere)];
      const mark = (s: string, p: Person, status: string) => c.query(`INSERT INTO rtt_attendance (rtt_session_id, enrolment_id, status) VALUES ($1, $2, $3)`, [s, p.enrolment, status]);
      await mark(s1, a, "present");
      await mark(s2, a, "late");
      await mark(s3, a, "excused");
      await mark(s4, a, "present");
      await mark(s1, b, "absent");
      await c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = ANY($1)`, [[s4, s5]]);

      // Three released tasks: A did one on paper and one here, which a trainer reviewed; one is open.
      const [w1, w2] = [await x.workbook("submit", { cohort }), await x.workbook("submit", { cohort })];
      await x.workbook("submit", { cohort });
      const { confirmPaper } = await import("../../apps/web/src/lib/workbook/release.ts");
      assert.deepEqual(await confirmPaper(db, { id: x.admin, role: "programme_admin" }, { enrolmentId: a.enrolment, activityIds: [w1.activity] }), { ok: true, changed: 1 });
      await x.consent(a, "verified");
      const attempt = await x.draft(a, w2);
      await x.submit(a, attempt);
      const trainer = await x.f.user("member", "tracktrainer");
      await x.f.row("programme_staff", { programme_id: ASCEND, cohort_id: cohort, user_id: trainer, staff_role: "trainer", reviews_submissions: true });
      x.f.defer(`DELETE FROM notifications WHERE user_id = $1`, [a.user]);
      const { recordReview } = await import("../../apps/web/src/lib/workbook/review.ts");
      assert.deepEqual(await recordReview(db, { id: trainer }, { enrolmentId: a.enrolment, activityId: w2.activity, submissionId: attempt }), { ok: true });

      // Two ASCEND quizzes and one of another programme. A: failed then passed the first, failed the second.
      const other = await x.f.row("programmes", { code: `Q${x.t.slice(-20)}`, name: `OTHER ${x.t}`, workflow: "tracking" });
      const quiz = async (name: string, programme: string) => {
        const id = await x.f.row("quizzes", { slug: `${name}-${x.t}`.slice(-60), title: `${name} ${x.t}`, programme_id: programme, pass_threshold: 60, active: false });
        x.f.defer(`DELETE FROM quiz_submissions WHERE quiz_id = $1`, [id]);
        return id;
      };
      const [q1, q2, q3] = [await quiz("one", ASCEND), await quiz("two", ASCEND), await quiz("three", other)];
      for (const [q, score] of [[q1, 20], [q1, 90], [q2, 0], [q3, 100]] as const) {
        await c.query(`INSERT INTO quiz_submissions (quiz_id, user_id, score, passed) VALUES ($1, $2, $3, $4)`, [q, a.user, score, score >= 60]);
      }

      /** login, attendance present/late/absent/excused/cancelled, tasks done/assigned, reviewed, quiz taken/passed. */
      const byHand = new Map([
        [a.enrolment, ["yes", "1,1,0,1,1", "2/3", "1", "2,1"]],
        [b.enrolment, ["no", "0,0,1,0,1", "0/3", "0", "0,0"]],
        [gone.enrolment, ["no", "0,0,0,0,1", "", "", "0,0"]],
      ]);

      signIn({ id: x.admin, role: "programme_admin" });
      const { default: Page } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/mel/page.tsx");
      const shown = await outcome(async () => render(withAppRouter(await Page({ searchParams: Promise.resolve({ cohort }) }))));
      const html = String((shown as { value: unknown }).value);
      for (const [enrolment, expected] of byHand) {
        const row = html.match(new RegExp(`<tr[^>]*data-enrolment-id="${enrolment}"[\\s\\S]*?</tr>`))![0];
        const cells = openingTags(row, "td");
        const of = (name: string) => cells.map((tag) => attr(tag, name)).find((v) => v !== null && v !== undefined) ?? "";
        assert.deepEqual([of("data-login"), of("data-attendance"), of("data-tasks"), of("data-reviewed"), of("data-quiz")], expected, enrolment);
      }
      const page = decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " "));
      assert.match(page, /how an excused absence counts/);
      assert.match(page, /Present 1, late 1, absent 0, excused 1, cancelled sessions 1/);

      const { GET } = await import("../../apps/web/src/app/api/admin/programmes/mel/export/route.ts");
      const res = await GET(new Request(`http://x/api/admin/programmes/mel/export?set=tracking&cohort=${cohort}`));
      const file = Papa.parse<Record<string, string>>((await res.text()).replace(/^﻿/, ""), { header: true, skipEmptyLines: true }).data;
      assert.equal(file.length, 3);
      for (const r of file) {
        const line = [
          r.login_used,
          [r.attendance_present, r.attendance_late, r.attendance_absent, r.attendance_excused, r.sessions_cancelled].join(","),
          r.tasks_assigned === "" ? "" : `${r.tasks_done}/${r.tasks_assigned}`,
          r.tasks_reviewed,
          [r.quizzes_taken, r.quizzes_passed].join(","),
        ];
        assert.deepEqual(line, byHand.get(r.participant_ref!), r.participant_name);
      }
    } finally {
      signIn(null);
      await x.finish();
    }
  });
});

test("the build stamp: administrators see the commit, the public health page does not, and the build passes it", { skip }, async () => {
  const before = process.env.BUILD_COMMIT;
  process.env.BUILD_COMMIT = "0a1b2c3d4e5f-dirty";
  try {
    await withClient(async (c) => {
      const x = await workbookWorld(c, "stamp");
      try {
        signIn({ id: x.admin, role: "programme_admin" });
        const { default: Page } = await import("../../apps/web/src/app/(authenticated)/admin/page.tsx");
        const shown = await outcome(async () => render(withAppRouter(await Page())));
        assert.match(String((shown as { value: unknown }).value), /data-build="0a1b2c3d4e5f-dirty"/);
      } finally {
        signIn(null);
        await x.finish();
      }
    });
    const { GET } = await import("../../apps/web/src/app/api/health/route.ts");
    assert.ok(!(await (await GET()).text()).includes("0a1b2c3d4e5f"));
  } finally {
    process.env.BUILD_COMMIT = before;
    if (before === undefined) delete process.env.BUILD_COMMIT;
  }
  assert.match(read("docker/app.Dockerfile"), /FROM node:\$\{NODE_VERSION\} AS runner[\s\S]*ARG BUILD_COMMIT[\s\S]*ENV BUILD_COMMIT=\$BUILD_COMMIT/);
  const compose = read("docker-compose.yml");
  assert.match(compose, /args:\s*\n\s*BUILD_COMMIT: \$\{BUILD_COMMIT:-\}/);
  assert.match(compose, /WORKBOOK_TRAINER_ACCESS: \$\{WORKBOOK_TRAINER_ACCESS:-off\}/);
  const deploy = read("scripts/deploy.sh");
  assert.ok(deploy.indexOf("export BUILD_COMMIT") > 0 && deploy.indexOf("export BUILD_COMMIT") < deploy.indexOf("if ! docker compose build; then"));
});
