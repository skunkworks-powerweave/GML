// The programme quizzes on the phone (spec 174: F16 R7, F14 scenario 10, D9),
// executed: the real routes with a bearer token, beside the real website pages
// and submit action with a cookie sign-in, on one database. All text is
// invented.

import { appProvider, closeAppDb, freshIp, phone, request, resetRequest, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { connect, needsDatabase } from "./_harness.js";
import { rttWorld, type RttUser, type RttWorld } from "./_rtt-world.js";
import { decodeEntities, renderSync } from "./_ui.js";
import { appError } from "../../packages/shared/src/api-contracts/app/common.ts";
import { LEGACY_ROLES } from "../../packages/shared/src/auth/roles.ts";
import {
  quizResultResponse,
  quizStartResponse,
  quizSubmitResponse,
  type QuizResultResponse,
  type QuizStartResponse,
  type QuizSubmitResponse,
} from "../../packages/shared/src/api-contracts/app/quizzes.ts";

const skip = needsDatabase();
let p: AppProvider;
let w: RttWorld;
/** A subject taught everywhere, so shown to every teacher of the world. */
let subject: string;

before(async () => {
  if (skip) return;
  p = await appProvider();
  w = await rttWorld("appquiz");
  subject = await w.subject();
});
after(async () => {
  if (skip) return;
  await w.cleanup();
  await p.close();
  await closeAppDb();
});

// ── people ──────────────────────────────────────────────────────────────────

type Person = { id: string; token: string; cookies: Record<string, string> };

/** Signed in on a phone and in a browser. */
async function onBoth(u: RttUser): Promise<Person> {
  const account = await p.account(u.id);
  const r = await phone.signIn(account.email, account.password);
  assert.equal(r.status, 200, r.error);
  resetRequest({ "x-real-ip": freshIp() });
  const { signInWithPassword } = await import("../../apps/web/src/auth.ts");
  assert.equal((await signInWithPassword(account.email, account.password)).error, null);
  return { id: u.id, token: r.body.accessToken, cookies: { ...request.cookies } };
}
const teacher = async (label: string) => onBoth((await w.addTeacher(label)).user);

// ── quizzes ─────────────────────────────────────────────────────────────────

const MARKER = "ZQXWHY";
/** The right option of each of the three questions. */
const KEY = [1, 2, 0];
type Quiz = { id: string; slug: string; questionIds: string[] };

async function quiz(o: { maxAttempts?: number; timeLimitSeconds?: number; subjectId?: string } = {}): Promise<Quiz> {
  const made = await w.quiz(o.subjectId ?? subject, { maxAttempts: o.maxAttempts ?? null });
  if (o.timeLimitSeconds) await w.c.query("UPDATE quizzes SET time_limit_seconds = $2 WHERE id = $1", [made.id, o.timeLimitSeconds]);
  return { ...made, questionIds: await questions(made.id) };
}
async function questions(quizId: string): Promise<string[]> {
  const ids: string[] = [];
  for (const [i, right] of KEY.entries()) {
    const { rows } = await w.c.query(
      "INSERT INTO quiz_questions (quiz_id, sequence, prompt, options, correct_index, explanation) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
      [quizId, i + 1, `Invented question ${i + 1}`, JSON.stringify([`First ${i}`, `Second ${i}`, `Third ${i}`]), right, `${MARKER} invented explanation ${i + 1}`],
    );
    ids.push(rows[0].id as string);
  }
  return ids;
}
const picks = (q: Quiz, pick: (right: number, i: number) => number | null) => q.questionIds.map((questionId, i) => ({ questionId, selectedIndex: pick(KEY[i]!, i) }));
const rightAnswers = (q: Quiz) => picks(q, (r) => r);
const wrongAnswers = (q: Quiz) => picks(q, (r) => (r + 1) % 3);
/** One right, one wrong, one skipped: 33 percent. */
const mixedAnswers = (q: Quiz) => picks(q, (r, i) => (i === 0 ? r : i === 1 ? (r + 1) % 3 : null));

// ── the database ────────────────────────────────────────────────────────────

const attemptsOf = async (quizId: string, userId: string) =>
  (await w.c.query("SELECT id, closed_at IS NOT NULL AS closed, submission_id FROM quiz_attempts WHERE quiz_id = $1 AND user_id = $2 ORDER BY started_at", [quizId, userId])).rows as {
    id: string;
    closed: boolean;
    submission_id: string | null;
  }[];
const submissionsOf = async (quizId: string, userId: string) => (await w.c.query("SELECT id FROM quiz_submissions WHERE quiz_id = $1 AND user_id = $2", [quizId, userId])).rows;
const backdate = (attemptId: string, seconds: number) => w.c.query("UPDATE quiz_attempts SET started_at = now() - make_interval(secs => $2) WHERE id = $1", [attemptId, seconds]);

/** Runs `work` while the attempt's row is held, so that its requests really overlap: `waiting` of them stand at the row before it is let go. */
async function heldAt<T>(attemptId: string, waiting: number, work: () => Promise<T>): Promise<T> {
  const holder = await connect();
  try {
    await holder.query("BEGIN");
    await holder.query("SELECT 1 FROM quiz_attempts WHERE id = $1 FOR UPDATE", [attemptId]);
    const done = work();
    await until(
      async () => (await w.c.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%quiz_attempts%'")).rows[0].n >= waiting,
      `${waiting} requests waiting`,
    );
    await holder.query("COMMIT");
    return await done;
  } finally {
    await holder.end();
  }
}

async function until(ready: () => Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await ready()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`never happened: ${what}`);
}

/** The audit rows of one person about one thing. The website's action does not wait for its row, so this waits for one. */
async function audits(action: string, entityId: string, userId: string) {
  const read = async () =>
    (await w.c.query("SELECT entity_type, metadata FROM audit_log WHERE action = $1 AND entity_id = $2 AND user_id = $3", [action, entityId, userId])).rows as {
      entity_type: string;
      metadata: Record<string, unknown>;
    }[];
  await until(async () => (await read()).length > 0, `${action} of ${entityId}`);
  return read();
}

// ── the phone ───────────────────────────────────────────────────────────────

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
const ROUTES = {
  start: () => import("../../apps/web/src/app/api/app/v1/quizzes/[slug]/start/route.ts"),
  submit: () => import("../../apps/web/src/app/api/app/v1/quizzes/[slug]/submit/route.ts"),
  result: () => import("../../apps/web/src/app/api/app/v1/quizzes/[slug]/result/[submissionId]/route.ts"),
};
const CONTRACT = { start: quizStartResponse, submit: quizSubmitResponse, result: quizResultResponse };
type Answer<T> = { status: number; error?: string; body: T; raw: string };
type Holder = { token: string | null };

/** One request of a phone. Every answer is read by its contract, which is strict: an answer that says more fails. */
async function send<T>(route: keyof typeof ROUTES, path: string, params: Record<string, string>, token: string | null, json?: unknown, headers?: Record<string, string>): Promise<Answer<T>> {
  resetRequest({ "x-real-ip": freshIp() });
  request.cookies = {};
  const method = route === "result" ? "GET" : "POST";
  const h = new Headers(headers);
  if (token) h.set("authorization", `Bearer ${token}`);
  if (json !== undefined) h.set("content-type", "application/json");
  const req = new Request(`http://app.test/api/app/v1/${path}`, { method, headers: h, body: json === undefined ? undefined : JSON.stringify(json) });
  const handler = ((await ROUTES[route]()) as unknown as Partial<Record<"GET" | "POST", Handler>>)[method]!;
  const res = await handler(req, { params: Promise.resolve(params) });
  const raw = await res.text();
  assert.equal(request.cookieWrites.length, 0, "an app route writes no cookie");
  const parsed = (res.ok ? CONTRACT[route] : appError).safeParse(JSON.parse(raw));
  assert.ok(parsed.success, `${method} ${path} (${res.status}) breaks its contract: ${raw.slice(0, 300)}`);
  if (res.ok) assert.equal(res.headers.get("cache-control"), "private, no-store", path);
  return { status: res.status, error: res.ok ? undefined : (parsed.data as { error: string }).error, body: parsed.data as T, raw };
}
const start = (who: Holder, slug: string) => send<QuizStartResponse>("start", `quizzes/${slug}/start`, { slug }, who.token);
const submit = (who: Holder, slug: string, attemptId: string, answers: unknown, extra: object = {}, headers?: Record<string, string>) =>
  send<QuizSubmitResponse>("submit", `quizzes/${slug}/submit`, { slug }, who.token, { attemptId, answers, ...extra }, headers);
const result = (who: Holder, slug: string, submissionId: string) =>
  send<QuizResultResponse>("result", `quizzes/${slug}/result/${submissionId}`, { slug, submissionId }, who.token);
const said = (r: { status: number; error?: string }) => (r.error ? `${r.status} ${r.error}` : String(r.status));
/** The three routes for one slug, with ids that are nobody's. */
const three = async (who: Holder, slug: string) => [await start(who, slug), await submit(who, slug, randomUUID(), []), await result(who, slug, randomUUID())];

// ── the website ─────────────────────────────────────────────────────────────

const PAGE = "../../apps/web/src/app/(authenticated)/quizzes/[slug]";
type Went = { value?: unknown; to?: string; notFound?: true };
async function outcome(run: () => Promise<unknown>): Promise<Went> {
  try {
    return { value: await run() };
  } catch (e) {
    const digest = (e as { digest?: unknown }).digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT;")) return { to: digest.split(";")[2] };
    if (typeof digest === "string" && digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404")) return { notFound: true };
    throw e;
  }
}
function asWeb(who: Person) {
  resetRequest({ "x-real-ip": freshIp() });
  request.cookies = { ...who.cookies };
}

type El = { props: Record<string, unknown> };
function findElement(node: unknown, match: (el: El) => boolean): El | undefined {
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = findElement(n, match);
      if (hit) return hit;
    }
  } else if (node && typeof node === "object" && "props" in node) {
    const el = node as El;
    return match(el) ? el : findElement(el.props.children, match);
  }
  return undefined;
}

