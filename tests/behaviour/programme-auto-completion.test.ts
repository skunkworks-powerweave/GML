// Programme completion in the app (spec 172, AP-J): the cohort page, its CSV
// and its actions, on real Postgres.
//
// What "met" means and the automatic completion are the database's (_post/025,
// tests/behaviour/completion-rules-sql.test.ts). Here, through the app:
//   - the cohort page shows each rule that applies to an enrolment, its
//     figures, what is still needed (by name), what an inactive rule would
//     decide, that an administrator's own enrolment waits for another
//     administrator, and her record -- in English, Hindi and Bhoti; the CSV
//     says the same figures, date and method;
//   - every administrator's write path completes her at its commit: the
//     attendance sheet, the rtt-attendance data table and its CSV, the
//     enrolment-phases data table and its CSV, and the approvals decision;
//   - an RTT cycle rule records a completion beside the open enrolment, a
//     second cycle separately, and one by hand for a teacher who does not meet
//     it, with a reason;
//   - a revocation needs a reason, is never her own, reopens the enrolment
//     (refused while she is open elsewhere), and the rule never records her
//     again; she is then completed by hand, with a reason, once;
//   - "Check completion now" completes what time passing made met;
//   - the dry run promises only what turning the rule on does (never for a
//     paused enrolment, nor one revoked under the rule), and beside an
//     inactive closing rule the CSV and the page put first the rule that holds
//     her completion.
//
// Rules of a programme or cohort of each test's own; the RTT rules belong to an
// RTT cohort of its own, so no other file's enrolment is ever under them.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import type { Client } from "pg";
import { render, withAppRouter, decodeEntities, request } from "./_ui.js";
import { signIn, outcome, form, closeAppDb } from "./_server-actions.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";
import { reviewWorld, type ReviewWorld, type Who } from "./_review-world.js";
import { assertDocumented } from "./_teaching-world.js";
import { getTranslations } from "./_stubs/next-intl-server.ts";
import { INTL_LOCALE } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const RTT = "00000000-0000-0000-0000-000000000101";
const DAY = 86_400_000;
const LOCALES = ["en", "hi", "bo"] as const;
type Locale = (typeof LOCALES)[number];
type Item = { phase: string } | { task: string } | { session: string };
type T = (key: string, values?: Record<string, unknown>) => string;

const cohortPage = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/page.tsx");
const cohortActions = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/actions.ts");
const report = () => import("../../apps/web/src/app/api/admin/programmes/cohorts/[id]/report/route.ts");
const gridActions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const gridCsv = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");

/** Today in Asia/Kolkata, the day the database records a completion on. */
const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const flat = (s: string) => s.replace(/\s+/g, " ");
/** The admin namespace in `locale`, formatted as the page formats it. */
const tr = async (locale: Locale) => (await getTranslations({ locale, namespace: "admin" })) as unknown as T;
/** A date-only value as the page shows it (cohorts/[id]/page.tsx `day`). */
const day = (iso: string, locale: Locale) =>
  new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(INTL_LOCALE[locale], { dateStyle: "medium", timeZone: "Asia/Kolkata" });

