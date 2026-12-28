// MEL M3 + M4: the baseline / endline questionnaire and its availability.
//
// Runs the real lib, actions and pages on the app's own pool (see _mel-world.ts
// for the fixtures and their cleanup). What this pins:
//   - closed until an administrator opens a cohort's window; per cohort and per
//     kind; dates; consent required (received or verified, per window),
//   - drafts: partial saves, overwrite, resume; values 1..5 only, nothing coerced,
//   - submit: all 15 or refused (and the draft kept), final (the database refuses
//     any later change), never duplicated, also in a race,
//   - a close racing a submit is serialised by the window lock,
//   - only her own login; no id taken; administrators and mentors turned away,
//   - the audit row carries no answer,
//   - the pages: nothing pre-selected, no author notes shown, the endline never
//     shows baseline answers, tasks and Home to-dos match availability.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { stubSupabaseServer, render, withAppRouter, openingTags, attr } from "./_ui.js";
import { closeAppDb, signIn, outcome } from "./_server-actions.js";
import { appDb } from "./_review-world.js";
import { allAnswers, melWorld } from "./_mel-world.js";
import { SECTIONS } from "../../packages/shared/src/mel/questionnaire.ts";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const survey = () => import("../../apps/web/src/lib/mel/survey.ts");
const windows = () => import("../../apps/web/src/lib/mel/windows.ts");
const tasksLib = () => import("../../apps/web/src/lib/mel/tasks.ts");
const surveyPage = () => import("../../apps/web/src/app/(authenticated)/programmes/survey/[kind]/page.tsx");
const surveyActions = () => import("../../apps/web/src/app/(authenticated)/programmes/survey/actions.ts");
const err = (r: unknown) => (r as { error?: string }).error;
const answerRows = async (c: import("pg").Client, enrolment: string, kind: string) =>
  (await c.query(`SELECT a.question_id, a.value FROM ascend_survey_answers a JOIN ascend_survey_responses r ON r.id = a.response_id WHERE r.enrolment_id = $1 AND r.kind = $2 ORDER BY a.question_id`, [enrolment, kind])).rows;
const responseRows = async (c: import("pg").Client, enrolment: string) =>
  (await c.query(`SELECT id, kind, status, submitted_at, submitted_by_user_id, instrument_id FROM ascend_survey_responses WHERE enrolment_id = $1 ORDER BY kind`, [enrolment])).rows;