/** GET /quizzes/{slug}: what the page hands its runner, or where it sent her. */
async function webRunner(who: Person, slug: string) {
  asWeb(who);
  const { default: Page } = await import(`${PAGE}/page.tsx`);
  const went = await outcome(() => Page({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) }));
  const runner = findElement(went.value, (el) => typeof el.props.submitAction === "function");
  if (!runner) return { went, attemptId: "", seconds: null, data: "", html: "" };
  const { submitAction: _, ...props } = runner.props;
  return { went, attemptId: props.attemptId as string, seconds: props.timeLimitSeconds as number | null, data: JSON.stringify(props), html: renderSync(went.value) };
}
async function webSubmit(who: Person, slug: string, attemptId: string, answers: unknown) {
  asWeb(who);
  const { submitQuizAttempt } = await import(`${PAGE}/page.tsx`);
  return outcome(() => submitQuizAttempt(slug, attemptId, answers as never));
}
const resultIdIn = (went: Went) => went.to!.match(/\/result\/([0-9a-f-]{36})$/)![1]!;
async function webResult(who: Person, slug: string, submissionId: string) {
  asWeb(who);
  const { default: Result } = await import(`${PAGE}/result/[submissionId]/page.tsx`);
  return decodeEntities(renderSync(await Result({ params: Promise.resolve({ slug, submissionId }) })).replace(/<!-- -->/g, ""));
}
async function webHistory(who: Person, slug: string) {
  asWeb(who);
  const { default: History } = await import(`${PAGE}/history/page.tsx`);
  return renderSync(await History({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) }));
}