/** One enrolment's part of the cohort page. */
function enrolmentHtml(html: string, enrolment: string): string {
  const at = html.indexOf(`data-enrolment-id="${enrolment}"`);
  assert.ok(at >= 0, `enrolment ${enrolment} is not on the page`);
  const end = html.slice(at + 1).search(/data-enrolment-id="|data-section="allocation"/);
  return html.slice(at, end < 0 ? undefined : at + 1 + end);
}
/** One rule's block under one enrolment (up to the next rule's, or the enrolment's end). */
function ruleHtml(html: string, enrolment: string, rule: string): string {
  const mine = enrolmentHtml(html, enrolment);
  const at = mine.indexOf(`data-rule-id="${rule}"`);
  assert.ok(at >= 0, `rule ${rule} is not under enrolment ${enrolment}`);
  const end = mine.slice(at + 1).search(/data-rule-id="/);
  return mine.slice(at, end < 0 ? undefined : at + 1 + end);
}

/** The cohort page as `who`, in `locale`, with `sp` in its URL. */
async function view(who: Who, cohort: string, locale: Locale = "en", sp: Record<string, string> = {}): Promise<string> {
  const page = await cohortPage();
  request.locale = locale;
  signIn(who);
  try {
    const r = await outcome(async () => render(withAppRouter(await page.default({ params: Promise.resolve({ id: cohort }), searchParams: Promise.resolve(sp) }))));
    assert.equal(r.kind, "returned");
    return String((r as { value: unknown }).value);
  } finally {
    request.locale = "en";
  }
}

/** The cohort CSV as `who`: each row by name. */
async function csvRows(who: Who, cohort: string): Promise<Map<string, Record<string, string>>> {
  const { GET } = await report();
  signIn(who);
  const res = await GET(new Request("http://app.test/x"), { params: Promise.resolve({ id: cohort }) });
  assert.equal(res.status, 200);
  const [head, ...rows] = (await res.text()).replace(/^﻿/, "").trim().split(/\r?\n/);
  const names = head!.split(",");
  return new Map(
    rows.map((line) => {
      const values = line.split(",");
      const row = Object.fromEntries(names.map((n, i) => [n, values[i] ?? ""]));
      return [row.name!, row];
    }),
  );
}

/** The page and the CSV say the same of `enrolment` under `rule`: the figures, and the date and method. */
async function agree(html: string, csv: Record<string, string>, enrolment: string, rule: string, locale: Locale = "en") {
  const t = await tr(locale);
  const block = flat(text(ruleHtml(html, enrolment, rule)));
  const required = Number(csv.required_sessions);
  const attended = Number(csv.required_sessions_attended);
  assert.ok(
    block.includes(flat(t("cohort.rule.attendance", { attended, required, pct: required ? Math.floor((attended * 100) / required) : 0, min: Number(csv.required_attendance_pct) }))),
    `${csv.name}: the page's attendance is the CSV's\n${block}`,
  );
  if (Number(csv.required_phases)) assert.ok(block.includes(flat(t("cohort.rule.phases", { done: Number(csv.required_phases_done), required: Number(csv.required_phases) }))));
  if (Number(csv.required_tasks_rule)) assert.ok(block.includes(flat(t("cohort.rule.tasks", { done: Number(csv.required_tasks_approved), required: Number(csv.required_tasks_rule) }))));
  const date = csv.completed_on!.split("; ")[0]!;
  if (csv.completion_method === "auto") assert.ok(block.includes(flat(t("cohort.completion.auto", { date: day(date, locale) }))), `${csv.name}: the CSV's date and method`);
  // The reason is the page's own: what comes before it says the date and the method.
  if (csv.completion_method === "admin") assert.ok(block.includes(flat(t("cohort.completion.admin", { date: day(date, locale), reason: "@@" })).split("@@")[0]!), `${csv.name}: the CSV's date and method`);
  if (!csv.completion_method) assert.doesNotMatch(block, /data-completion-id/);
}

/** A tracking programme (reviewWorld: cohorts C1 and C2, a task that needs review, an admin, a login in each cohort) with completion helpers. */
async function trackingWorld(c: Client, t: string) {
  const w = await reviewWorld(c, t);
  const { f, programme } = w;
  // reviewWorld cleans up with the triggers off, so no cascade runs: these go by hand.
  f.defer(`DELETE FROM enrolment_phases WHERE programme_id = $1`, [programme]);
  f.defer(`DELETE FROM rtt_attendance WHERE rtt_session_id IN (SELECT id FROM rtt_sessions WHERE programme_id = $1)`, [programme]);
  f.defer(`DELETE FROM completion_rules WHERE programme_id = $1`, [programme]);
  f.defer(`DELETE FROM completion_rule_items WHERE programme_id = $1`, [programme]);
  f.defer(`DELETE FROM enrolment_completions WHERE programme_id = $1`, [programme]);
  let n = 0;
  const x = {
    ...w,
    session: (o: { status?: "held" | "scheduled"; at?: Date; cohort?: string } = {}) =>
      f.row("rtt_sessions", {
        programme_id: programme,
        cohort_id: o.cohort ?? w.c1,
        sequence: ++n,
        title: `Session ${n} ${t}`,
        status: o.status ?? "held",
        scheduled_at: o.at ?? new Date(Date.now() - DAY),
      }),
    phase: () => f.row("phases", { programme_id: programme, label: `P${++n} ${t.slice(-8)}`, sequence: n }),
    /** A participant (no login unless `user`) in `cohort`: her enrolment. */
    learner: (name: string, cohort = w.c1, user: string | null = null) => w.enrol(user, cohort, name),
    rule: async (o: { label?: string; closes?: boolean; pct?: number; cohort?: string; active?: boolean; items: Item[] }) => {
      const id = await f.row("completion_rules", {
        programme_id: programme,
        cohort_id: o.cohort ?? null,
        label: o.label ?? `Rule ${++n} ${t}`,
        closes_enrolment: o.closes ?? true,
        min_attendance_pct: o.pct ?? 80,
        active: o.active ?? false,
        created_by_user_id: w.admin.id,
      });
      for (const it of o.items) {
        await c.query(`INSERT INTO completion_rule_items (rule_id, programme_id, phase_id, assignment_id, rtt_session_id) VALUES ($1, $2, $3, $4, $5)`, [
          id,
          programme,
          "phase" in it ? it.phase : null,
          "task" in it ? it.task : null,
          "session" in it ? it.session : null,
        ]);
      }
      return id;
    },
    /** Evidence written directly, as setup (the paths under test write the last piece). */
    mark: (session: string, enrolment: string, status = "present") =>
      c.query(
        `INSERT INTO rtt_attendance (rtt_session_id, enrolment_id, status, marked_by_user_id) VALUES ($1, $2, $3, $4)
         ON CONFLICT (rtt_session_id, enrolment_id) WHERE enrolment_id IS NOT NULL DO UPDATE SET status = excluded.status, marked_at = now()`,
        [session, enrolment, status, w.admin.id],
      ),
    phaseDone: (enrolment: string, phase: string) =>
      c.query(
        `INSERT INTO enrolment_phases (enrolment_id, programme_id, phase_id, status, completed_on, recorded_by_user_id)
         VALUES ($1, $2, $3, 'completed', (now() AT TIME ZONE 'Asia/Kolkata')::date, $4)`,
        [enrolment, programme, phase, w.admin.id],
      ),
    taskApproved: async (enrolment: string) => {
      const { rows } = await c.query(
        `INSERT INTO assignment_submissions (assignment_id, programme_id, enrolment_id, status, body, submitted_at)
         VALUES ($1, $2, $3, 'submitted', 'My plan', now()) RETURNING id`,
        [w.task, programme, enrolment],
      );
      await c.query(`UPDATE assignment_submissions SET status = 'approved', decided_at = now(), decided_by_user_id = $2 WHERE id = $1`, [rows[0].id, w.admin.id]);
    },
    completions: async (enrolment: string) =>
      (
        await c.query(
          `SELECT id, rule_id, method, closed_enrolment, recorded_by_user_id, reason, completed_on::text, lapsed_at, revoked_at, revoked_by_user_id, revoke_reason
             FROM enrolment_completions WHERE enrolment_id = $1 ORDER BY created_at`,
          [enrolment],
        )
      ).rows,
    enrolment: async (id: string) =>
      (await c.query(`SELECT status, ended_on::text, status_reason, status_changed_by_user_id FROM programme_enrolments WHERE id = $1`, [id])).rows[0],
    audits: async (enrolment: string, action: string) =>
      (await c.query(`SELECT user_id, entity_type, metadata FROM audit_log WHERE entity_type = 'programme_enrolment' AND entity_id = $1 AND action = $2`, [enrolment, action])).rows,
    /** A cohort page action as `who`: where it redirected. */
    act: async (action: "completionAction" | "revokeCompletionAction" | "recheckAction", fields: Record<string, string>, who: Who = w.admin) => {
      const actions = await cohortActions();
      signIn(who);
      const r = await outcome(() => actions[action](form(fields)));
      assert.equal(r.kind, "redirect", JSON.stringify(r));
      return (r as { location: string }).location;
    },
  };
  return x;
}
type World = Awaited<ReturnType<typeof trackingWorld>>;
const enrolmentOf = async (c: Client, w: ReviewWorld, who: Who) =>
  (await c.query(`SELECT e.id FROM programme_enrolments e JOIN ascend_participants p ON p.id = e.ascend_participant_id WHERE p.user_id = $1 AND e.programme_id = $2`, [who.id, w.programme])).rows[0].id as string;

test("the cohort page: each rule's figures and what is still needed, what an inactive rule would decide, an administrator's own -- in en, hi and bo; turned on, the same figures complete her, as the CSV says", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("ac-page");
    const w: World = await trackingWorld(c, t);
    try {
      const [s1, s2] = [await w.session(), await w.session()];
      const p1 = await w.phase();
      const phaseLabel = (await c.query(`SELECT label FROM phases WHERE id = $1`, [p1])).rows[0].label as string;
      const taskTitle = `Plan ${t}`;
      const label = `ASCEND completion ${t}`;
      const rule = await w.rule({ label, pct: 80, cohort: w.c1, items: [{ session: s1 }, { session: s2 }, { phase: p1 }, { task: w.task }] });
      const meets = await w.learner("Meets");
      const lacks = await w.learner("Lacks");
      const own = await w.learner("Own", w.c1, await w.f.user("programme_admin", "learning-admin"));
      for (const e of [meets, own]) {
        await w.mark(s1, e);
        await w.mark(s2, e);
        await w.phaseDone(e, p1);
        await w.taskApproved(e);
      }
      await w.mark(s1, lacks);
      await w.mark(s2, lacks, "absent");

      for (const locale of LOCALES) {
        const tl = await tr(locale);
        const html = await view(w.admin, w.c1, locale);
        const yes = ruleHtml(html, meets, rule);
        assert.match(yes, /^data-rule-id="[^"]+" data-met="true" data-active="false"/);
        const said = flat(text(yes));
        for (const line of [
          tl("cohort.rule.heading", { rule: label }),
          tl("cohort.rule.off"),
          tl("cohort.rule.attendance", { attended: 2, required: 2, pct: 100, min: 80 }),
          tl("cohort.rule.phases", { done: 1, required: 1 }),
          tl("cohort.rule.tasks", { done: 1, required: 1 }),
          tl("cohort.rule.wouldComplete"),
        ]) {
          assert.ok(said.includes(flat(line)), `${locale}: "${line}" in\n${said}`);
        }
        const no = ruleHtml(html, lacks, rule);
        assert.match(no, /data-met="false"/);
        const lacking = flat(text(no));
        assert.ok(lacking.includes(flat(tl("cohort.rule.attendance", { attended: 1, required: 2, pct: 50, min: 80 }))), `${locale}: ${lacking}`);
        assert.ok(lacking.includes(flat(tl("cohort.rule.outstanding", { items: `${phaseLabel}, ${taskTitle}` }))), `${locale}: the phase and the task by name`);
        assert.ok(!lacking.includes(flat(tl("cohort.rule.wouldComplete"))));
        const hers = flat(text(ruleHtml(html, own, rule)));
        assert.ok(hers.includes(flat(tl("cohort.rule.ownAdmin"))), `${locale}: ${hers}`);
        assert.ok(!hers.includes(flat(tl("cohort.rule.wouldComplete"))), "she meets it, and the rule would still not complete her");
        if (locale !== "en") assert.notEqual(tl("cohort.rule.wouldComplete"), (await tr("en"))("cohort.rule.wouldComplete"), `${locale}: English leaked`);
      }

      // Turned on (the grid's write): the same figures complete her at that commit, and only her.
      await c.query(`UPDATE completion_rules SET active = true, updated_at = now() WHERE id = $1`, [rule]);
      assert.deepEqual((await w.completions(meets)).map((r) => [r.rule_id, r.method, r.closed_enrolment, r.completed_on]), [[rule, "auto", true, istToday()]]);
      assert.equal((await w.enrolment(meets)).status, "completed");
      for (const e of [lacks, own]) assert.deepEqual(await w.completions(e), []);
      const html = await view(w.admin, w.c1);
      const [record] = await w.completions(meets);
      const done = ruleHtml(html, meets, rule);
      assert.match(done, /data-active="true"/);
      assert.ok(done.includes(`name="completionId" value="${record.id}"`), "her record can be revoked from here");
      assert.ok(!flat(text(done)).includes((await tr("en"))("cohort.rule.off")));
      const csv = await csvRows(w.admin, w.c1);
      const meetsRow = csv.get(`Meets ${t}`)!;
      assert.deepEqual(
        Object.fromEntries(Object.entries(meetsRow).filter(([k]) => k.startsWith("required_") || ["completion_rule", "outstanding", "completed_on", "completion_method"].includes(k))),
        {
          required_tasks_done: "0",
          required_tasks: "0",
          completion_rule: label,
          required_sessions: "2",
          required_sessions_attended: "2",
          required_attendance_pct: "80",
          required_phases_done: "1",
          required_phases: "1",
          required_tasks_approved: "1",
          required_tasks_rule: "1",
          outstanding: "",
          completed_on: istToday(),
          completion_method: "auto",
        },
      );
      assert.equal(csv.get(`Lacks ${t}`)!.outstanding, `${phaseLabel}; ${taskTitle}`);
      for (const [name, e] of [["Meets", meets], ["Lacks", lacks], ["Own", own]] as const) await agree(html, csv.get(`${name} ${t}`)!, e, rule);
      for (const locale of ["hi", "bo"] as const) await agree(await view(w.admin, w.c1, locale), meetsRow, meets, rule, locale);

      // An administrator corrects a mark: the record is flagged on the page, beside its Revoke form.
      await w.mark(s2, meets, "absent");
      const [lapsed] = await w.completions(meets);
      assert.ok(lapsed.lapsed_at instanceof Date);
      const warned = ruleHtml(await view(w.admin, w.c1), meets, rule);
      const since = (lapsed.lapsed_at as Date).toLocaleDateString(INTL_LOCALE.en, { dateStyle: "medium", timeZone: "Asia/Kolkata" });
      assert.ok(flat(text(warned)).includes(flat((await tr("en"))("cohort.completion.lapsed", { date: since }))), flat(text(warned)));
      assert.ok(warned.includes(`name="completionId" value="${record.id}"`));
    } finally {
      signIn(null);
      await w.cleanup();
    }
  });
});