test("closed until an administrator opens it: per cohort, per kind, dates and consent", { skip }, async () => {
  const s = await survey();
  const w = await windows();
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-s1");
    try {
      const me = await x.person("a");
      const other = await x.newCohort("other");
      const actor = { id: me.user, role: "member" };
      const pa = { id: await x.f.user("programme_admin", "pa"), role: "programme_admin" };
      const view = async (kind: "baseline" | "endline" = "baseline") => s.surveyView(appDb(), me.user, kind);

      // Nothing opened: not yet available; nothing can be saved or submitted; both kinds.
      assert.equal((await view()).state, "blocked");
      assert.equal(((await view()) as { reason: string }).reason, "not_yet_available");
      assert.equal(err(await s.saveDraft(appDb(), actor, "baseline", { Q1: 3 })), "not_yet_available");
      assert.equal(err(await s.submitSurvey(appDb(), actor, "baseline", allAnswers())), "not_yet_available");
      assert.equal((await responseRows(c, me.enrolment)).length, 0, "a refused save creates nothing");

      // Only administrators open it.
      for (const who of [actor, { id: await x.f.user("mentor", "m"), role: "mentor" }, { id: await x.f.user("teacher", "t"), role: "teacher" }]) {
        assert.deepEqual(await w.setWindow(appDb(), who, { cohortId: x.cohort, kind: "baseline", action: "open", opensAt: "", closesAt: "", requiresConsent: "received" }), { ok: false, error: "forbidden" });
      }
      const open = (over: Partial<Parameters<typeof w.setWindow>[2]> = {}) =>
        w.setWindow(appDb(), pa, { cohortId: x.cohort, kind: "baseline", action: "open", opensAt: "", closesAt: "", requiresConsent: "received", ...over });
      assert.deepEqual(await open({ kind: "midline" }), { ok: false, error: "invalid" });
      assert.deepEqual(await open({ cohortId: "nope" }), { ok: false, error: "invalid" });
      assert.deepEqual(await open({ requiresConsent: "whatever" }), { ok: false, error: "invalid" });
      assert.deepEqual(await open({ opensAt: "20-12-2026" }), { ok: false, error: "dates" });
      assert.deepEqual(await open({ opensAt: "2030-01-02T10:00", closesAt: "2030-01-01T10:00" }), { ok: false, error: "dates" });
      assert.deepEqual(await open({ closesAt: "2020-01-01T10:00" }), { ok: false, error: "dates" }, "an end already past");
      const rttCohort = (await c.query(`SELECT id FROM cohorts WHERE programme_id = '00000000-0000-0000-0000-000000000101' LIMIT 1`)).rows[0]?.id as string | undefined;
      if (rttCohort) assert.deepEqual(await open({ cohortId: rttCohort }), { ok: false, error: "bad_cohort" });
      assert.equal(Number((await c.query(`SELECT count(*) FROM ascend_survey_windows WHERE cohort_id = $1`, [x.cohort])).rows[0].count), 0);

      // A window that opens in the future is not open yet, and says when.
      assert.deepEqual(await open({ opensAt: "2099-01-01T09:00" }), { ok: true, outcome: "opened" });
      const future = (await view()) as { state: string; reason: string; window: { opensAt: Date } };
      assert.equal(future.reason, "not_yet_available");
      assert.ok(future.window.opensAt.getUTCFullYear() === 2099);
      assert.equal(err(await s.saveDraft(appDb(), actor, "baseline", { Q1: 3 })), "not_yet_available");

      // Open now, but consent is required first (none on file).
      assert.deepEqual(await open(), { ok: true, outcome: "opened" });
      assert.equal(((await view()) as { reason: string }).reason, "consent_needed");
      assert.equal(err(await s.saveDraft(appDb(), actor, "baseline", { Q1: 3 })), "consent_needed");
      await x.consent(me, "received");
      assert.equal((await view()).state, "open");
      assert.deepEqual(await s.saveDraft(appDb(), actor, "baseline", { Q1: 3 }), { ok: true, answered: 1 });

      // This window demands a verified consent: a received one is not enough.
      await open({ requiresConsent: "verified" });
      assert.equal(((await view()) as { reason: string; requires: string }).requires, "verified");
      assert.equal(err(await s.saveDraft(appDb(), actor, "baseline", { Q2: 3 })), "consent_needed");
      await c.query(`UPDATE consent_documents SET status = 'verified', reviewed_at = now() WHERE participant_id = $1`, [me.participant]);
      assert.deepEqual(await s.saveDraft(appDb(), actor, "baseline", { Q2: 3 }), { ok: true, answered: 2 });

      // The endline is a separate window; another cohort's window is not mine.
      assert.equal(((await view("endline")) as { reason: string }).reason, "not_yet_available");
      assert.equal(err(await s.saveDraft(appDb(), actor, "endline", { Q1: 3 })), "not_yet_available");
      await x.openWindow(other, "endline");
      assert.equal(((await view("endline")) as { reason: string }).reason, "not_yet_available", "another cohort's window");

      // Closing: nothing can be saved or submitted; the draft is kept; and it can be opened again.
      assert.deepEqual(await w.setWindow(appDb(), pa, { cohortId: x.cohort, kind: "baseline", action: "close", opensAt: "", closesAt: "", requiresConsent: "received" }), { ok: true, outcome: "closed" });
      assert.deepEqual(await w.setWindow(appDb(), pa, { cohortId: x.cohort, kind: "baseline", action: "close", opensAt: "", closesAt: "", requiresConsent: "received" }), { ok: true, outcome: "unchanged" });
      const closed = (await view()) as { reason: string; response: { answers: Record<string, number> } };
      assert.equal(closed.reason, "closed");
      assert.deepEqual(closed.response.answers, { Q1: 3, Q2: 3 }, "her draft is kept");
      assert.equal(err(await s.saveDraft(appDb(), actor, "baseline", { Q3: 3 })), "closed");
      assert.equal(err(await s.submitSurvey(appDb(), actor, "baseline", allAnswers())), "closed");
      assert.equal(((await answerRows(c, me.enrolment, "baseline")) as unknown[]).length, 2, "the refused submit wrote nothing");
      // Window ended by its own date.
      await c.query(`UPDATE ascend_survey_windows SET status = 'open', opens_at = now() - interval '2 days', closes_at = now() - interval '1 minute' WHERE cohort_id = $1 AND kind = 'baseline'`, [x.cohort]);
      assert.equal(((await view()) as { reason: string }).reason, "closed");
      assert.equal(err(await s.saveDraft(appDb(), actor, "baseline", { Q3: 3 })), "closed");
      assert.deepEqual(await open(), { ok: true, outcome: "opened" });
      assert.equal((await view()).state, "open");

      // The window rows and their audit.
      const audit = (await c.query(`SELECT action, metadata FROM audit_log WHERE entity_type = 'ascend_survey_window' AND metadata->>'cohortId' = $1 ORDER BY created_at`, [x.cohort])).rows;
      assert.ok(audit.some((a) => a.action === "mel.window_opened") && audit.some((a) => a.action === "mel.window_closed"));
      // The database keeps a window's cohort and kind.
      await assert.rejects(c.query(`UPDATE ascend_survey_windows SET kind = 'endline' WHERE cohort_id = $1 AND kind = 'baseline'`, [x.cohort]), (e: { code?: string }) => e.code === "23514");
      const listed = (await w.listWindows(appDb())).filter((r) => r.cohortId === x.cohort);
      assert.deepEqual(listed.map((r) => `${r.kind}:${r.state}`), ["baseline:open", "endline:not_opened"]);
    } finally {
      await x.finish();
    }
  });
});