// ── 1. one rule ─────────────────────────────────────────────────────────────

test("the website and the phone score alike, and write the same row and the same audit row", { skip }, async () => {
  const me = await teacher("alike");
  const q = await quiz();

  const web = await webRunner(me, q.slug);
  const webId = resultIdIn(await webSubmit(me, q.slug, web.attemptId, mixedAnswers(q)));

  const started = await start(me, q.slug);
  assert.equal(started.status, 200);
  assert.equal(started.body.remainingSeconds, null);
  assert.deepEqual(
    started.body.questions,
    q.questionIds.map((id, i) => ({ id, prompt: `Invented question ${i + 1}`, options: [`First ${i}`, `Second ${i}`, `Third ${i}`] })),
  );
  const sent = await submit(me, q.slug, started.body.attemptId, mixedAnswers(q));
  assert.equal(sent.status, 200);
  const phoneId = sent.body.submissionId;
  assert.deepEqual([sent.body.score, sent.body.passed, sent.body.questionCount, sent.body.answeredCount], [33, false, 3, 2]);

  const row = async (id: string) => (await w.c.query("SELECT quiz_id, user_id, answers, question_snapshot, score, passed FROM quiz_submissions WHERE id = $1", [id])).rows[0];
  assert.deepEqual(await row(phoneId), await row(webId));
  const wrote = await audits("quiz.submit", webId, me.id);
  assert.deepEqual(wrote, [{ entity_type: "quiz_submission", metadata: { quizSlug: q.slug, score: 33, passed: false, questionCount: 3, answeredCount: 2 } }]);
  assert.deepEqual(await audits("quiz.submit", phoneId, me.id), wrote);
  assert.deepEqual(
    (await attemptsOf(q.id, me.id)).map((a) => [a.closed, a.submission_id]),
    [
      [true, webId],
      [true, phoneId],
    ],
  );
});