test("each administrator's write path completes her at its commit -- the attendance sheet, the enrolment-phases table and its CSV, the approvals decision -- and the page and the CSV say the same", { skip }, async () => {
  const { createRowAction } = await gridActions();
  const { importCsv } = await gridCsv();
  const { decideAction } = await import("../../apps/web/src/app/(authenticated)/approvals/actions.ts");
  const { saveAttendanceAction } = await import("../../apps/web/src/app/(authenticated)/attendance/[rttSessionId]/actions.ts");
  await withClient(async (c) => {
    const t = tag("ac-paths");
    const w: World = await trackingWorld(c, t);
    try {
      const [s1, s2] = [await w.session(), await w.session()];
      const p1 = await w.phase();
      const rule = await w.rule({ pct: 100, cohort: w.c1, items: [{ session: s1 }, { session: s2 }, { phase: p1 }, { task: w.task }], active: true });
      // Each lacks the one piece its path writes.
      const bySheet = await w.learner("Sheet");
      const byPhaseGrid = await w.learner("PhaseGrid");
      const byPhaseCsv = await w.learner("PhaseCsv");
      const byApproval = await enrolmentOf(c, w, w.dolma);
      for (const e of [bySheet, byPhaseGrid, byPhaseCsv, byApproval]) {
        await w.mark(s1, e);
        if (e !== bySheet) await w.mark(s2, e);
        if (e !== byPhaseGrid && e !== byPhaseCsv) await w.phaseDone(e, p1);
        if (e !== byApproval) await w.taskApproved(e);
      }
      const { approvalId } = await w.attempt(w.dolma);
      for (const e of [bySheet, byPhaseGrid, byPhaseCsv, byApproval]) assert.deepEqual(await w.completions(e), [], "nobody meets it yet");

      signIn(w.admin);
      assert.deepEqual(await outcome(() => saveAttendanceAction(undefined, form({ rttSessionId: s2, intent: "save", [`status:${bySheet}`]: "present" }))), {
        kind: "redirect",
        location: `/attendance/${s2}?saved=1`,
      });
      const made = (await createRowAction(undefined, form({ entitySlug: "enrolment-phases", enrolmentId: byPhaseGrid, phaseId: p1, status: "completed", completedOn: istToday() }))) as { ok?: boolean };
      assert.equal(made.ok, true, JSON.stringify(made));
      const imported = await importCsv("enrolment-phases", ["enrolmentId,phaseId,status,completedOn", `${byPhaseCsv},${p1},completed,${istToday()}`].join("\n"));
      assert.equal(imported.inserted, 1, JSON.stringify(imported));
      const decided = await decideAction(undefined, form({ approvalId, decision: "approved" }));
      assert.equal(decided.decided, "approved", JSON.stringify(decided));

      const csv = await csvRows(w.admin, w.c1);
      const html = await view(w.admin, w.c1);
      for (const [name, e] of [["Sheet", bySheet], ["PhaseGrid", byPhaseGrid], ["PhaseCsv", byPhaseCsv], ["Dolma", byApproval]] as const) {
        assert.deepEqual((await w.completions(e)).map((r) => [r.rule_id, r.method, r.closed_enrolment]), [[rule, "auto", true]], name);
        assert.equal((await w.enrolment(e)).status, "completed", name);
        const row = csv.get(`${name} ${t}`)!;
        assert.deepEqual([row.status, row.completed_on, row.completion_method, row.required_sessions_attended, row.required_phases_done, row.required_tasks_approved], ["completed", istToday(), "auto", "2", "1", "1"], name);
        await agree(html, row, e, rule);
      }
    } finally {
      signIn(null);
      await w.cleanup();
    }
  });
});