test("drafts save and resume; values are 1 to 5 and nothing is coerced; submit needs all fifteen and is final", { skip }, async () => {
  const s = await survey();
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-s2");
    try {
      const me = await x.person("a");
      await x.consent(me);
      await x.openWindow(x.cohort, "baseline");
      const actor = { id: me.user, role: "member" };

      assert.deepEqual(await s.saveDraft(appDb(), actor, "baseline", { Q1: 3, Q2: 5 }), { ok: true, answered: 2 });
      assert.deepEqual(await s.saveDraft(appDb(), actor, "baseline", { Q2: 4, Q15: 1 }), { ok: true, answered: 3 });
      assert.deepEqual((await answerRows(c, me.enrolment, "baseline")).map((r) => [r.question_id, r.value]), [["Q1", 3], ["Q15", 1], ["Q2", 4]]);
      const resumed = (await s.surveyView(appDb(), me.user, "baseline")) as { state: string; response: { status: string; answers: Record<string, number> } };
      assert.equal(resumed.state, "open");
      assert.deepEqual(resumed.response.answers, { Q1: 3, Q2: 4, Q15: 1 });

      // Refusals: nothing is changed by them.
      for (const bad of [{ Q1: 0 }, { Q1: 6 }, { Q1: 3.5 }, { Q1: "3" }, { Q16: 3 }, { Q0: 3 }, { q1: 3 }, { Q1: null }, { Q1: [3] }, [3], "x", null, 7]) {
        assert.equal(err(await s.saveDraft(appDb(), actor, "baseline", bad)), "invalid", JSON.stringify(bad));
      }
      assert.equal(err(await s.saveDraft(appDb(), actor, "midline", { Q1: 3 })), "invalid");
      assert.equal(err(await s.submitSurvey(appDb(), actor, "baseline", { Q1: 9 })), "invalid");
      assert.deepEqual(resumed.response.answers, Object.fromEntries((await answerRows(c, me.enrolment, "baseline")).map((r) => [r.question_id, r.value])));
      // The database holds the same line.
      const rid = (await responseRows(c, me.enrolment))[0].id as string;
      for (const value of [0, 6]) await assert.rejects(c.query(`INSERT INTO ascend_survey_answers (response_id, question_id, value) VALUES ($1, 'Q3', $2)`, [rid, value]), (e: { code?: string }) => e.code === "23514");
      await assert.rejects(c.query(`INSERT INTO ascend_survey_answers (response_id, question_id, value) VALUES ($1, 'Q16', 3)`, [rid]), (e: { code?: string }) => e.code === "23514");

      // Fewer than fifteen: refused, with what is missing; her answers stay.
      const partial = (await s.submitSurvey(appDb(), actor, "baseline", { Q3: 2 })) as { ok: boolean; error?: string; missing?: string[] };
      assert.equal(partial.error, "incomplete");
      assert.equal(partial.missing?.length, 11);
      assert.ok(!partial.missing?.includes("Q3"));
      assert.equal((await answerRows(c, me.enrolment, "baseline")).length, 4, "Q3 was kept as part of the draft");
      assert.equal((await responseRows(c, me.enrolment))[0].status, "draft");
      // The database refuses a submit with fewer than 15 too, whoever asks.
      await assert.rejects(c.query(`UPDATE ascend_survey_responses SET status = 'submitted', submitted_at = now() WHERE id = $1`, [rid]), (e: { code?: string; constraint?: string }) => e.code === "23514" && e.constraint === "ascend_survey_response_rules");

      // All fifteen: submitted once.
      const done = await s.submitSurvey(appDb(), actor, "baseline", allAnswers(4));
      assert.equal(done.ok, true);
      const [row] = await responseRows(c, me.enrolment);
      assert.equal(row.status, "submitted");
      assert.ok(row.submitted_at);
      assert.equal(row.submitted_by_user_id, me.user);
      assert.equal((await answerRows(c, me.enrolment, "baseline")).length, 15);
      assert.ok((await answerRows(c, me.enrolment, "baseline")).every((r) => r.value === 4));

      // Final: no second submit, no later save, and the database refuses every change.
      assert.equal(err(await s.submitSurvey(appDb(), actor, "baseline", allAnswers(1))), "already_submitted");
      assert.equal(err(await s.saveDraft(appDb(), actor, "baseline", { Q1: 1 })), "already_submitted");
      assert.equal((await responseRows(c, me.enrolment)).length, 1, "no duplicate response");
      assert.ok((await answerRows(c, me.enrolment, "baseline")).every((r) => r.value === 4), "answers unchanged");
      const refused = (sql: string, params: unknown[] = []) => assert.rejects(c.query(sql, params), (e: { code?: string }) => e.code === "23514");
      await refused(`UPDATE ascend_survey_answers SET value = 1 WHERE response_id = $1 AND question_id = 'Q1'`, [rid]);
      await refused(`DELETE FROM ascend_survey_answers WHERE response_id = $1 AND question_id = 'Q1'`, [rid]);
      await refused(`INSERT INTO ascend_survey_answers (response_id, question_id, value) VALUES ($1, 'Q1', 2)`, [rid]);
      await refused(`UPDATE ascend_survey_responses SET status = 'draft', submitted_at = NULL WHERE id = $1`, [rid]);
      await refused(`UPDATE ascend_survey_responses SET kind = 'endline' WHERE id = $1`, [rid]);
      await refused(`DELETE FROM ascend_survey_responses WHERE id = $1`, [rid]);

      // The audit row: ids, kind, version. No answer.
      const audit = (await c.query(`SELECT action, user_id, metadata FROM audit_log WHERE entity_id = $1`, [rid])).rows;
      assert.deepEqual(audit.map((a) => a.action), ["mel.survey_submitted"]);
      assert.equal(audit[0].user_id, me.user);
      assert.deepEqual(Object.keys(audit[0].metadata).sort(), ["answers", "cohortId", "enrolmentId", "instrument", "kind", "participantId"]);
      assert.equal(audit[0].metadata.instrument, "ascend-confidence-v1");

      // The same instrument for the endline, a separate response; it shows none of the baseline.
      await x.openWindow(x.cohort, "endline");
      const end = (await s.surveyView(appDb(), me.user, "endline")) as { state: string; response: unknown };
      assert.equal(end.state, "open");
      assert.equal(end.response, null);
      assert.equal((await s.submitSurvey(appDb(), actor, "endline", allAnswers(5))).ok, true);
      const both = await responseRows(c, me.enrolment);
      assert.deepEqual(both.map((r) => `${r.kind}:${r.status}`), ["baseline:submitted", "endline:submitted"]);
      assert.equal(both[0].instrument_id, both[1].instrument_id, "one instrument, administered twice");
    } finally {
      await x.finish();
    }
  });
});