// ── 2. the answer key ───────────────────────────────────────────────────────

/** Nothing that says which option is right, or why. */
function noKey(what: string, data: string) {
  assert.ok(!data.includes(MARKER), `${what}: the explanation is in it`);
  assert.doesNotMatch(data, /correctIndex|"explanation"|Correct:/, what);
}

test("while a try is left neither the phone nor the website says which option is right or why; after the last try both do", { skip }, async () => {
  const me = await teacher("key");
  const q = await quiz({ maxAttempts: 2 });

  const web = await webRunner(me, q.slug);
  assert.ok(web.data.includes("Invented question 1"), "the runner's data was read");
  noKey("the web runner's data", web.data);
  noKey("the web runner's page", web.html);
  const started = await start(me, q.slug);
  noKey("start", started.raw);
  const first = await submit(me, q.slug, started.body.attemptId, wrongAnswers(q));
  noKey("submit", first.raw);

  const seen = await result(me, q.slug, first.body.submissionId);
  noKey("result", seen.raw);
  assert.deepEqual([seen.body.keyShown, seen.body.attemptsLeft, seen.body.canRetake], [false, 1, true]);
  assert.deepEqual(
    seen.body.questions.map((x) => [x.selectedIndex, x.correct]),
    wrongAnswers(q).map((a) => [a.selectedIndex, false]),
  );
  noKey("the web result page", await webResult(me, q.slug, first.body.submissionId));
  noKey("the web history page", await webHistory(me, q.slug));

  const again = await start(me, q.slug);
  noKey("start of the last try", again.raw);
  const last = await submit(me, q.slug, again.body.attemptId, wrongAnswers(q));
  assert.equal(last.status, 200);

  for (const id of [first.body.submissionId, last.body.submissionId]) {
    const shown = await result(me, q.slug, id);
    assert.deepEqual([shown.body.keyShown, shown.body.attemptsLeft, shown.body.canRetake], [true, 0, false]);
    assert.deepEqual(
      shown.body.questions.map((x) => [x.correctIndex, x.explanation]),
      KEY.map((right, i) => [right, `${MARKER} invented explanation ${i + 1}`]),
    );
    const html = await webResult(me, q.slug, id);
    assert.ok(html.includes(`${MARKER} invented explanation 1`));
    assert.match(html.replace(/<[^>]*>/g, ""), /Correct: Second 0/);
  }
});

test("a pass shows the key on both, with tries still open", { skip }, async () => {
  const me = await teacher("passes");
  const q = await quiz();
  const one = await start(me, q.slug);
  const failed = await submit(me, q.slug, one.body.attemptId, wrongAnswers(q));
  noKey("result before a pass", (await result(me, q.slug, failed.body.submissionId)).raw);
  const two = await start(me, q.slug);
  const passed = await submit(me, q.slug, two.body.attemptId, rightAnswers(q));
  assert.deepEqual([passed.body.score, passed.body.passed], [100, true]);
  const shown = await result(me, q.slug, failed.body.submissionId);
  assert.deepEqual([shown.body.keyShown, shown.body.attemptsLeft, shown.body.canRetake, shown.body.questions.map((x) => x.correctIndex)], [true, null, true, KEY]);
  assert.ok((await webResult(me, q.slug, failed.body.submissionId)).includes(MARKER));
});

// ── 3. one attempt, one clock ───────────────────────────────────────────────