test("an RTT cycle rule: the rtt-attendance table and its CSV complete teachers beside their open enrolment, a second cycle separately, and one by hand with a reason", { skip }, async () => {
  const { createRowAction } = await gridActions();
  const { importCsv } = await gridCsv();
  await withClient(async (c) => {
    const t = tag("ac-rtt");
    const f = fixture(c, t);
    try {
      const code = t.replace(/[^a-z0-9]/gi, "").slice(-10).toUpperCase();
      const district = await f.row("districts", { name: `D ${t}`, code: `D${code}` });
      const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
      const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: `S${code}`.slice(0, 16) });
      // Active teachers, so _post/024 enrols each in RTT; their enrolments move to an RTT cohort of this test's own.
      const [a, b, x] = [await f.row("teachers", { school_id: school, full_name: `Angmo ${t}` }), await f.row("teachers", { school_id: school, full_name: `Bilal ${t}` }), await f.row("teachers", { school_id: school, full_name: `Chosdon ${t}` })];
      const cohort = await f.row("cohorts", { programme_id: RTT, code: `Y${code}`, label: `RTT cycles ${t}` });
      const { rows } = await c.query(
        `UPDATE programme_enrolments SET cohort_id = $2 WHERE programme_id = $3 AND teacher_id = ANY($1::uuid[]) RETURNING id, teacher_id`,
        [[a, b, x], cohort, RTT],
      );
      const enrolmentOfTeacher = new Map(rows.map((r) => [r.teacher_id as string, r.id as string]));
      const [ea, eb, ex] = [a, b, x].map((id) => enrolmentOfTeacher.get(id)!);
      // Back to RTT-ALL before the cohort goes; the teachers' own cleanup then ends them.
      f.defer(`UPDATE programme_enrolments SET cohort_id = '00000000-0000-0000-0000-000000000201' WHERE id = ANY($1::uuid[])`, [[ea, eb, ex]]);
      const phase = await f.row("phases", { programme_id: RTT, label: `RTT ${code}`.slice(0, 24), sequence: randomInt(100_000, 2_000_000_000) });
      const term = await f.row("terms", { phase_id: phase, name: "Term 1", sequence: 1 });
      const subject = await f.row("rtt_subjects", { term_id: term, name: `Subject ${t}` });
      const [s1, s2] = [
        await f.row("rtt_sessions", { rtt_subject_id: subject, sequence: 1, title: `Webinar 1 ${t}`, status: "held" }),
        await f.row("rtt_sessions", { rtt_subject_id: subject, sequence: 2, title: `Webinar 2 ${t}`, status: "held" }),
      ];
      const admin: Who = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };
      const cycle = async (n: number, session: string) => {
        const id = await f.row("completion_rules", { programme_id: RTT, cohort_id: cohort, label: `Cycle ${n} ${t}`, closes_enrolment: false, min_attendance_pct: 100, active: true });
        await c.query(`INSERT INTO completion_rule_items (rule_id, programme_id, rtt_session_id) VALUES ($1, $2, $3)`, [id, RTT, session]);
        return id;
      };
      const [cycle1, cycle2] = [await cycle(1, s1), await cycle(2, s2)];
      // Run first (the fixture undoes in reverse): the records, then the marks, before the rules and the teachers.
      f.defer(`DELETE FROM rtt_attendance WHERE rtt_session_id = ANY($1::uuid[])`, [[s1, s2]]);
      f.defer(`DELETE FROM enrolment_completions WHERE enrolment_id = ANY($1::uuid[])`, [[ea, eb, ex]]);
      const completions = async (e: string) =>
        (await c.query(`SELECT id, rule_id, method, closed_enrolment, reason FROM enrolment_completions WHERE enrolment_id = $1 ORDER BY rule_id = $2 DESC`, [e, cycle1])).rows;
      const statusOf = async (e: string) => (await c.query(`SELECT status, ended_on FROM programme_enrolments WHERE id = $1`, [e])).rows[0];

      signIn(admin);
      const marked = (await createRowAction(undefined, form({ entitySlug: "rtt-attendance", rttSessionId: s1, teacherId: a, status: "present" }))) as { ok?: boolean };
      assert.equal(marked.ok, true, JSON.stringify(marked));
      const viaCsv = await importCsv("rtt-attendance", ["rttSessionId,teacherId,status", `${s1},${b},present`, `${s2},${a},present`].join("\n"));
      assert.equal(viaCsv.inserted, 2, JSON.stringify(viaCsv));
      assert.deepEqual((await completions(ea)).map((r) => [r.rule_id, r.method, r.closed_enrolment]), [[cycle1, "auto", false], [cycle2, "auto", false]], "each cycle on its own");
      assert.deepEqual((await completions(eb)).map((r) => [r.rule_id, r.method]), [[cycle1, "auto"]]);
      for (const e of [ea, eb]) assert.deepEqual(await statusOf(e), { status: "active", ended_on: null }, "RTT is continuing: she stays enrolled");
      assert.deepEqual(await completions(ex), []);

      // Chosdon met neither; an administrator records the first cycle by hand, with a reason.
      const { completionAction } = await cohortActions();
      const PAGE = `/admin/programmes/cohorts/${cohort}`;
      const record = (fields: Record<string, string>) => outcome(() => completionAction(form({ cohortId: cohort, enrolmentId: ex, outcome: "completed", ruleId: cycle1, ...fields })));
      assert.deepEqual(await record({}), { kind: "redirect", location: `${PAGE}?error=reason_required` });
      assert.deepEqual(await record({ reason: "Attended the make-up webinar" }), { kind: "redirect", location: `${PAGE}?done=completed` });
      const [byHand] = await completions(ex);
      assert.deepEqual([byHand.rule_id, byHand.method, byHand.closed_enrolment, byHand.reason], [cycle1, "admin", false, "Attended the make-up webinar"]);
      assert.deepEqual(await statusOf(ex), { status: "active", ended_on: null });
      const audit = (await c.query(`SELECT user_id, entity_type, metadata FROM audit_log WHERE action = 'programme_enrolment.cycle_completion_recorded' AND entity_id = $1`, [ex])).rows;
      assert.equal(audit.length, 1);
      assert.equal(audit[0].user_id, admin.id);
      assert.deepEqual(audit[0].metadata, { ruleId: cycle1, completionId: byHand.id, hasReason: true });
      assertDocumented("programme_enrolment.cycle_completion_recorded", audit[0]);
      assert.deepEqual(await record({ reason: "Again" }), { kind: "redirect", location: `${PAGE}?error=not_open` }, "once per cycle");
      // A rule of another programme, or none that applies, is refused.
      const elsewhere = await f.row("cohorts", { programme_id: RTT, code: `Z${code}`, label: `Other RTT cohort ${t}` });
      const notHers = await f.row("completion_rules", { programme_id: RTT, cohort_id: elsewhere, label: `Other cycle ${t}`, closes_enrolment: false });
      assert.deepEqual(await record({ reason: "Wrong rule", ruleId: notHers }), { kind: "redirect", location: `${PAGE}?error=rule_not_applicable` });

      // The page and the CSV: each teacher's cycles, how and when.
      const csv = await csvRows(admin, cohort);
      const today = istToday();
      assert.deepEqual([csv.get(`Angmo ${t}`)!.completion_rule, csv.get(`Angmo ${t}`)!.completed_on, csv.get(`Angmo ${t}`)!.completion_method], [`Cycle 1 ${t}`, `${today}; Cycle 2 ${t}: ${today}`, "auto"]);
      assert.deepEqual([csv.get(`Chosdon ${t}`)!.completed_on, csv.get(`Chosdon ${t}`)!.completion_method], [today, "admin"]);
      const html = await view(admin, cohort);
      await agree(html, csv.get(`Angmo ${t}`)!, ea, cycle1);
      await agree(html, csv.get(`Chosdon ${t}`)!, ex, cycle1);
      const en = await tr("en");
      assert.ok(flat(text(ruleHtml(html, ex, cycle1))).includes(flat(en("cohort.completion.admin", { date: day(today, "en"), reason: "Attended the make-up webinar" }))));
      // The second cycle, not met by Chosdon or Bilal, offers a cycle completion by hand; a met one does not.
      for (const e of [ex, eb]) {
        const second = ruleHtml(html, e, cycle2);
        assert.ok(second.includes(`name="ruleId" value="${cycle2}"`) && text(second).includes(en("cohort.completion.recordCycle")), e);
      }
      assert.ok(!ruleHtml(html, ea, cycle2).includes(`name="ruleId"`));
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

test("revoking: a reason, never her own, the enrolment reopened (not while she is open elsewhere), never recorded again automatically; then completed by hand with a reason, once", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("ac-revoke");
    const w: World = await trackingWorld(c, t);
    try {
      const s1 = await w.session();
      const rule = await w.rule({ pct: 100, cohort: w.c1, items: [{ session: s1 }], active: true });
      const e = await w.learner("Revoked");
      await w.mark(s1, e);
      const [auto] = await w.completions(e);
      assert.equal(auto.method, "auto");
      const PAGE = `/admin/programmes/cohorts/${w.c1}`;
      const revoke = (completionId: string, fields: Record<string, string> = {}, who: Who = w.admin) =>
        w.act("revokeCompletionAction", { cohortId: w.c1, completionId, ...fields }, who);

      assert.equal(await revoke(auto.id), `${PAGE}?error=revoke_reason_required`);
      assert.equal(await revoke(auto.id, { reason: "   " }), `${PAGE}?error=revoke_reason_required`);
      assert.equal((await w.completions(e))[0].revoked_at, null);
      // Her own: an administrator who is the participant. Another administrator recorded hers by hand.
      const other: Who = { id: await w.f.user("programme_admin", "pb"), role: "programme_admin" };
      const hers = await w.learner("Hers", w.c1, w.admin.id);
      await w.mark(s1, hers);
      assert.deepEqual(await w.completions(hers), [], "never completed automatically");
      assert.equal(await w.act("completionAction", { cohortId: w.c1, enrolmentId: hers, outcome: "completed", reason: "Met the rule" }, other), `${PAGE}?done=completed`);
      const [hersRecord] = await w.completions(hers);
      assert.equal(await revoke(hersRecord.id, { reason: "Mine" }), `${PAGE}?error=own_request`);
      assert.equal((await w.completions(hers))[0].revoked_at, null);

      assert.equal(await revoke(auto.id, { reason: "Marked present by mistake" }), `${PAGE}?done=revoked`);
      const [revoked] = await w.completions(e);
      assert.ok(revoked.revoked_at instanceof Date);
      assert.deepEqual([revoked.revoked_by_user_id, revoked.revoke_reason], [w.admin.id, "Marked present by mistake"]);
      assert.deepEqual(await w.enrolment(e), { status: "active", ended_on: null, status_reason: "Marked present by mistake", status_changed_by_user_id: w.admin.id }, "reopened");
      const audit = await w.audits(e, "programme_enrolment.completion_revoked");
      assert.equal(audit.length, 1, "the app's own row; the reopen trigger found nothing left to revoke");
      assert.equal(audit[0].user_id, w.admin.id);
      assert.deepEqual(audit[0].metadata, { completionId: auto.id, ruleId: rule, reopened: true });
      assertDocumented("programme_enrolment.completion_revoked", audit[0]);
      assert.equal(await revoke(auto.id, { reason: "Again" }), `${PAGE}?error=not_live`);

      // She still meets it: a new write and the sweep never record it again, and the page says so.
      await w.mark(s1, e, "late");
      assert.equal(await w.act("recheckAction", { cohortId: w.c1 }), `${PAGE}?done=rechecked`);
      assert.equal((await w.completions(e)).length, 1);
      const en = await tr("en");
      assert.ok(flat(text(ruleHtml(await view(w.admin, w.c1), e, rule))).includes(en("cohort.rule.revokedBefore")));

      // Completed by hand: a reason, an administrator's record under the rule, once.
      const complete = (fields: Record<string, string> = {}) => w.act("completionAction", { cohortId: w.c1, enrolmentId: e, outcome: "completed", ...fields });
      assert.equal(await complete(), `${PAGE}?error=reason_required`);
      assert.equal(await complete({ reason: "Attended the make-up session" }), `${PAGE}?done=completed`);
      const [, byHand] = await w.completions(e);
      assert.deepEqual([byHand.rule_id, byHand.method, byHand.closed_enrolment, byHand.recorded_by_user_id, byHand.reason], [rule, "admin", true, w.admin.id, "Attended the make-up session"]);
      assert.equal((await w.enrolment(e)).status, "completed");
      assert.equal(await complete({ reason: "Twice" }), `${PAGE}?error=not_open`);
      const page = flat(text(enrolmentHtml(await view(w.admin, w.c1, "en", { error: "reason_required" }), e)));
      assert.ok(page.includes(flat(en("cohort.completion.admin", { date: day(istToday(), "en"), reason: "Attended the make-up session" }))), page);

      // Open elsewhere in the programme: the completion that closed this one is not revoked.
      const moved = await w.learner("Moved");
      await w.mark(s1, moved);
      const [closing] = await w.completions(moved);
      const participant = (await c.query(`SELECT ascend_participant_id FROM programme_enrolments WHERE id = $1`, [moved])).rows[0].ascend_participant_id;
      await w.f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.c2, ascend_participant_id: participant });
      assert.equal(await revoke(closing.id, { reason: "Reopen" }), `${PAGE}?error=other_open`);
      assert.equal((await w.completions(moved))[0].revoked_at, null, "nothing changed");
      assert.equal((await w.enrolment(moved)).status, "completed");
      // The page says each of these in words, in each language.
      for (const locale of LOCALES) {
        const tl = await tr(locale);
        for (const key of ["revoke_reason_required", "not_live", "other_open", "reason_required"]) {
          assert.ok(flat(text(await view(w.admin, w.c1, locale, { error: key }))).includes(flat(tl(`cohort.error.${key}`))), `${locale}: ${key}`);
        }
        assert.ok(flat(text(await view(w.admin, w.c1, locale, { done: "revoked" }))).includes(flat(tl("cohort.done.revoked"))));
      }
      // Nobody else revokes or rechecks.
      const member: Who = { id: await w.f.user("member", "m"), role: "member" };
      assert.equal(await revoke(closing.id, { reason: "No" }, member), "/forbidden");
      assert.equal(await w.act("recheckAction", { cohortId: w.c1 }, member), "/forbidden");
    } finally {
      signIn(null);
      await w.cleanup();
    }
  });
});