test("only her own login answers: administrators, mentors, others' enrolments and closed enrolments are turned away", { skip }, async () => {
  const s = await survey();
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-s3");
    try {
      const a = await x.person("a");
      const b = await x.person("b");
      await x.consent(a);
      await x.consent(b);
      await x.openWindow(x.cohort, "baseline");

      // Roles that are not participants, whatever extra ids they send.
      for (const role of ["programme_admin", "super_admin", "mentor", "observer"]) {
        const login = await x.f.user(role, `r-${role}`);
        assert.equal(err(await s.saveDraft(appDb(), { id: login, role }, "baseline", { Q1: 3 })), "forbidden", role);
        assert.equal(err(await s.submitSurvey(appDb(), { id: login, role }, "baseline", allAnswers())), "forbidden", role);
      }
      // A teacher login with no ASCEND profile; a role claimed that the login row does not have.
      assert.equal(err(await s.saveDraft(appDb(), { id: await x.f.user("teacher", "tt"), role: "teacher" }, "baseline", { Q1: 3 })), "not_found");
      const adminWithProfile = await x.person("adm", { role: "programme_admin" });
      assert.equal(err(await s.saveDraft(appDb(), { id: adminWithProfile.user, role: "member" }, "baseline", { Q1: 3 })), "forbidden");
      // Each participant's answers are her own.
      await s.saveDraft(appDb(), { id: a.user, role: "member" }, "baseline", { Q1: 1 });
      await s.saveDraft(appDb(), { id: b.user, role: "member" }, "baseline", { Q1: 5 });
      assert.deepEqual((await answerRows(c, a.enrolment, "baseline")).map((r) => r.value), [1]);
      assert.deepEqual((await answerRows(c, b.enrolment, "baseline")).map((r) => r.value), [5]);

      // A deactivated login, a deactivated profile.
      const off = await x.person("off");
      await x.consent(off);
      await c.query(`UPDATE users SET active = false WHERE id = $1`, [off.user]);
      assert.equal(err(await s.saveDraft(appDb(), { id: off.user, role: "member" }, "baseline", { Q1: 3 })), "forbidden");
      const dormant = await x.person("dormant", { profile: { active: false } });
      assert.equal(err(await s.saveDraft(appDb(), { id: dormant.user, role: "member" }, "baseline", { Q1: 3 })), "not_found");
      assert.equal((await s.surveyView(appDb(), dormant.user, "baseline")).state, "no_profile");

      // Withdrawn: cannot start or save; her already submitted baseline is still hers to see.
      const gone = await x.person("gone");
      await x.consent(gone);
      assert.equal((await s.submitSurvey(appDb(), { id: gone.user, role: "member" }, "baseline", allAnswers())).ok, true);
      await c.query(`UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date WHERE id = $1`, [gone.enrolment]);
      assert.equal((await s.surveyView(appDb(), gone.user, "baseline")).state, "submitted");
      assert.equal(err(await s.saveDraft(appDb(), { id: gone.user, role: "member" }, "endline", { Q1: 3 })), "not_enrolled");
      const never = await x.person("never", { enrol: false });
      assert.equal(err(await s.saveDraft(appDb(), { id: never.user, role: "member" }, "baseline", { Q1: 3 })), "not_enrolled");
      assert.equal(((await s.surveyView(appDb(), never.user, "baseline")) as { reason: string }).reason, "not_enrolled");
      // A draft on a withdrawn enrolment cannot be submitted: the database refuses even a direct update.
      const late = await x.person("late");
      await x.consent(late);
      await s.saveDraft(appDb(), { id: late.user, role: "member" }, "baseline", allAnswers(2));
      await c.query(`UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date WHERE id = $1`, [late.enrolment]);
      await assert.rejects(c.query(`UPDATE ascend_survey_responses SET status = 'submitted', submitted_at = now() WHERE enrolment_id = $1`, [late.enrolment]), (e: { code?: string }) => e.code === "23514");
      assert.equal(err(await s.submitSurvey(appDb(), { id: late.user, role: "member" }, "baseline")), "not_enrolled");
    } finally {
      await x.finish();
    }
  });
});