test("started on the phone and gone on with in the browser: one attempt and one clock", { skip }, async () => {
  const me = await teacher("clock");
  const q = await quiz({ timeLimitSeconds: 600 });
  const [a, b] = await Promise.all([start(me, q.slug), start(me, q.slug)]);
  assert.equal(a.status, 200);
  assert.equal(b.body.attemptId, a.body.attemptId, "two starts at once are one attempt");
  const left = (seconds: number | null, about: number) => assert.ok(seconds! <= about && seconds! > about - 20, `${seconds} is not about ${about}`);
  left(a.body.remainingSeconds, 600);

  await backdate(a.body.attemptId, 100);
  const web = await webRunner(me, q.slug);
  assert.equal(web.attemptId, a.body.attemptId);
  left(web.seconds, 500);
  const again = await start(me, q.slug);
  assert.equal(again.body.attemptId, a.body.attemptId);
  left(again.body.remainingSeconds, 500);
  assert.equal((await attemptsOf(q.id, me.id)).length, 1);

  // Sent from the browser; the phone, still holding the attempt, sends other answers.
  const webId = resultIdIn(await webSubmit(me, q.slug, a.body.attemptId, rightAnswers(q)));
  const late = await submit(me, q.slug, a.body.attemptId, wrongAnswers(q));
  assert.deepEqual([late.status, late.body.submissionId, late.body.score], [200, webId, 100], "what was recorded for the attempt is the answer");
  assert.equal((await submissionsOf(q.id, me.id)).length, 1);
  assert.equal((await audits("quiz.submit", webId, me.id)).length, 1);
});

// ── 4. time over ────────────────────────────────────────────────────────────

test("the time limit is the database's: inside the grace it is scored, past it refused and closed, whatever the phone's clock says", { skip }, async () => {
  const q = await quiz({ timeLimitSeconds: 60 });
  const wrongClock = [{ sentAt: "1999-01-01T00:00:00.000Z" }, { date: "Fri, 01 Jan 1999 00:00:00 GMT" }] as const;
  const expired = (who: Person) => audits("quiz.attempt.expired", q.id, who.id);

  const inside = await teacher("inside");
  const s = await start(inside, q.slug);
  await backdate(s.body.attemptId, 80);
  assert.equal((await submit(inside, q.slug, s.body.attemptId, rightAnswers(q), ...wrongClock)).status, 200);

  const past = await teacher("past");
  const t = await start(past, q.slug);
  await backdate(t.body.attemptId, 100);
  assert.equal(said(await submit(past, q.slug, t.body.attemptId, rightAnswers(q), ...wrongClock)), "409 time_expired");
  assert.deepEqual(
    (await attemptsOf(q.id, past.id)).map((a) => [a.closed, a.submission_id]),
    [[true, null]],
  );
  assert.equal(said(await submit(past, q.slug, t.body.attemptId, rightAnswers(q))), "409 attempt_closed", "sent again: still nothing recorded");
  assert.equal((await submissionsOf(q.id, past.id)).length, 0);
  assert.deepEqual(await expired(past), [{ entity_type: "quizzes", metadata: { quizSlug: q.slug, limitSeconds: 60 } }]);

  const browser = await teacher("webpast");
  const page = await webRunner(browser, q.slug);
  await backdate(page.attemptId, 100);
  assert.match((await webSubmit(browser, q.slug, page.attemptId, rightAnswers(q))).to!, /history\?error=time_expired$/);
  assert.deepEqual(await expired(browser), await expired(past), "the website's row and the phone's");

  // Asking to start: out of time inside the grace leaves it open for answers on their way; past it closes it, once.
  const back = await teacher("back");
  const u = await start(back, q.slug);
  await backdate(u.body.attemptId, 70);
  assert.equal(said(await start(back, q.slug)), "409 time_up");
  assert.deepEqual(
    (await attemptsOf(q.id, back.id)).map((a) => a.closed),
    [false],
  );
  await backdate(u.body.attemptId, 100);
  assert.equal(said(await start(back, q.slug)), "409 time_expired");
  const fresh = await start(back, q.slug);
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.body.attemptId, u.body.attemptId);
  assert.equal(fresh.body.remainingSeconds, 60);
  assert.equal((await expired(back)).length, 1);
});

// ── 5. twice ────────────────────────────────────────────────────────────────