test("\"Check completion now\" completes what time passing made met, and says so", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("ac-recheck");
    const w: World = await trackingWorld(c, t);
    try {
      const s1 = await w.session({ status: "scheduled", at: new Date(Date.now() + DAY) });
      const rule = await w.rule({ pct: 100, cohort: w.c1, items: [{ session: s1 }], active: true });
      const e = await w.learner("Waiting");
      await w.mark(s1, e); // marked ahead of a session still to come
      const pending = flat(text(ruleHtml(await view(w.admin, w.c1), e, rule)));
      assert.ok(pending.includes(flat((await tr("en"))("cohort.rule.pending", { count: 1 }))), pending);
      await c.query(`UPDATE rtt_sessions SET scheduled_at = now() - interval '1 hour' WHERE id = $1`, [s1]);
      assert.deepEqual(await w.completions(e), [], "no write announced the time passing");
      assert.equal(await w.act("recheckAction", { cohortId: w.c1 }), `/admin/programmes/cohorts/${w.c1}?done=rechecked`);
      assert.deepEqual((await w.completions(e)).map((r) => [r.rule_id, r.method]), [[rule, "auto"]]);
      assert.equal((await w.enrolment(e)).status, "completed");
      assert.ok(flat(text(await view(w.admin, w.c1, "en", { done: "rechecked" }))).includes((await tr("en"))("cohort.done.rechecked")));
    } finally {
      signIn(null);
      await w.cleanup();
    }
  });
});