test("races: concurrent saves merge without deadlock; a double submit lands once; a submit waits for a close in progress and a close waits for a submit in progress", { skip }, async () => {
  const s = await survey();
  const w = await windows();
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-s4");
    try {
      const me = await x.person("a");
      await x.consent(me);
      await x.openWindow(x.cohort, "baseline");
      const actor = { id: me.user, role: "member" };

      // Two tabs saving different answers at once, from nothing: both land, neither deadlocks.
      const saves = await Promise.all([s.saveDraft(appDb(), actor, "baseline", { Q1: 2, Q2: 2 }), s.saveDraft(appDb(), actor, "baseline", { Q3: 4, Q4: 4 }), s.saveDraft(appDb(), actor, "baseline", { Q5: 5 })]);
      assert.deepEqual(saves.map((r) => r.ok), [true, true, true], JSON.stringify(saves));
      assert.equal((await answerRows(c, me.enrolment, "baseline")).length, 5);
      assert.equal((await responseRows(c, me.enrolment)).length, 1, "one response however many tabs");

      // A double submit: one lands, the other is told it is final.
      const both = await Promise.all([s.submitSurvey(appDb(), actor, "baseline", allAnswers(3)), s.submitSurvey(appDb(), actor, "baseline", allAnswers(3))]);
      assert.deepEqual(both.map((r) => r.ok).sort(), [false, true]);
      assert.equal(err(both.find((r) => !r.ok)), "already_submitted");
      const rid = (await responseRows(c, me.enrolment))[0].id as string;
      assert.equal(Number((await c.query(`SELECT count(*) FROM audit_log WHERE entity_id = $1 AND action = 'mel.survey_submitted'`, [rid])).rows[0].count), 1);

      // An administrator closing the window waits for a submit already holding it, and a submit that starts
      // while the close is pending is refused (deterministic: the close is held open on a second connection).
      const you = await x.person("b");
      await x.consent(you);
      const blocker = await connect();
      try {
        await blocker.query("BEGIN");
        await blocker.query(`SELECT id FROM ascend_survey_windows WHERE cohort_id = $1 AND kind = 'baseline' FOR UPDATE`, [x.cohort]);
        await blocker.query(`UPDATE ascend_survey_windows SET status = 'closed' WHERE cohort_id = $1 AND kind = 'baseline'`, [x.cohort]);
        let settled = false;
        const submit = s.submitSurvey(appDb(), { id: you.user, role: "member" }, "baseline", allAnswers(3)).then((r) => ((settled = true), r));
        await new Promise((r) => setTimeout(r, 400));
        assert.equal(settled, false, "the submit waits for the close to finish");
        await blocker.query("COMMIT");
        assert.equal(err(await submit), "closed", "and then sees the window closed");
        assert.equal((await responseRows(c, you.enrolment)).filter((r) => r.status === "submitted").length, 0);
      } finally {
        await blocker.end().catch(() => undefined);
      }
      // Reopened, she can submit; and an administrator's close and her submit racing always end consistently.
      await w.setWindow(appDb(), { id: await x.f.user("programme_admin", "pa"), role: "programme_admin" }, { cohortId: x.cohort, kind: "baseline", action: "open", opensAt: "", closesAt: "", requiresConsent: "received" });
      const pa = { id: await x.f.user("programme_admin", "pa2"), role: "programme_admin" };
      const [raced, closed] = await Promise.all([
        s.submitSurvey(appDb(), { id: you.user, role: "member" }, "baseline", allAnswers(3)),
        w.setWindow(appDb(), pa, { cohortId: x.cohort, kind: "baseline", action: "close", opensAt: "", closesAt: "", requiresConsent: "received" }),
      ]);
      assert.equal(closed.ok, true);
      const submittedNow = (await responseRows(c, you.enrolment)).filter((r) => r.status === "submitted").length;
      assert.equal(submittedNow, raced.ok ? 1 : 0, "a submit that reported success is stored; one that was refused is not");
      if (!raced.ok) assert.equal(err(raced), "closed");

      // A close waits for a submit that has already passed the window check (deterministic: the submit is held
      // at her response row by a second connection). Her consent here is a general one: the gate accepts it.
      const third = await x.person("c");
      await x.consent(third, "verified", null);
      await w.setWindow(appDb(), pa, { cohortId: x.cohort, kind: "baseline", action: "open", opensAt: "", closesAt: "", requiresConsent: "verified" });
      await s.saveDraft(appDb(), { id: third.user, role: "member" }, "baseline", allAnswers(2));
      const holder = await connect();
      try {
        await holder.query("BEGIN");
        await holder.query(`SELECT id FROM ascend_survey_responses WHERE enrolment_id = $1 AND kind = 'baseline' FOR UPDATE`, [third.enrolment]);
        let submitDone = false;
        let closeDone = false;
        const submitting = s.submitSurvey(appDb(), { id: third.user, role: "member" }, "baseline").then((r) => ((submitDone = true), r));
        await new Promise((r) => setTimeout(r, 400));
        const closing = w.setWindow(appDb(), pa, { cohortId: x.cohort, kind: "baseline", action: "close", opensAt: "", closesAt: "", requiresConsent: "received" }).then((r) => ((closeDone = true), r));
        await new Promise((r) => setTimeout(r, 400));
        assert.deepEqual([submitDone, closeDone], [false, false], "the submit waits on her row; the close waits on the submit");
        await holder.query("COMMIT");
        const [sent, shut] = await Promise.all([submitting, closing]);
        assert.equal(sent.ok, true, "the submit had passed the check before the close was asked");
        assert.deepEqual(shut, { ok: true, outcome: "closed" });
        assert.equal((await responseRows(c, third.enrolment))[0].status, "submitted");
        assert.equal(((await s.surveyView(appDb(), you.user, "baseline")) as { reason?: string }).reason, "closed");
      } finally {
        await holder.end().catch(() => undefined);
      }
    } finally {
      await x.finish();
    }
  });
});