test("sent twice at once, and again after a lost reply: one submission, one audit row, the same answer", { skip }, async () => {
  const me = await teacher("twice");
  const q = await quiz({ maxAttempts: 3 });
  const s = await start(me, q.slug);
  const send1 = () => submit(me, q.slug, s.body.attemptId, mixedAnswers(q));

  const [a, b] = await heldAt(s.body.attemptId, 2, () => Promise.all([send1(), send1()]));
  assert.deepEqual([a!.status, b!.status], [200, 200]);
  assert.equal(b!.raw, a!.raw);
  const id = a!.body.submissionId;
  assert.deepEqual(await submissionsOf(q.id, me.id), [{ id }]);

  assert.equal((await send1()).raw, a!.raw, "after a lost reply");
  await w.c.query("UPDATE quizzes SET active = false WHERE id = $1", [q.id]);
  assert.equal((await send1()).raw, a!.raw, "and when the quiz was switched off in between");
  assert.deepEqual(await submissionsOf(q.id, me.id), [{ id }]);
  assert.equal((await audits("quiz.submit", id, me.id)).length, 1);
});

test("asked to start several times at once past the time: one row says that it expired", { skip }, async () => {
  const me = await teacher("expires");
  const q = await quiz({ timeLimitSeconds: 60 });
  const { attemptId } = (await start(me, q.slug)).body;
  await backdate(attemptId, 100);
  const asked = await heldAt(attemptId, 4, () => Promise.all([1, 2, 3, 4].map(() => start(me, q.slug))));
  assert.deepEqual(asked.map(said), Array(4).fill("409 time_expired"));
  assert.equal((await audits("quiz.attempt.expired", q.id, me.id)).length, 1);
});

test("a result is what was asked and answered then, also after the quiz was edited and switched off", { skip }, async () => {
  const me = await teacher("kept");
  const q = await quiz();
  const scale = (await w.c.query("INSERT INTO grading_scales (name, applies_to) VALUES ($1, 'quiz') RETURNING id", [`Invented ${w.T}`])).rows[0].id as string;
  try {
    await w.c.query("INSERT INTO grading_bands (scale_id, label, min_pct, max_pct, is_pass, sequence) VALUES ($1, 'Later', 0, 49, false, 1), ($1, 'Now', 50, 100, true, 2)", [scale]);
    await w.c.query("UPDATE quizzes SET grading_scale_id = $2, pass_threshold = 45 WHERE id = $1", [q.id, scale]);
    const s = await start(me, q.slug);
    const { submissionId } = (await submit(me, q.slug, s.body.attemptId, mixedAnswers(q))).body;
    const seen = async () => {
      const { body } = await result(me, q.slug, submissionId);
      return [body.score, body.grade, body.passThreshold, body.questions.map((x) => [x.prompt, x.selectedIndex, x.correct])];
    };
    const then = [33, "Later", 45, mixedAnswers(q).map((a, i) => [`Invented question ${i + 1}`, a.selectedIndex, i === 0])];
    assert.deepEqual(await seen(), then);
    assert.equal((await result(me, q.slug, submissionId)).body.canRetake, true);

    await w.c.query("UPDATE quiz_questions SET prompt = 'Edited later', correct_index = (correct_index + 1) % 3 WHERE quiz_id = $1", [q.id]);
    await w.c.query("UPDATE quizzes SET active = false WHERE id = $1", [q.id]);
    assert.deepEqual(await seen(), then);
    assert.equal((await result(me, q.slug, submissionId)).body.canRetake, false, "a quiz that is switched off offers no other try");
  } finally {
    await w.c.query("UPDATE quizzes SET grading_scale_id = NULL WHERE id = $1", [q.id]);
    await w.c.query("DELETE FROM grading_scales WHERE id = $1", [scale]);
  }
});

// ── 6. who is refused ───────────────────────────────────────────────────────

test("no tries left, on the phone and in the browser, and for an attempt left open", { skip }, async () => {
  const me = await teacher("cap");
  const q = await quiz({ maxAttempts: 1 });
  const s = await start(me, q.slug);
  assert.equal((await submit(me, q.slug, s.body.attemptId, wrongAnswers(q))).status, 200);
  assert.equal(said(await start(me, q.slug)), "409 attempts_exhausted");
  assert.match((await webRunner(me, q.slug)).went.to!, /history\?error=attempts_exhausted$/);

  const other = await teacher("capopen");
  const open = await start(other, q.slug);
  await w.submission(q.id, other.id, 0, false);
  assert.equal(said(await submit(other, q.slug, open.body.attemptId, rightAnswers(q))), "409 attempts_exhausted");
  assert.equal((await submissionsOf(q.id, other.id)).length, 1);
});