test("the dry run promises only what turning the rule on does: never for a paused enrolment, or one whose completion under the rule was revoked", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("ac-dry");
    const w: World = await trackingWorld(c, t);
    try {
      const PAGE = `/admin/programmes/cohorts/${w.c1}`;
      const s1 = await w.session();
      const rule = await w.rule({ pct: 100, cohort: w.c1, items: [{ session: s1 }] });
      const waits = await w.learner("Waits");
      const paused = await w.learner("Paused");
      const revoked = await w.learner("Revoked");
      for (const e of [waits, paused, revoked]) await w.mark(s1, e);
      await c.query(`UPDATE programme_enrolments SET status = 'paused', status_reason = 'On leave', status_changed_at = now(), updated_at = now() WHERE id = $1`, [paused]);
      // Recorded by hand under the rule, then revoked: open again, and she meets it.
      assert.equal(await w.act("completionAction", { cohortId: w.c1, enrolmentId: revoked, ruleId: rule, outcome: "completed", reason: "Met it" }), `${PAGE}?done=completed`);
      const [byHand] = await w.completions(revoked);
      assert.equal(await w.act("revokeCompletionAction", { cohortId: w.c1, completionId: byHand.id, reason: "Recorded too early" }), `${PAGE}?done=revoked`);
      assert.equal((await w.enrolment(revoked)).status, "active");

      const en = await tr("en");
      const html = await view(w.admin, w.c1);
      const said = (e: string) => flat(text(ruleHtml(html, e, rule)));
      assert.ok(said(waits).includes(flat(en("cohort.rule.wouldComplete"))), said(waits));
      for (const e of [paused, revoked]) {
        assert.match(ruleHtml(html, e, rule), /data-met="true"/);
        assert.ok(!said(e).includes(flat(en("cohort.rule.wouldComplete"))), said(e));
        assert.ok(said(e).includes(flat(en("cohort.rule.met"))), said(e));
      }
      assert.ok(said(revoked).includes(flat(en("cohort.rule.revokedBefore"))));

      // Turned on: it completes whom the page said, and nobody else.
      await c.query(`UPDATE completion_rules SET active = true, updated_at = now() WHERE id = $1`, [rule]);
      assert.deepEqual((await w.completions(waits)).map((r) => [r.rule_id, r.method]), [[rule, "auto"]]);
      assert.deepEqual(await w.completions(paused), []);
      assert.equal((await w.completions(revoked)).length, 1, "only the revoked record");
      assert.deepEqual([(await w.enrolment(paused)).status, (await w.enrolment(revoked)).status], ["paused", "active"]);
    } finally {
      signIn(null);
      await w.cleanup();
    }
  });
});

