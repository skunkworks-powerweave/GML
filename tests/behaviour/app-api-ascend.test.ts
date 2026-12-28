// The ASCEND routes of the phone app (spec 174, F3 and F4), executed: each real
// route with a bearer token beside the function the website's page calls, on one
// database, for a participant, a reviewer, an administrator and a stranger.
// Expired, deactivated and password-due logins are in app-api-access and
// app-api-session, which walk EVERY_ROUTE. All text is invented.

import { appProvider, closeAppDb, consoleOf, freshIp, phone, resetRequest, screen, webRequire, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { needsDatabase } from "./_harness.js";
import { decodeEntities, render, withAppRouter } from "./_ui.js";
import { answersOf, ASCEND, workbookWorld, type Person, type Workbook } from "./_workbook-world.js";
import { allAnswers } from "./_mel-world.js";
import type { ConsentResponse, ConsentSent, NotificationsResponse, ProgressResponse, ReviewResponse, ReviewsResponse, SurveyResponse } from "../../packages/shared/src/api-contracts/app/ascend.ts";

const skip = needsDatabase();
type Who = { id: string; role: string; token: string };

let p: AppProvider;
let x: Awaited<ReturnType<typeof workbookWorld>>;
let task: Workbook;
let me: Person, other: Person;
let mine: Who, theirs: Who, admin: Who, trainer: Who, stranger: Who;
let session: string, approvalMine: string, approvalOther: string, fileId: string, otherCohort: string;
const appDb = () => (webRequire("@gml/db") as typeof import("@gml/db")).db as never;
const actor = (w: Who) => ({ id: w.id, role: w.role }) as never;

/** Her password at the provider, for the browser. */
let web: { email: string; password: string };
const signedIn = async (id: string): Promise<Who> => {
  const { accessToken, user } = await p.signedIn(id);
  web ??= user;
  return { id, token: accessToken, role: (await p.pg.query("SELECT role FROM users WHERE id = $1", [id])).rows[0].role };
};
const ok = <T>(r: { status: number; error?: string; body: T }): T => {
  assert.equal(r.status, 200, r.error);
  return r.body;
};
const refused = (r: { status: number; error?: string }) => `${r.status} ${r.error}`;

before(async () => {
  if (skip) return;
  p = await appProvider();
  x = await workbookWorld(p.pg, "appasc");
  task = await x.workbook("approve");
  otherCohort = await x.newCohort("other");
  const second = await x.release(task.activity, task.version, "approve", { cohort: otherCohort });
  me = await x.person("asc");
  other = await x.person("elsewhere", { cohortId: otherCohort });
  await x.consent(me);
  await x.consent(other);
  session = await x.f.row("rtt_sessions", { programme_id: ASCEND, cohort_id: x.cohort, sequence: 1, title: `Session ${x.t}`, type: "online", scheduled_at: "2030-01-15T04:30:00Z", status: "scheduled" });

  mine = await signedIn(me.user);
  theirs = await signedIn(other.user);
  admin = await signedIn(x.admin);
  const trainerId = await x.f.user("member", "trainer");
  await x.f.row("programme_staff", { user_id: trainerId, programme_id: ASCEND, cohort_id: x.cohort, staff_role: "trainer", reviews_submissions: true });
  trainer = await signedIn(trainerId);
  stranger = await signedIn(await x.f.user("observer", "stranger"));

  // Each participant sends her workbook attempt for review, as the website does.
  const { submitWorkbookAttempt } = await import("../../apps/web/src/lib/workbook/submit.ts");
  const send = async (who: Who, person: Person, w: Workbook) => {
    const answers = answersOf(`Invented answer of ${person.name}`);
    await x.draft(person, w, answers);
    const r = await submitWorkbookAttempt(appDb(), actor(who), { enrolmentId: person.enrolment, activityId: w.activity, versionId: w.version, attempt: 1, baseRevision: 0, answers, submitKey: randomUUID() } as never);
    assert.ok((r as { ok: boolean }).ok, JSON.stringify(r));
    return (await p.pg.query("SELECT a.id, s.id AS submission FROM approvals a JOIN assignment_submissions s ON s.id = a.item_id WHERE s.enrolment_id = $1", [person.enrolment])).rows[0];
  };
  const a = await send(mine, me, task);
  approvalMine = a.id;
  approvalOther = (await send(theirs, other, { ...task, ...second, cohort: otherCohort })).id;
  // A file on her attempt, as one added on the website.
  fileId = (
    await p.pg.query(`INSERT INTO files (bucket, object_key, mime_type, kind, status, owner_user_id) VALUES ('documents', $1, 'image/jpeg', 'attachment', 'stored', $2) RETURNING id`, [
      `assignment/${x.t}/a.jpg`, me.user,
    ])
  ).rows[0].id;
  await p.pg.query("SET session_replication_role = replica");
  await p.pg.query("INSERT INTO assignment_submission_files (submission_id, file_id) VALUES ($1, $2)", [a.submission, fileId]);
  await p.pg.query("SET session_replication_role = origin");
});

after(async () => {
  if (skip) return;
  const users = [mine.id, theirs.id, admin.id, trainer.id, stranger.id];
  x.f.defer("DELETE FROM notifications WHERE user_id = ANY($1::uuid[])", [users]);
  x.f.defer("DELETE FROM assignment_submission_files WHERE file_id = $1", [fileId]);
  x.f.defer("DELETE FROM files WHERE id = $1", [fileId]);
  await x.finish();
  await p.close();
  await closeAppDb();
});

test("bootstrap carries her ASCEND record as My record has it, and says who reviews", { skip }, async () => {
  const b = ok(await phone.bootstrap(mine.token));
  const { myRecord } = await import("../../apps/web/src/lib/learning/record.ts");
  const rec = await myRecord(appDb(), actor(mine));
  assert.ok(rec.programmes.length && rec.assignments.length);
  assert.deepEqual(b.record.programmes.map((r) => [r.enrolmentId, r.status, r.attended, r.held, r.phases.length]), rec.programmes.map((r) => [r.enrolmentId, r.status, r.attended, r.sessions.held, r.phases.length]));
  assert.deepEqual(b.record.assignments, rec.assignments.map((r) => ({ id: r.id, title: r.title, status: r.status, at: r.at.toISOString() })));
  assert.deepEqual(b.record.workbook.map((r) => [r.versionNo, r.date]), rec.workbook.map((r) => [r.versionNo, r.date.toISOString()]));
  assert.ok(b.sessions.some((s) => s.id === session));
  assert.deepEqual([b.reviewer, ok(await phone.bootstrap(trainer.token)).reviewer, ok(await phone.bootstrap(admin.token)).reviewer], [false, true, true]);
  const none = ok(await phone.bootstrap(stranger.token));
  assert.deepEqual([none.record, none.sessions, none.reviewer], [{ programmes: [], workbook: [], assignments: [] }, [], false]);

  await x.setStatus(me, "withdrawn");
  const gone = ok(await phone.bootstrap(mine.token));
  assert.deepEqual(gone.sessions, [], "withdrawn: no sessions, as on the website");
  assert.equal(gone.record.programmes[0]!.status, "withdrawn");
  await x.setStatus(me, "active");
});

test("reviews: the queue is listApprovals', one attempt is what submissionForReview says", { skip }, async () => {
  const { listApprovals } = await import("../../apps/web/src/lib/approvals/index.ts");
  const { submissionForReview } = await import("../../apps/web/src/lib/programmes/submission.ts");
  for (const who of [admin, trainer]) {
    const list = ok<ReviewsResponse>(await screen("GET", "reviews", { token: who.token }));
    const real = await listApprovals(appDb(), actor(who), { itemType: "assignment_submission" });
    assert.deepEqual(list.items.map((i) => [i.id, i.title, i.who, i.sentBy]), real.map((r) => [r.id, r.summary?.title ?? "", r.summary?.subtitle ?? null, r.submittedBy]));
  }
  const ids = async (who: Who) => ok<ReviewsResponse>(await screen("GET", "reviews", { token: who.token })).items.map((i) => i.id);
  assert.ok((await ids(admin)).includes(approvalMine) && (await ids(admin)).includes(approvalOther));
  assert.deepEqual([(await ids(trainer)).includes(approvalMine), (await ids(trainer)).includes(approvalOther)], [true, false], "her own cohort only");

  const one = ok<ReviewResponse>(await screen("GET", `reviews/${approvalMine}`, { token: trainer.token }));
  const item = (await p.pg.query("SELECT item_id FROM approvals WHERE id = $1", [approvalMine])).rows[0].item_id;
  const real = (await submissionForReview(appDb(), item))!;
  // Who read whose attempt, as the website records it; never a word of it.
  const read = (await p.pg.query("SELECT entity_type, metadata FROM audit_log WHERE action = 'assignment.answers_read' AND user_id = $1 AND entity_id = $2", [trainer.id, item])).rows;
  assert.deepEqual(read.map((r) => [r.entity_type, r.metadata.enrolmentId]), [["assignment_submission", me.enrolment]]);
  assert.doesNotMatch(JSON.stringify(read), /Invented/);
  assert.deepEqual([one.status, one.own, one.decisions], ["pending", false, ["approved", "changes_requested"]]);
  assert.deepEqual(
    [one.attempt.title, one.attempt.who, one.attempt.number, one.attempt.answers, one.attempt.version, one.attempt.files.map((f) => f.id), one.attempt.withheld],
    [real.title, real.who, real.attempt, real.answers, JSON.parse(JSON.stringify(real.version)), [fileId], false],
  );
  assert.deepEqual(ok<ReviewResponse>(await screen("GET", `reviews/${approvalMine}`, { token: admin.token })).decisions, ["approved", "changes_requested", "rejected"]);

  for (const who of [mine, stranger]) {
    assert.equal(refused(await screen("GET", "reviews", { token: who.token })), "403 forbidden");
    assert.equal(refused(await screen("GET", `reviews/${approvalMine}`, { token: who.token })), "403 forbidden");
    assert.equal(refused(await screen("POST", `reviews/${approvalMine}/decision`, { token: who.token, json: { decision: "approved", comment: null } })), "403 forbidden");
  }
  assert.equal(refused(await screen("GET", `reviews/${approvalOther}`, { token: trainer.token })), "404 not_found", "another cohort's");
  assert.equal(refused(await screen("GET", "reviews/nonsense", { token: admin.token })), "404 not_found");
  // Only attempts at tasks: any other kind of request is not there, for an administrator either.
  const account = (await p.pg.query("INSERT INTO approvals (item_type, item_id) VALUES ('account_request', $1) RETURNING id", [randomUUID()])).rows[0].id;
  try {
    assert.equal(refused(await screen("GET", `reviews/${account}`, { token: admin.token })), "404 not_found");
    assert.equal(refused(await screen("POST", `reviews/${account}/decision`, { token: admin.token, json: { decision: "approved", comment: null } })), "404 not_found");
    assert.equal((await p.pg.query("SELECT status FROM approvals WHERE id = $1", [account])).rows[0].status, "pending");
  } finally {
    await p.pg.query("DELETE FROM approvals WHERE id = $1", [account]);
  }
});

test("a file of an attempt goes through openDocument: owner and reviewer, audited, nobody else", { skip }, async () => {
  const { storage } = await import("../../apps/web/src/lib/video/storage.ts");
  const was = storage.stream;
  storage.stream = (async () => ({ body: new Response("jpeg-bytes").body, size: 10 })) as never;
  try {
    const views = async () => Number((await p.pg.query("SELECT count(*) FROM audit_log WHERE action = 'document.viewed' AND user_id = ANY($1::uuid[])", [[mine.id, trainer.id, admin.id]])).rows[0].count);
    const before = await views();
    for (const who of [mine, trainer, admin]) {
      const r = await screen("GET", `documents/${fileId}`, { token: who.token });
      assert.deepEqual([r.status, r.raw, r.headers.get("content-type"), r.headers.get("cache-control")], [200, "jpeg-bytes", "image/jpeg", "private, no-store"]);
    }
    assert.equal((await views()) - before, 3);
    for (const who of [theirs, stranger]) assert.equal(refused(await screen("GET", `documents/${fileId}`, { token: who.token })), "404 not_found");
    assert.equal(refused(await screen("GET", "documents/nonsense", { token: mine.token })), "404 not_found");
  } finally {
    storage.stream = was;
  }
});

test("a decision is decideApproval's: a comment for changes, never her own work, once", { skip }, async () => {
  const decide = (who: Who, id: string, decision: string, comment: string | null = null) => screen("POST", `reviews/${id}/decision`, { token: who.token, json: { decision, comment } });
  assert.equal(refused(await decide(trainer, approvalMine, "changes_requested")), "400 comment_required");
  assert.equal(refused(await decide(trainer, approvalMine, "rejected", "Invented reason")), "403 decision_not_allowed");
  assert.equal(refused(await decide(trainer, approvalOther, "approved")), "403 not_allowed", "another cohort's");

  // A reviewer who also learns: her own attempt is not in her queue, and is not hers to decide.
  await p.pg.query("UPDATE approvals SET submitted_by_user_id = $2 WHERE id = $1", [approvalMine, trainer.id]);
  assert.equal(ok<ReviewResponse>(await screen("GET", `reviews/${approvalMine}`, { token: trainer.token })).own, true);
  assert.ok(!ok<ReviewsResponse>(await screen("GET", "reviews", { token: trainer.token })).items.some((i) => i.id === approvalMine));
  assert.equal(refused(await decide(trainer, approvalMine, "approved")), "403 own_request");
  await p.pg.query("UPDATE approvals SET submitted_by_user_id = $2 WHERE id = $1", [approvalMine, mine.id]);

  assert.equal(ok<{ decision: string }>(await decide(trainer, approvalMine, "changes_requested", "Invented words")).decision, "changes_requested");
  const row = (await p.pg.query("SELECT a.status, a.decided_by_user_id, s.status AS attempt, s.feedback FROM approvals a JOIN assignment_submissions s ON s.id = a.item_id WHERE a.id = $1", [approvalMine])).rows[0];
  assert.deepEqual(row, { status: "changes_requested", decided_by_user_id: trainer.id, attempt: "changes_requested", feedback: "Invented words" });
  assert.equal(refused(await decide(admin, approvalMine, "approved")), "409 not_pending");
});

test("notifications: what /inbox lists with the kinds switched on, and marked read only when hers", { skip }, async () => {
  const add = async (user: string, subject: string, kind: string) =>
    (await p.pg.query("INSERT INTO notifications (user_id, kind, subject, body) VALUES ($1, $2, $3, 'Invented body') RETURNING id", [user, kind, subject])).rows[0].id as string;
  await p.pg.query("DELETE FROM notifications WHERE user_id = ANY($1::uuid[])", [[mine.id, theirs.id]]);
  const old = await add(mine.id, `Older ${x.t}`, "workbook");
  await p.pg.query("UPDATE notifications SET read_at = now(), created_at = now() - interval '1 day' WHERE id = $1", [old]);
  const fresh = await add(mine.id, `Newer ${x.t}`, "workbook");
  await add(mine.id, `Switched off ${x.t}`, "not.a.kind");
  const not = await add(theirs.id, `Hers ${x.t}`, "workbook");

  const list = ok<NotificationsResponse>(await screen("GET", "notifications", { token: mine.token }));
  assert.deepEqual([list.items.map((n) => n.id), list.unread], [[fresh, old], 1]);
  // The page itself, in her browser.
  const { signInWithPassword } = await import("../../apps/web/src/auth.ts");
  resetRequest({ "x-real-ip": freshIp() });
  assert.equal((await signInWithPassword(web.email, web.password)).error, null);
  const Inbox = (await import("../../apps/web/src/app/(authenticated)/inbox/page.tsx")).default;
  const html = decodeEntities(await render(withAppRouter(await Inbox({ searchParams: Promise.resolve({}) }))));
  assert.deepEqual([...html.matchAll(new RegExp(`(Newer|Older|Switched off|Hers) ${x.t}`, "g"))].map((m) => m[1]).filter((s, i, all) => all.indexOf(s) === i), ["Newer", "Older"]);

  assert.deepEqual(ok(await screen("POST", "notifications/read", { token: mine.token, json: { ids: [not] } })), { marked: 0 });
  assert.equal((await p.pg.query("SELECT read_at FROM notifications WHERE id = $1", [not])).rows[0].read_at, null);
  assert.equal(refused(await screen("POST", "notifications/read", { token: mine.token, json: { ids: ["x"] } })), "400 invalid_request");
  // All of hers, the switched-off kind too: as the website's button.
  assert.deepEqual(ok(await screen("POST", "notifications/read", { token: mine.token, json: {} })), { marked: 2 });
  assert.equal(ok<NotificationsResponse>(await screen("GET", "notifications", { token: mine.token })).unread, 0);
  assert.equal(ok<NotificationsResponse>(await screen("GET", "notifications", { token: stranger.token })).items.length, 0);
});

test("questionnaire: what surveyView says, saved and submitted by the website's own functions", { skip }, async () => {
  const { surveyView } = await import("../../apps/web/src/lib/mel/survey.ts");
  const get = async () => ok<SurveyResponse>(await screen("GET", "survey/baseline", { token: mine.token }));
  const post = (who: Who, action: string, answers: unknown) => screen("POST", "survey/baseline", { token: who.token, json: { action, answers } });

  let view = await get();
  assert.deepEqual([view.state, view.reason, view.instrument], ["blocked", "not_yet_available", null]);
  assert.equal(refused(await post(mine, "save", { Q1: 3 })), "409 not_yet_available");
  await x.openWindow(x.cohort, "baseline");
  view = await get();
  const real = await surveyView(appDb(), me.user, "baseline");
  assert.deepEqual([view.state, view.state], ["open", real.state]);
  assert.equal((view.instrument as { sections: unknown[] }).sections.length > 0, true);

  assert.equal(refused(await post(mine, "save", { Q1: 9 })), "400 invalid");
  assert.deepEqual(ok(await post(mine, "save", { Q1: 4, Q2: 2 })), { answered: 2 });
  assert.deepEqual((await get()).answers, { Q1: 4, Q2: 2 });
  assert.equal(refused(await post(mine, "submit", { Q3: 1 })), "409 incomplete");
  assert.deepEqual(ok(await post(mine, "submit", allAnswers(5))), { answered: null });
  view = await get();
  assert.deepEqual([view.state, view.answers, Boolean(view.submittedAt)], ["submitted", allAnswers(5), true]);
  assert.equal(refused(await post(mine, "save", { Q1: 1 })), "409 already_submitted");

  assert.equal(refused(await screen("GET", "survey/baseline", { token: stranger.token })), "404 not_found", "no participant profile");
  assert.equal(refused(await post(stranger, "save", {})), "403 forbidden");
  assert.equal(refused(await post(admin, "save", {})), "403 forbidden", "nobody answers for another");
  assert.equal(refused(await screen("GET", "survey/midline", { token: mine.token })), "404 not_found");
  assert.equal(refused(await screen("POST", "survey/baseline", { token: mine.token, json: { action: "delete", answers: {} } })), "400 invalid_request");
});

test("consent: what the page reads, submitted by submitDigitalConsent, nothing of it logged", { skip }, async () => {
  const get = async (who: Who) => ok<ConsentResponse>(await screen("GET", "consent", { token: who.token }));
  const signer = await x.person("signer", { profile: { phone: "+919000000000", designation: "Invented head" } });
  const who = await signedIn(signer.user);
  const view = await get(who);
  assert.deepEqual([view.state, view.enrolled, view.form?.prefill["partA.fullName"], view.form?.prefill["partA.mobile"]], ["none", true, signer.name, "+919000000000"]);
  const { CONSENT_FORM_CONTENT } = await import("../../packages/shared/src/mel/consent-form-content.ts");
  assert.deepEqual(view.form!.content, JSON.parse(JSON.stringify(CONSENT_FORM_CONTENT)));

  const marker = `ZQXMARK${x.t.replace(/\W/g, "")}`;
  const filled = {
    partA: { fullName: marker, designation: "Head", zone: "Z", institution: "I", qualification: marker, totalExperienceYears: "10", timeInCurrent: { years: "1", months: "2" }, previousTraining: { attended: false, details: "" }, mobile: "+919000000000", email: "a@example.test" },
    commitments: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [String(i + 1), true])),
    partC: true,
    declaration: true,
    signerName: marker,
    place: marker,
  };
  const send = (w: Who, json: unknown) => screen<ConsentSent>("POST", "consent", { token: w.token, json });
  const { checkConsentSubmission } = await import("../../packages/shared/src/mel/consent-form.ts");
  const bad = { ...filled, partC: false, place: "" };
  const check = checkConsentSubmission(bad);
  assert.ok(!check.ok);
  assert.deepEqual(ok(await send(who, bad)), { consentId: null, errors: check.errors });

  const said = await consoleOf(async () => {
    const sent = ok(await send(who, filled));
    assert.ok(sent.consentId);
    assert.equal(refused(await send(who, filled)), "409 conflict");
  });
  assert.ok(!said.includes(marker));
  const stored = (await p.pg.query("SELECT s.signer_name, c.source, c.status, c.uploaded_by_user_id FROM ascend_consent_submissions s JOIN consent_documents c ON c.id = s.consent_document_id WHERE c.participant_id = $1", [signer.participant])).rows;
  assert.deepEqual(stored, [{ signer_name: marker, source: "digital", status: "received", uploaded_by_user_id: signer.user }]);
  const after = await get(who);
  assert.deepEqual([after.state, after.form], ["received", null]);

  assert.equal(refused(await screen("GET", "consent", { token: stranger.token })), "404 not_found");
  assert.equal(refused(await send(stranger, filled)), "403 forbidden");
  assert.equal(refused(await send(admin, filled)), "403 forbidden");
});