test("a quiz switched off is gone, and takes nothing", { skip }, async () => {
  const me = await teacher("off");
  const q = await quiz();
  const s = await start(me, q.slug);
  await w.c.query("UPDATE quizzes SET active = false WHERE id = $1", [q.id]);
  assert.equal(said(await start(me, q.slug)), "404 not_found");
  assert.equal(said(await submit(me, q.slug, s.body.attemptId, rightAnswers(q))), "404 not_found");
  assert.deepEqual(
    (await attemptsOf(q.id, me.id)).map((a) => [a.closed, a.submission_id]),
    [[false, null]],
  );
  assert.equal((await submissionsOf(q.id, me.id)).length, 0);
});

test("a subject she is not shown answers as a quiz that does not exist; her past result stays readable", { skip }, async () => {
  const me = await teacher("scope");
  const elsewhere = await quiz({ subjectId: await w.subject({ zoneId: w.zoneYId }) });
  const none = await three(me, `no-such-${randomUUID()}`);
  const hidden = await three(me, elsewhere.slug);
  assert.deepEqual(hidden.map((r) => [r.status, r.raw]), none.map((r) => [r.status, r.raw]));
  assert.deepEqual(hidden.map(said), ["404 not_found", "404 not_found", "404 not_found"]);
  assert.equal((await attemptsOf(elsewhere.id, me.id)).length, 0);

  const retiring = await w.subject();
  const q = await quiz({ subjectId: retiring });
  const s = await start(me, q.slug);
  const done = await submit(me, q.slug, s.body.attemptId, rightAnswers(q));
  await w.c.query("UPDATE rtt_subjects SET active = false WHERE id = $1", [retiring]);
  assert.equal(said(await start(me, q.slug)), "404 not_found");
  const kept = await result(me, q.slug, done.body.submissionId);
  assert.deepEqual([kept.status, kept.body.score, kept.body.canRetake], [200, 100, false]);
});

test("another person's attempt and result are not hers, nor her own under another quiz's address", { skip }, async () => {
  const owner = await teacher("owner");
  const other = await teacher("intruder");
  const q = await quiz();
  const mine = await start(owner, q.slug);
  await start(other, q.slug);
  assert.equal(said(await submit(other, q.slug, mine.body.attemptId, rightAnswers(q))), "409 attempt_closed");
  assert.deepEqual(
    [...(await attemptsOf(q.id, owner.id)), ...(await attemptsOf(q.id, other.id))].map((a) => a.closed),
    [false, false],
  );

  const done = await submit(owner, q.slug, mine.body.attemptId, rightAnswers(q));
  assert.equal(said(await submit(other, q.slug, mine.body.attemptId, rightAnswers(q))), "409 attempt_closed", "no repeat of somebody else's");
  assert.equal(said(await result(other, q.slug, done.body.submissionId)), "404 not_found");
  assert.equal((await submissionsOf(q.id, other.id)).length, 0);

  const second = await quiz();
  assert.equal(said(await result(owner, second.slug, done.body.submissionId)), "404 not_found");
  assert.equal(said(await submit(owner, second.slug, mine.body.attemptId, [])), "409 attempt_closed");
  assert.equal(said(await result(owner, q.slug, "not-a-uuid")), "404 not_found");
});

test("a participant of ASCEND only takes no quiz, on either, and is not told which exist", { skip }, async () => {
  const me = await onBoth(await w.user("Participant", "member"));
  const q = await quiz();
  const curriculum = (await w.c.query("INSERT INTO subjects (name, code) VALUES ($1, $2) RETURNING id", [`Invented ${w.T}`, `aq${w.T.slice(-18)}`])).rows[0].id as string;
  try {
    const slug = `cur-${w.T}`.toLowerCase();
    const plain = (await w.c.query("INSERT INTO quizzes (slug, title, subject_id) VALUES ($1, 'Invented curriculum quiz', $2) RETURNING id", [slug, curriculum])).rows[0].id as string;
    await questions(plain);
    const none = await three(me, `no-such-${randomUUID()}`);
    for (const known of [q.slug, slug]) {
      const got = await three(me, known);
      assert.deepEqual(got.map((r) => [r.status, r.raw]), none.map((r) => [r.status, r.raw]), known);
      assert.deepEqual(got.map(said), ["403 forbidden", "403 forbidden", "403 forbidden"]);
    }
    assert.deepEqual((await webRunner(me, q.slug)).went, { notFound: true });
    // Where her login may go (/quizzes is closed to it), for a quiz that exists and for one that does not.
    for (const s of [q.slug, "no-such"]) assert.equal((await webSubmit(me, s, randomUUID(), [])).to, `/programmes/assessments/${s}?error=not_found`);
    assert.equal((await attemptsOf(q.id, me.id)).length + (await attemptsOf(plain, me.id)).length, 0);
  } finally {
    await w.c.query("DELETE FROM quizzes WHERE subject_id = $1", [curriculum]);
    await w.c.query("DELETE FROM subjects WHERE id = $1", [curriculum]);
  }
});

