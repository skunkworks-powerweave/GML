// A teacher's participation card (spec 172, AR-03): on her profile, the
// programmes she is enrolled in, the programme roles her login holds and her
// certifications -- for an indigenous trainer, all three at once -- and the
// cycles of RTT she has completed under her enrolment (AP-J), the very ones the
// cohort page and its CSV give her.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";
import { closeAppDb, signIn, outcome, form } from "./_server-actions.js";
import { render, withAppRouter, request, decodeEntities } from "./_ui.js";
import { getTranslations } from "./_stubs/next-intl-server.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const RTT = "00000000-0000-0000-0000-000000000101";
const RTT_ALL = "00000000-0000-0000-0000-000000000201";

test("her profile shows her enrolment, her indigenous-trainer role and her certification", { skip }, async () => {
  const { default: Profile } = await import("../../apps/web/src/app/(authenticated)/repo/teacher/[id]/page.tsx");
  await withClient(async (c) => {
    const t = tag("participation");
    const f = fixture(c, t);
    try {
      const district = await f.row("districts", { name: `D ${t}`, code: t.slice(-12) });
      const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
      const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: `s${t.slice(-11)}` });
      const user = await f.user("teacher", "dolkar");
      const teacher = await f.row("teachers", { school_id: school, full_name: `Dolkar ${t}`, user_id: user });
      // Her RTT-ALL enrolment is the one _post/024 made when her teachers row was written.
      const cert = await f.row("certifications", { user_id: user, teacher_id: teacher, kind: "indigenous_trainer", certified_on: "2025-04-01" });
      await f.row("programme_staff", { user_id: user, programme_id: RTT, staff_role: "indigenous_trainer", certification_id: cert, valid_from: "2025-05-01" });

      signIn({ id: await f.user("programme_admin", "pa"), role: "programme_admin" });
      request.cookies = { "gml-device": "desktop" };
      const html = text(await render(withAppRouter(await Profile({ params: Promise.resolve({ id: teacher }) }))));
      assert.match(html, /Programmes/);
      assert.match(html, /Indigenous trainer · Refresher Teacher Training/);
      assert.match(html, /2025-05-01–present/);
      assert.match(html, /Certified indigenous trainer 2025-04-01/);
      assert.match(html, /Refresher Teacher Training · All RTT participants Active/, "her RTT enrolment");
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

test("her profile lists the RTT cycles she completed, newest first, as the cohort page and its CSV give them -- not a revoked one, not a colleague's", { skip }, async () => {
  const { default: Profile } = await import("../../apps/web/src/app/(authenticated)/repo/teacher/[id]/page.tsx");
  const { completionAction, revokeCompletionAction } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/actions.ts");
  const { GET } = await import("../../apps/web/src/app/api/admin/programmes/cohorts/[id]/report/route.ts");
  await withClient(async (c) => {
    const t = tag("cycles");
    const f = fixture(c, t);
    try {
      const code = t.replace(/[^a-z0-9]/gi, "").slice(-10).toUpperCase();
      const district = await f.row("districts", { name: `D ${t}`, code: `D${code}` });
      const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
      const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: `S${code}`.slice(0, 16) });
      // Active teachers, so _post/024 enrols each in RTT; their enrolments move to an RTT cohort of this test's own, which only its rules apply to.
      const [a, b] = [await f.row("teachers", { school_id: school, full_name: `Angmo ${t}` }), await f.row("teachers", { school_id: school, full_name: `Bilal ${t}` })];
      const cohort = await f.row("cohorts", { programme_id: RTT, code: `Y${code}`, label: `RTT cycles ${t}` });
      const { rows } = await c.query(`UPDATE programme_enrolments SET cohort_id = $2 WHERE programme_id = $3 AND teacher_id = ANY($1::uuid[]) RETURNING id, teacher_id`, [[a, b], cohort, RTT]);
      const enrolment = new Map(rows.map((r) => [r.teacher_id as string, r.id as string]));
      const [ea, eb] = [enrolment.get(a)!, enrolment.get(b)!];
      // Back to RTT-ALL before the cohort goes; the teachers' own cleanup then ends them.
      f.defer(`UPDATE programme_enrolments SET cohort_id = '${RTT_ALL}' WHERE id = ANY($1::uuid[])`, [[ea, eb]]);
      const phase = await f.row("phases", { programme_id: RTT, label: `RTT ${code}`.slice(0, 24), sequence: randomInt(100_000, 2_000_000_000) });
      const term = await f.row("terms", { phase_id: phase, name: "Term 1", sequence: 1 });
      const subject = await f.row("rtt_subjects", { term_id: term, name: `Subject ${t}` });
      const sessions = [] as string[];
      const rules = [] as string[];
      for (const n of [1, 2, 3]) {
        const session = await f.row("rtt_sessions", { rtt_subject_id: subject, sequence: n, title: `Webinar ${n} ${t}`, status: "held" });
        const rule = await f.row("completion_rules", { programme_id: RTT, cohort_id: cohort, label: `Cycle ${n} ${t}`, closes_enrolment: false, min_attendance_pct: 100, active: true });
        await c.query(`INSERT INTO completion_rule_items (rule_id, programme_id, rtt_session_id) VALUES ($1, $2, $3)`, [rule, RTT, session]);
        sessions.push(session);
        rules.push(rule);
      }
      const [cycle1, cycle2, cycle3] = rules as [string, string, string];
      // Run first (the fixture undoes in reverse): the records, then the marks, before the rules and the teachers.
      f.defer(`DELETE FROM rtt_attendance WHERE rtt_session_id = ANY($1::uuid[])`, [sessions]);
      f.defer(`DELETE FROM enrolment_completions WHERE enrolment_id = ANY($1::uuid[])`, [[ea, eb]]);

      const admin = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };
      signIn(admin);
      // Cycle 1 for both and cycle 3 for Angmo by their marks; cycle 2 for Angmo by an administrator, with a reason.
      for (const [session, teacher] of [[sessions[0], a], [sessions[0], b], [sessions[2], a]] as const) {
        await c.query(`INSERT INTO rtt_attendance (rtt_session_id, teacher_id, status, marked_by_user_id) VALUES ($1, $2, 'present', $3)`, [session, teacher, admin.id]);
      }
      const PAGE = `/admin/programmes/cohorts/${cohort}`;
      assert.deepEqual(await outcome(() => completionAction(form({ cohortId: cohort, enrolmentId: ea, outcome: "completed", ruleId: cycle2, reason: "Attended the make-up webinar" }))), { kind: "redirect", location: `${PAGE}?done=completed` });
      // Angmo's third is revoked; her cycle 1 is dated earlier than the others.
      const third = (await c.query(`SELECT id FROM enrolment_completions WHERE enrolment_id = $1 AND rule_id = $2`, [ea, cycle3])).rows[0].id as string;
      assert.deepEqual(await outcome(() => revokeCompletionAction(form({ cohortId: cohort, completionId: third, reason: "Marked in error" }))), { kind: "redirect", location: `${PAGE}?done=revoked` });
      await c.query(`UPDATE enrolment_completions SET completed_on = '2026-09-01' WHERE enrolment_id = $1 AND rule_id = $2`, [ea, cycle1]);
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

      const card = async (teacher: string, locale: "en" | "hi" = "en") => {
        request.locale = locale;
        request.cookies = { "gml-device": "desktop" };
        signIn(admin);
        const html = await render(withAppRouter(await Profile({ params: Promise.resolve({ id: teacher }) })));
        // Each cycle line of the participation card, in order.
        return [...html.matchAll(/data-testid="cycle-completion"[^>]*>([\s\S]*?)<\/div>/g)].map((m) => text(m[1]!).trim());
      };
      const said = async (locale: "en" | "hi") => {
        const say = (await getTranslations({ locale, namespace: "repo" })) as unknown as (key: string, values: Record<string, unknown>) => string;
        return (rule: string, date: string) => say("teacher.cycleCompleted", { rule: `${rule} ${t}`, date });
      };
      const en = await said("en");
      assert.deepEqual(await card(a), [en("Cycle 2", today), en("Cycle 1", "2026-09-01")], "newest first; the revoked third is not hers");
      assert.deepEqual(await card(b), [en("Cycle 1", today)], "a colleague's cycles are her own");
      const hi = await said("hi");
      assert.deepEqual(await card(a, "hi"), [hi("Cycle 2", today), hi("Cycle 1", "2026-09-01")], "in her language");

      // The cohort page's figures for Angmo are the card's: her rule and date first, then `label: date` for the others.
      signIn(admin);
      const res = await GET(new Request("http://app.test/x"), { params: Promise.resolve({ id: cohort }) });
      assert.equal(res.status, 200);
      const [head, ...lines] = (await res.text()).replace(/^\uFEFF/, "").trim().split(/\r?\n/);
      const names = head!.split(",");
      const values = lines.find((l) => l.startsWith(`Angmo ${t},`))!.split(",");
      const row = Object.fromEntries(names.map((n, i) => [n, values[i] ?? ""]));
      const [first, ...others] = row.completed_on!.split("; ");
      assert.deepEqual([`${row.completion_rule}: ${first}`, ...others].sort(), [`Cycle 2 ${t}: ${today}`, `Cycle 1 ${t}: 2026-09-01`].sort(), "the CSV gives her the same two cycles");
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});
