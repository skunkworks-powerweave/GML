// Recording completion (spec 172, AR-01): the cohort page and its action.
//
// An admin records an open enrolment as completed, or not completed with a
// reason. The indicators -- missed sessions, required tasks not done, consent
// not verified -- are shown and audited, never a gate. Closed enrolments take
// nothing; non-admins never reach the page.
// Nobody records the outcome of her own enrolment, as its participant or teacher.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import "./_ui.js";
import { render, withAppRouter, openingTags, attr, decodeEntities, request } from "./_ui.js";
import { signIn, outcome, form, closeAppDb } from "./_server-actions.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");

test("an admin records outcomes beside the indicators; each is audited with them", { skip }, async () => {
  const page = await import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/page.tsx");
  const { completionAction } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/actions.ts");
  await withClient(async (c) => {
    const t = tag("complete");
    const f = fixture(c, t);
    try {
      const programme = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `ASC ${t}`, workflow: "tracking" });
      const cohort = await f.row("cohorts", { programme_id: programme, code: "C1", label: `Cohort ${t}` });
      const enrol = async (name: string) =>
        f.row("programme_enrolments", { programme_id: programme, cohort_id: cohort, ascend_participant_id: await f.row("ascend_participants", { full_name: `${name} ${t}`, institution_kind: "na" }) });
      const dolma = await enrol("Dolma");
      const tsering = await enrol("Tsering");
      const session = await f.row("rtt_sessions", { programme_id: programme, cohort_id: cohort, sequence: 1, title: `S ${t}`, status: "held", scheduled_at: new Date(Date.now() - 86_400_000) });
      f.defer(`DELETE FROM rtt_attendance WHERE rtt_session_id = $1`, [session]);
      await c.query(`INSERT INTO rtt_attendance (rtt_session_id, enrolment_id, status) VALUES ($1, $2, 'present'), ($1, $3, 'absent')`, [session, dolma, tsering]);
      await f.row("assignments", { programme_id: programme, title: `Capstone ${t}`, kind: "capstone", required_for_completion: true });
      const admin = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };
      const PAGE = `/admin/programmes/cohorts/${cohort}`;
      const view = async () => {
        signIn(admin);
        const r = await outcome(async () => render(withAppRouter(await page.default({ params: Promise.resolve({ id: cohort }), searchParams: Promise.resolve({}) }))));
        return String((r as { value: unknown }).value);
      };
      const act = (fields: Record<string, string>, who = admin) => {
        signIn(who);
        return outcome(() => completionAction(form({ cohortId: cohort, ...fields })));
      };

      const html = await view();
      assert.deepEqual(new Set(openingTags(html, "li").map((tg) => attr(tg, "data-enrolment-id")).filter(Boolean)), new Set([dolma, tsering]));
      const plain = text(html);
      assert.match(plain, /1 session missed or not marked/, "Tsering was absent");
      // Each row counts the cohort's held sessions with their plural: one session held reads "of 1 session".
      assert.ok(plain.includes("1 of 1 session ·") && plain.includes("0 of 1 session ·") && !plain.includes("of 1 sessions"));
      request.locale = "hi";
      assert.ok(text(await view()).includes("1 सत्र में से 1 उपस्थित"));
      request.locale = "bo";
      assert.ok(text(await view()).includes("དུས་ཚོད་ 1 ནང་ནས་ 1"));
      request.locale = "en";
      assert.match(plain, /1 required task not done/);
      assert.match(plain, /No consent form/);

      assert.deepEqual(await act({ enrolmentId: tsering, outcome: "not_completed" }), { kind: "redirect", location: `${PAGE}?error=reason_required` });
      assert.deepEqual(await act({ enrolmentId: tsering, outcome: "not_completed", reason: "Left the post" }), { kind: "redirect", location: `${PAGE}?done=not_completed` });
      assert.deepEqual(await act({ enrolmentId: dolma, outcome: "completed" }), { kind: "redirect", location: `${PAGE}?done=completed` }, "indicators warn, never block");
      const rows = (await c.query(`SELECT id, status, ended_on IS NOT NULL AS ended, status_reason, status_changed_by_user_id FROM programme_enrolments WHERE id = ANY($1)`, [[dolma, tsering]])).rows;
      const by = new Map(rows.map((r) => [r.id, r]));
      assert.equal(by.get(dolma).status, "completed");
      assert.equal(by.get(tsering).status_reason, "Left the post");
      assert.ok(by.get(dolma).ended && by.get(dolma).status_changed_by_user_id === admin.id);
      const audit = (await c.query(`SELECT metadata FROM audit_log WHERE action = 'programme_enrolment.completion_recorded' AND entity_id = $1`, [dolma])).rows;
      assert.equal(audit.length, 1);
      assert.deepEqual(audit[0].metadata.indicators.sort(), ["consent", "tasksOpen"], "the warnings that stood when it was recorded");

      assert.deepEqual(await act({ enrolmentId: dolma, outcome: "completed" }), { kind: "redirect", location: `${PAGE}?error=not_open` }, "a closed enrolment takes nothing");
      assert.deepEqual(await act({ enrolmentId: dolma, outcome: "completed" }, { id: await f.user("member", "m"), role: "member" }), { kind: "redirect", location: "/forbidden" });
    } finally {
      request.locale = "en";
      signIn(null);
      await f.cleanup();
    }
  });
});