test("progress: administrators get the website's figures and no person", { skip }, async () => {
  const { progressFilter, progressRows, summarise, enrolmentCounts } = await import("../../apps/web/src/lib/workbook/metrics.ts");
  const { cohortProgress } = await import("../../apps/web/src/lib/programmes/progress.ts");
  const r = await screen<ProgressResponse>("GET", `progress?cohort=${x.cohort}`, { token: admin.token });
  const body = ok(r);
  const { filter } = progressFilter({ cohort: x.cohort });
  const real = summarise(await progressRows(appDb(), filter));
  assert.deepEqual([body.enrolments, body.people, body.total], [real.enrolments, real.people, real.total]);
  assert.deepEqual([body.withdrawn, body.completedEnrolments], Object.values(await enrolmentCounts(appDb(), filter)));
  assert.deepEqual(body.activities.map((a) => [a.id, a.figures]), real.activities.map((a) => [a.activityId, a.figures]));
  assert.deepEqual(body.modules.map((m) => [m.code, m.of, m.completed]), real.modules.map((m) => [m.code, m.of, m.completed]));
  const { totals } = await cohortProgress(appDb(), x.cohort);
  assert.deepEqual(body.sessions, { held: totals.sessions.held, attended: totals.attended, possible: totals.possible });
  assert.ok(body.cohorts.some((c) => c.id === x.cohort));
  assert.ok(!r.raw.includes("asc Person") && !r.raw.includes(me.participant), "counts only");
  assert.equal(ok<ProgressResponse>(await screen("GET", "progress", { token: admin.token })).sessions, null);

  for (const who of [mine, trainer, stranger]) assert.equal(refused(await screen("GET", "progress", { token: who.token })), "403 forbidden");
});