test("each role of the website's quiz pages is let in on the phone, and sees there what the page shows her", { skip }, async () => {
  const q = await quiz();
  for (const role of LEGACY_ROLES) {
    const me = role === "teacher" ? await teacher("roleteacher") : await onBoth(await w.user(`Role ${role}`, role));
    const web = await webRunner(me, q.slug);
    assert.equal((await start(me, q.slug)).status, web.went.notFound ? 404 : 200, role);
    const own = await w.submission(q.id, me.id, 0, false);
    assert.equal((await result(me, q.slug, own)).status, 200, role);
    assert.notEqual((await submit(me, q.slug, randomUUID(), [])).status, 403, role);
  }
});

test("each route has its limit, for each person", { skip }, async () => {
  const [me, other] = [await teacher("limit"), await teacher("limitother")];
  const q = await quiz();
  for (const [bucket, limit, call] of [
    ["app-quiz-start", 30, (who: Person) => start(who, q.slug)],
    ["app-quiz-submit", 30, (who: Person) => submit(who, q.slug, randomUUID(), [])],
    ["app-quiz-result", 60, (who: Person) => result(who, q.slug, randomUUID())],
  ] as const) {
    assert.notEqual((await call(me)).status, 429);
    await w.c.query("UPDATE rate_limits SET count = $2 WHERE key = $1", [`${bucket}:${me.id}`, limit]);
    assert.equal(said(await call(me)), "429 rate_limited", bucket);
    assert.notEqual((await call(other)).status, 429, bucket);
  }
});

// ── 7. the account, the switch, the body ────────────────────────────────────

test("signed out, a password to change, a deactivated account and the switch off: nothing", { skip }, async () => {
  const q = await quiz();
  const all = async (who: Holder) => (await three(who, q.slug)).map(said);
  const thrice = (answer: string) => [answer, answer, answer];
  assert.deepEqual(await all({ token: null }), thrice("401 unauthenticated"));

  const must = await w.addTeacher("must");
  const account = await p.account(must.user.id, { must_change_password: true });
  const { body } = await p.fake.deviceSignIn(account.email, account.password); // straight at the provider, past our route
  assert.deepEqual(await all({ token: body.access_token as string }), thrice("403 password_change_required"));
  assert.equal((await attemptsOf(q.id, must.user.id)).length, 0);

  const gone = await teacher("deactivated");
  const open = await start(gone, q.slug);
  await w.c.query("UPDATE users SET active = false WHERE id = $1", [gone.id]);
  assert.deepEqual(await all(gone), thrice("401 unauthenticated"));
  assert.equal(said(await submit(gone, q.slug, open.body.attemptId, rightAnswers(q))), "401 unauthenticated");
  assert.equal((await submissionsOf(q.id, gone.id)).length, 0);

  const me = await teacher("switch");
  const was = process.env.APP_API;
  process.env.APP_API = "off";
  try {
    assert.deepEqual(await all(me), thrice("404 not_found"));
  } finally {
    process.env.APP_API = was;
  }
});

test("a body that is not a submission is refused, and closes nothing", { skip }, async () => {
  const me = await teacher("body");
  const q = await quiz();
  const s = await start(me, q.slug);
  for (const [attemptId, answers] of [
    ["not-a-uuid", []],
    [s.body.attemptId, "all of them"],
    [s.body.attemptId, [{ questionId: q.questionIds[0], selectedIndex: "1" }]],
  ] as const) {
    assert.equal(said(await submit(me, q.slug, attemptId, answers)), "400 invalid_request");
  }
  assert.deepEqual(
    (await attemptsOf(q.id, me.id)).map((a) => a.closed),
    [false],
  );
});