test("pages and actions: nothing pre-selected, no author notes, the same gate as the lib; tasks and Home to-dos match availability", { skip }, async () => {
  const page = await surveyPage();
  const { saveDraftAction, submitSurveyAction } = await surveyActions();
  const { participantTasks } = await tasksLib();
  const programmesPage = await import("../../apps/web/src/app/(authenticated)/programmes/page.tsx");
  const { programmeTodos } = await import("../../apps/web/src/app/(authenticated)/dashboard/programme-todos.ts");
  const { getTranslations } = await import("next-intl/server");
  await withClient(async (c) => {
    const x = await melWorld(c, "mel-s5");
    try {
      const me = await x.person("a");
      const mine = { id: me.user, role: "member", email: `a.${x.t}@example.test` };
      const html = async (run: () => Promise<unknown>) => String(((await outcome(async () => render(withAppRouter(await run())))) as { value: unknown }).value);
      const render_ = (kind: string) => html(() => page.default({ params: Promise.resolve({ kind }) }));
      signIn(mine);

      // Closed by default: a message, no form; the tasks say "not yet available".
      let out = await render_("baseline");
      assert.ok(out.includes('data-survey-state="not_yet_available"') && !out.includes("data-survey-form"));
      let tasks = (await participantTasks(appDb(), me.user))!;
      assert.deepEqual(tasks.map((k) => `${k.key}:${k.state}`), ["consent:not_started", "baseline:not_yet_available", "endline:not_yet_available"]);
      // Unknown kind: 404. An administrator has no questionnaire.
      assert.deepEqual(await outcome(async () => page.default({ params: Promise.resolve({ kind: "midline" }) })), { kind: "notFound" });
      signIn({ id: await x.f.user("programme_admin", "pa"), role: "programme_admin" });
      assert.deepEqual(await outcome(async () => page.default({ params: Promise.resolve({ kind: "baseline" }) })), { kind: "notFound" });
      signIn(mine);

      // Open, but consent first: a message with a link to the consent form.
      await x.openWindow(x.cohort, "baseline");
      out = await render_("baseline");
      assert.ok(out.includes('data-survey-state="consent_needed"') && out.includes('href="/programmes/consent"'));
      assert.equal(((await outcome(() => saveDraftAction("baseline", { Q1: 3 }))) as { value: { ok: boolean; error?: string } }).value.error, "consent_needed");

      // Consent on file: the form. Nothing pre-selected; instructions shown; author notes not.
      await x.consent(me);
      out = await render_("baseline");
      assert.ok(out.includes("data-survey-form"));
      // The progress bar has a name a screen reader can say (axe aria-progressbar-name): the visible "answered" text.
      const bar = openingTags(out, "div").find((tg) => attr(tg, "role") === "progressbar");
      assert.ok(bar && (attr(bar, "aria-label") ?? "").length > 0, "the questionnaire's progress bar is named");
      const radios = openingTags(out, "input").filter((tg) => attr(tg, "type") === "radio");
      assert.equal(radios.length, SECTIONS[0]!.questions.length * 5, "the first section only: each question with five options");
      assert.equal(radios.filter((tg) => /\bchecked\b/.test(tg)).length, 0, "nothing is pre-selected");
      assert.ok(out.includes("There are no right or wrong answers"));
      assert.ok(!out.includes("For endline administration") && !out.includes("Likert"), "the authors' notes are not shown");
      tasks = (await participantTasks(appDb(), me.user))!;
      assert.equal(tasks.find((k) => k.key === "baseline")!.state, "not_started");

      // Saved draft: resumes, ticked; tasks say in progress; Home has a to-do; the programmes page lists the task.
      assert.deepEqual((await outcome(() => saveDraftAction("baseline", { Q1: 4, Q2: 2 }))) as unknown, { kind: "returned", value: { ok: true, answered: 2 } });
      out = await render_("baseline");
      assert.equal(openingTags(out, "input").filter((tg) => attr(tg, "type") === "radio" && /\bchecked\b/.test(tg)).length, 2);
      assert.equal((await participantTasks(appDb(), me.user))!.find((k) => k.key === "baseline")!.state, "in_progress");
      const todos = await programmeTodos(await getTranslations("home.dashboard"), me.user, () => "d");
      assert.ok(todos.some((td) => td.id === "mel:baseline" && td.href === "/programmes/survey/baseline"), JSON.stringify(todos));
      const list = await html(() => programmesPage.default());
      assert.ok(list.includes('data-task="baseline"') && list.includes('data-state="in_progress"') && list.includes('href="/programmes/survey/baseline"'));

      // Submit through the action; the page shows the confirmation and her answers; the endline shows none of them.
      assert.equal(((await outcome(() => submitSurveyAction("baseline", { Q1: 4, Q2: 2 }))) as { value: { ok: boolean; error?: string } }).value.error, "incomplete");
      assert.deepEqual((await outcome(() => submitSurveyAction("baseline", allAnswers(4)))) as unknown, { kind: "returned", value: { ok: true } });
      out = await render_("baseline");
      assert.ok(out.includes('data-survey-state="submitted"') && !out.includes("data-survey-form"));
      assert.ok(out.includes('data-answer="Q1"') && out.includes('data-value="4"'));
      assert.deepEqual(((await participantTasks(appDb(), me.user))!).map((k) => `${k.key}:${k.state}`), ["consent:awaiting_verification", "baseline:submitted", "endline:not_yet_available"]);
      await x.openWindow(x.cohort, "endline");
      out = await render_("endline");
      assert.ok(out.includes("data-survey-form") && !out.includes("data-answer="), "no baseline answers on the endline");
      assert.equal(openingTags(out, "input").filter((tg) => attr(tg, "type") === "radio" && /\bchecked\b/.test(tg)).length, 0);

      // Administrators cannot use the participant actions.
      signIn({ id: await x.f.user("programme_admin", "pa2"), role: "programme_admin" });
      assert.deepEqual(await outcome(() => submitSurveyAction("endline", allAnswers(2))), { kind: "redirect", location: "/forbidden" });
      signIn(null);
      assert.equal((await outcome(() => saveDraftAction("endline", { Q1: 3 }))).kind, "redirect");
    } finally {
      signIn(null);
      await x.finish();
    }
  });
});