test("an inactive closing rule beside the active one: the CSV, as the page, puts first the rule that holds her completion, with its method", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("ac-two");
    const w: World = await trackingWorld(c, t);
    try {
      const s1 = await w.session();
      const draft = await w.rule({ label: `A draft ${t}`, pct: 100, items: [{ session: s1 }, { phase: await w.phase() }] });
      const final = await w.rule({ label: `B final ${t}`, pct: 100, cohort: w.c1, items: [{ session: s1 }], active: true });
      const done = await w.learner("Done");
      await w.learner("Lacks");
      await w.mark(s1, done);
      assert.deepEqual((await w.completions(done)).map((r) => [r.rule_id, r.method]), [[final, "auto"]]);

      const csv = await csvRows(w.admin, w.c1);
      const row = csv.get(`Done ${t}`)!;
      assert.deepEqual(
        [row.completion_rule, row.required_sessions, row.outstanding, row.completed_on, row.completion_method],
        [`B final ${t}`, "1", "", istToday(), "auto"],
      );
      assert.equal(csv.get(`Lacks ${t}`)!.completion_rule, `B final ${t}`, "the active closing rule, not the first by label");
      const html = await view(w.admin, w.c1);
      await agree(html, row, done, final);
      const mine = enrolmentHtml(html, done);
      assert.ok(mine.indexOf(`data-rule-id="${final}"`) < mine.indexOf(`data-rule-id="${draft}"`), "and the page lists it first");
    } finally {
      signIn(null);
      await w.cleanup();
    }
  });
});