test("the cohort report: the page's figures as a CSV, for admins only, audited", { skip }, async () => {
  const { GET } = await import("../../apps/web/src/app/api/admin/programmes/cohorts/[id]/report/route.ts");
  await withClient(async (c) => {
    const t = tag("report");
    const f = fixture(c, t);
    try {
      const programme = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `ASC ${t}`, workflow: "tracking" });
      const cohort = await f.row("cohorts", { programme_id: programme, code: "V01", label: `Cohort ${t}` });
      const enrolment = await f.row("programme_enrolments", { programme_id: programme, cohort_id: cohort, ascend_participant_id: await f.row("ascend_participants", { full_name: `Dolma ${t}`, hindi_name: "डोल्मा", institution_kind: "na" }) });
      const session = await f.row("rtt_sessions", { programme_id: programme, cohort_id: cohort, sequence: 1, title: `S ${t}`, status: "held", scheduled_at: new Date(Date.now() - 86_400_000) });
      f.defer(`DELETE FROM rtt_attendance WHERE rtt_session_id = $1`, [session]);
      await c.query(`INSERT INTO rtt_attendance (rtt_session_id, enrolment_id, status) VALUES ($1, $2, 'present')`, [session, enrolment]);
      const get = (who: { id: string; role: string } | null) => {
        signIn(who);
        return GET(new Request("http://app.test/x"), { params: Promise.resolve({ id: cohort }) });
      };
      assert.equal((await get(null)).status, 401);
      assert.equal((await get({ id: await f.user("member", "m"), role: "member" })).status, 403);
      const admin = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };
      const res = await get(admin);
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-disposition") ?? "", /cohort-V01-report\.csv/);
      const bytes = Buffer.from(await res.arrayBuffer());
      assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], "a byte order mark (text() would strip it)");
      const [header, row] = bytes.subarray(3).toString("utf8").trim().split(/\r?\n/);
      assert.match(header!, /^name,status,sessions_held,attended/);
      assert.match(row!, new RegExp(`^Dolma ${t},active,1,1,0,0,0,`));
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'programme.report_exported' AND entity_id = $1`, [cohort])).rows[0].n, 1);
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

// SEC-7: plan E.8, no self-review. An admin who is also a participant, or a teacher, recorded her own outcome.
test("SEC-7: nobody records the outcome of her own enrolment, as its participant or its teacher (own_request), said in words on the cohort page; another admin does", { skip }, async () => {
  const page = await import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/page.tsx");
  const { completionAction } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/actions.ts");
  const { loadMessages } = await import("../../apps/web/src/i18n/config.ts");
  await withClient(async (c) => {
    const t = tag("complete-self");
    const f = fixture(c, t);
    try {
      const programme = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `ASC ${t}`, workflow: "tracking" });
      const cohort = await f.row("cohorts", { programme_id: programme, code: "C1", label: `Cohort ${t}` });
      const pa = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };
      const pb = { id: await f.user("programme_admin", "pb"), role: "programme_admin" };
      const district = await f.row("districts", { name: `D ${t}`, code: t.slice(-12) });
      const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
      const school = await f.row("schools", { zone_id: zone, name: `School ${t}`, code: `s${t.slice(-11)}` });
      // Hers as a participant; his as a teacher (a teacher can be enrolled in a tracking programme at the database); a stranger's.
      const asParticipant = await f.row("programme_enrolments", {
        programme_id: programme,
        cohort_id: cohort,
        ascend_participant_id: await f.row("ascend_participants", { full_name: `Pema ${t}`, institution_kind: "na", user_id: pa.id }),
      });
      const asTeacher = await f.row("programme_enrolments", {
        programme_id: programme,
        cohort_id: cohort,
        teacher_id: await f.row("teachers", { school_id: school, full_name: `Tenzin ${t}`, user_id: pb.id }),
      });
      const stranger = await f.row("programme_enrolments", {
        programme_id: programme,
        cohort_id: cohort,
        ascend_participant_id: await f.row("ascend_participants", { full_name: `Dolma ${t}`, institution_kind: "na" }),
      });
      const PAGE = `/admin/programmes/cohorts/${cohort}`;
      const act = (who: { id: string; role: string }, enrolmentId: string, fields: Record<string, string> = {}) => {
        signIn(who);
        return outcome(() => completionAction(form({ cohortId: cohort, enrolmentId, outcome: "completed", ...fields })));
      };
      const state = async (id: string) =>
        (await c.query(`SELECT status, status_changed_by_user_id FROM programme_enrolments WHERE id = $1`, [id])).rows[0] as { status: string; status_changed_by_user_id: string | null };
      const audits = async (id: string) =>
        (await c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'programme_enrolment.completion_recorded' AND entity_id = $1`, [id])).rows[0].n as number;

      const own = { kind: "redirect", location: `${PAGE}?error=own_request` };
      assert.deepEqual(await act(pa, asParticipant), own, "as the participant");
      assert.deepEqual(await act(pa, asParticipant, { outcome: "not_completed", reason: "Left" }), own, "not completed too");
      assert.deepEqual(await act(pb, asTeacher), own, "as the teacher");
      for (const id of [asParticipant, asTeacher]) {
        assert.deepEqual(await state(id), { status: "active", status_changed_by_user_id: null }, "nothing changed");
        assert.equal(await audits(id), 0);
      }

      // Not hers: the other admin records hers, and she records his and a stranger's.
      assert.deepEqual(await act(pb, asParticipant), { kind: "redirect", location: `${PAGE}?done=completed` });
      assert.deepEqual(await act(pa, asTeacher), { kind: "redirect", location: `${PAGE}?done=completed` });
      assert.deepEqual(await act(pa, stranger), { kind: "redirect", location: `${PAGE}?done=completed` });
      assert.equal((await state(asParticipant)).status_changed_by_user_id, pb.id);

      // The cohort page says it in her language.
      try {
        for (const locale of ["en", "hi", "bo"] as const) {
          request.locale = locale;
          signIn(pa);
          const r = await outcome(async () => render(withAppRouter(await page.default({ params: Promise.resolve({ id: cohort }), searchParams: Promise.resolve({ error: "own_request" }) }))));
          const said = ((loadMessages(locale) as any).admin.cohort.error.own_request) as string;
          assert.ok(said.length > 0, locale);
          assert.ok(String((r as { value: unknown }).value).includes(said), `${locale}: the page shows the sentence`);
        }
      } finally {
        request.locale = "en";
      }
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});
