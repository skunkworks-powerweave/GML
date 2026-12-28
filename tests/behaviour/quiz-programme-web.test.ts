// Programme quizzes where people meet them (spec 174, D9; WP 8.1b): the pages
// under /programmes/assessments, /quizzes for the same quiz, the phone's
// routes, My Record and the inbox. The real routes and pages with a real
// sign-in, on one database. The rules underneath are in quiz-rules.test.ts.
// All text is invented.

import { appProvider, closeAppDb, freshIp, phone, request, resetRequest, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { ZodTypeAny } from "zod";
import { connect, needsDatabase } from "./_harness.js";
import { ASCEND, melWorld, type Person } from "./_mel-world.js";
import { decodeEntities, render, withAppRouter } from "./_ui.js";
import { appDb } from "./_review-world.js";
import { appError } from "../../packages/shared/src/api-contracts/app/common.ts";
import { quizResultResponse, quizStartResponse, quizSubmitResponse } from "../../packages/shared/src/api-contracts/app/quizzes.ts";

const skip = needsDatabase();
const MARKER = "ZQXWHY";
let p: AppProvider;
let c: Awaited<ReturnType<typeof connect>>;
let w: Awaited<ReturnType<typeof melWorld>>;
let admin: string;

before(async () => {
  if (skip) return;
  p = await appProvider();
  c = await connect();
  w = await melWorld(c, "qweb");
  admin = await w.f.user("programme_admin", "webadmin");
});
after(async () => {
  if (skip) return;
  await c.query("DELETE FROM notifications WHERE subject LIKE $1", [`%${w.t}%`]);
  await w.finish();
  await c.end();
  await p.close();
  await closeAppDb();
});

// ── people ──────────────────────────────────────────────────────────────────

/** An ended status has its date (programme_enrolments_open_check). */
const setStatus = (enrolment: string, status: string) =>
  c.query("UPDATE programme_enrolments SET status = $2, ended_on = CASE WHEN $3::boolean THEN NULL ELSE current_date END WHERE id = $1", [enrolment, status, status === "active" || status === "paused"]);

type Who = { id: string; token: string; cookies: Record<string, string>; enrolment: string; participant: string };

/** Signed in on a phone and in a browser. */
async function onBoth(userId: string, more: Partial<Who> = {}): Promise<Who> {
  const account = await p.account(userId);
  const r = await phone.signIn(account.email, account.password);
  assert.equal(r.status, 200, r.error);
  resetRequest({ "x-real-ip": freshIp() });
  const { signInWithPassword } = await import("../../apps/web/src/auth.ts");
  assert.equal((await signInWithPassword(account.email, account.password)).error, null);
  return { id: userId, token: r.body.accessToken, cookies: { ...request.cookies }, enrolment: "", participant: "", ...more };
}
async function participant(name: string, status = "active", opts: { role?: string; enrol?: boolean } = {}): Promise<Who> {
  const made: Person = await w.person(name, opts);
  if (status !== "active") await setStatus(made.enrolment, status);
  return onBoth(made.user, { enrolment: made.enrolment, participant: made.participant });
}
async function teacher(name: string): Promise<Who> {
  const id = await w.f.user("teacher", name);
  return onBoth(id);
}

// ── quizzes ─────────────────────────────────────────────────────────────────

type Quiz = { id: string; slug: string; title: string; questionIds: string[] };
let n = 0;
async function quiz(o: { values?: Record<string, unknown>; school?: boolean; several?: boolean; practice?: boolean } = {}): Promise<Quiz> {
  const slug = `${w.t}-${++n}`;
  const title = `Assessment ${slug}`;
  const scope = o.school
    ? { subject_id: await w.f.row("subjects", { name: `Subject ${slug}`, code: slug.slice(-20) }) }
    : { programme_id: ASCEND, active: false };
  const id = await w.f.row("quizzes", { slug, title, ...scope, ...(o.values ?? {}) });
  const questionIds: string[] = [];
  const questions = [
    { correct_index: 1, correct_indexes: null },
    o.several ? { correct_index: 0, correct_indexes: [0, 2] } : { correct_index: 2, correct_indexes: null },
  ];
  for (const [i, q] of questions.entries()) {
    const { rows } = await c.query(
      "INSERT INTO quiz_questions (quiz_id, sequence, prompt, options, correct_index, correct_indexes, explanation) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
      [id, i + 1, `Invented question ${i + 1}`, JSON.stringify([`First ${i}`, `Second ${i}`, `Third ${i}`]), q.correct_index, q.correct_indexes, `${MARKER} invented explanation ${i + 1}`],
    );
    questionIds.push(rows[0].id as string);
  }
  if (!o.school) {
    const { approveQuiz } = await import("../../apps/web/src/lib/quizzes/versions.ts");
    assert.equal((await approveQuiz(appDb(), { id: admin, role: "programme_admin" }, id, null, o.practice)).kind, "approved");
    await c.query("UPDATE quizzes SET active = true WHERE id = $1", [id]);
  }
  return { id, slug, title, questionIds };
}
/** Takes the quiz out of the lists of the tests that come after. */
const off = (q: Quiz) => c.query("UPDATE quizzes SET active = false WHERE id = $1", [q.id]);
const stored = async (quizId: string) =>
  (await c.query("SELECT (SELECT count(*)::int FROM quiz_attempts WHERE quiz_id = $1) AS attempts, (SELECT count(*)::int FROM quiz_submissions WHERE quiz_id = $1) AS results", [quizId])).rows[0] as { attempts: number; results: number };

// ── the website ─────────────────────────────────────────────────────────────

const PROGRAMME = "../../apps/web/src/app/(authenticated)/programmes/assessments";
const QUIZZES = "../../apps/web/src/app/(authenticated)/quizzes/[slug]";

type Went = { value?: unknown; to?: string; notFound?: true };
async function went(run: () => Promise<unknown>): Promise<Went> {
  try {
    return { value: await run() };
  } catch (e) {
    const digest = (e as { digest?: unknown }).digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT;")) return { to: digest.split(";")[2] };
    if (typeof digest === "string" && digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404")) return { notFound: true };
    throw e;
  }
}
function asWeb(who: Who) {
  resetRequest({ "x-real-ip": freshIp() });
  request.cookies = { ...who.cookies };
}
async function page(who: Who, path: string, params: Record<string, string> = {}, search: Record<string, string> = {}): Promise<Went> {
  asWeb(who);
  const module = (await import(`${path}/page.tsx`)) as { default: (props: unknown) => Promise<unknown> };
  return went(() => module.default({ params: Promise.resolve(params), searchParams: Promise.resolve(search) }));
}
const html = async (r: Went) => {
  // A drawn page cannot be put in words (its links hold their modules): only where it went instead.
  assert.ok(r.value, `a page, not ${r.value ? "" : JSON.stringify(r)}`);
  return decodeEntities((await render(withAppRouter(r.value))).replace(/<!-- -->/g, ""));
};
const hrefs = (s: string) => [...s.matchAll(/href="([^"]*)"/g)].map((m) => m[1]!);

type El = { props: Record<string, unknown> };
function find(node: unknown, match: (el: El) => boolean): El | undefined {
  if (Array.isArray(node)) {
    for (const x of node) {
      const hit = find(x, match);
      if (hit) return hit;
    }
  } else if (node && typeof node === "object" && "props" in node) {
    const el = node as El;
    return match(el) ? el : find(el.props.children, match);
  }
  return undefined;
}
type Runner = { slug: string; attemptId: string; title: string; questions: Array<{ id: string; multiple?: boolean }>; submitAction: (slug: string, attemptId: string, answers: unknown) => Promise<void> };
async function runner(who: Who, slug: string): Promise<Runner> {
  const r = await page(who, `${PROGRAMME}/[slug]`, { slug });
  const el = find(r.value, (e) => typeof e.props.submitAction === "function");
  assert.ok(el, `a runner: ${r.value ? "another page" : JSON.stringify(r)}`);
  return el.props as unknown as Runner;
}
const answersTo = (q: Quiz, picks: Array<number | number[] | null>) =>
  q.questionIds.map((questionId, i) => (Array.isArray(picks[i]) ? { questionId, selectedIndexes: picks[i] } : { questionId, selectedIndex: picks[i] ?? null }));
/** Opens the programme page and sends through its action; where it went. */
async function takeOnWeb(who: Who, q: Quiz, picks: Array<number | number[] | null>): Promise<string> {
  const r = await runner(who, q.slug);
  asWeb(who);
  const sent = await went(() => r.submitAction(q.slug, r.attemptId, answersTo(q, picks)));
  assert.ok(sent.to, "a submit redirects");
  return sent.to;
}

test("an ASCEND login takes a programme quiz under /programmes/assessments, and every address it is given stays there", { skip }, async () => {
  const q = await quiz();
  const who = await participant("web");
  const r = await runner(who, q.slug);
  assert.equal(r.title, q.title);
  assert.ok(!JSON.stringify(r.questions).includes(MARKER) && !JSON.stringify(r.questions).includes("correct"));
  const back = await page(who, `${PROGRAMME}/[slug]`, { slug: q.slug });
  const shell = JSON.stringify(back.value, (_k, v) => (typeof v === "function" ? undefined : v));
  assert.ok(!shell.includes(MARKER) && !shell.includes("correct"), "nothing of the key in the page");

  const failed = await takeOnWeb(who, q, [1, 0]);
  const id = failed.split("/").pop()!;
  assert.equal(failed, `/programmes/assessments/${q.slug}/result/${id}`);
  const wrong = await html(await page(who, `${PROGRAMME}/[slug]/result/[submissionId]`, { slug: q.slug, submissionId: id }));
  assert.match(wrong, /50%/);
  assert.ok(!wrong.includes(MARKER), "no explanation while another try could gain from it");
  assert.ok(!wrong.includes("Third 1"), "nor the right option");

  const passed = await takeOnWeb(who, q, [1, 2]);
  const passedId = passed.split("/").pop()!;
  const right = await html(await page(who, `${PROGRAMME}/[slug]/result/[submissionId]`, { slug: q.slug, submissionId: passedId }));
  assert.ok(right.includes(`${MARKER} invented explanation 2`));
  const history = await html(await page(who, `${PROGRAMME}/[slug]/history`, { slug: q.slug }));
  assert.match(history, /data-testid="quiz-history-table"/);
  for (const [name, shown] of [["result", right], ["failed result", wrong], ["history", history]] as const) {
    const links = hrefs(shown);
    assert.ok(links.length > 0 && links.every((h) => h.startsWith("/programmes/assessments")), `${name}: ${links.join(" ")}`);
  }
  assert.ok(hrefs(history).includes(`/programmes/assessments/${q.slug}/result/${passedId}`));
  const audit = await c.query("SELECT metadata FROM audit_log WHERE action = 'quiz.submit' AND entity_id = $1", [passedId]);
  assert.equal(audit.rowCount, 1);
  await off(q);
});

test("the pass mark shown for a result is the one of the version it was scored against", { skip }, async () => {
  const q = await quiz();
  const who = await participant("mark");
  const id = (await takeOnWeb(who, q, [1, 0])).split("/").pop()!;
  await c.query("UPDATE quizzes SET pass_threshold = 10 WHERE id = $1", [q.id]);
  const shown = await html(await page(who, `${PROGRAMME}/[slug]/result/[submissionId]`, { slug: q.slug, submissionId: id }));
  assert.match(shown, /60%/);
  assert.ok(!shown.includes("10%"));
  await off(q);
});

test("/quizzes sends a programme quiz to its address; to anybody else it is not there, on either", { skip }, async () => {
  const q = await quiz();
  const takes = await participant("sent", "active", { role: "teacher" });
  const own = (await takeOnWeb(takes, q, [1, 2])).split("/").pop()!;
  const to = async (path: string, extra: Record<string, string> = {}) => (await page(takes, `${QUIZZES}${path}`, { slug: q.slug, ...extra })).to;
  assert.equal(await to(""), `/programmes/assessments/${q.slug}`);
  assert.equal(await to("/history"), `/programmes/assessments/${q.slug}/history`);
  assert.equal(await to("/result/[submissionId]", { submissionId: own }), `/programmes/assessments/${q.slug}/result/${own}`);

  const strangers = [await teacher("stranger"), await participant("gone", "withdrawn"), await participant("unenrolled", "active", { enrol: false })];
  const every: Array<[string, Record<string, string>]> = [
    [`${QUIZZES}`, {}], [`${QUIZZES}/history`, {}], [`${QUIZZES}/result/[submissionId]`, { submissionId: own }],
    [`${PROGRAMME}/[slug]`, {}], [`${PROGRAMME}/[slug]/history`, {}], [`${PROGRAMME}/[slug]/result/[submissionId]`, { submissionId: own }],
  ];
  for (const who of strangers) {
    for (const [path, extra] of every) assert.deepEqual(await page(who, path, { slug: q.slug, ...extra }), { notFound: true }, path);
  }
  // Another participant who is enrolled: her own history, and not this result.
  const other = await participant("other");
  assert.equal((await page(other, `${PROGRAMME}/[slug]/result/[submissionId]`, { slug: q.slug, submissionId: own })).to, "/forbidden");
  // A quiz that is not a programme's is not served under /programmes.
  const school = await quiz({ school: true });
  for (const path of ["", "/history", "/result/[submissionId]"]) {
    assert.deepEqual(await page(takes, `${PROGRAMME}/[slug]${path}`, { slug: school.slug, submissionId: own }), { notFound: true }, path);
  }
  await off(q);
});

test("after completion she reads her results and takes nothing", { skip }, async () => {
  const q = await quiz();
  const who = await participant("done");
  const id = (await takeOnWeb(who, q, [1, 2])).split("/").pop()!;
  await setStatus(who.enrolment, "completed");
  assert.equal((await page(who, `${PROGRAMME}/[slug]`, { slug: q.slug })).to, `/programmes/assessments/${q.slug}/history`);
  const history = await html(await page(who, `${PROGRAMME}/[slug]/history`, { slug: q.slug }));
  const result = await html(await page(who, `${PROGRAMME}/[slug]/result/[submissionId]`, { slug: q.slug, submissionId: id }));
  for (const shown of [history, result]) assert.ok(!hrefs(shown).includes(`/programmes/assessments/${q.slug}`), "no way to take it");
  const list = await html(await page(who, PROGRAMME));
  assert.ok(hrefs(list).includes(`/programmes/assessments/${q.slug}/history`));
  assert.ok(!hrefs(list).includes(`/programmes/assessments/${q.slug}`));
  await off(q);
});

test("the list and the card on My programmes show only when there is an assessment for her", { skip }, async () => {
  const q = await quiz();
  const hidden = await quiz();
  await off(hidden);
  const who = await participant("list");
  const list = await html(await page(who, PROGRAMME));
  assert.ok(list.includes(q.title) && !list.includes(hidden.title));
  assert.ok(hrefs(list).includes(`/programmes/assessments/${q.slug}`));
  assert.ok(!list.includes(MARKER));
  const home = async (x: Who) => hrefs(await html(await page(x, "../../apps/web/src/app/(authenticated)/programmes"))).includes("/programmes/assessments");
  assert.equal(await home(who), true);
  assert.equal(await home(await participant("nocard", "active", { enrol: false })), false);
  await off(q);
});

test("the list says how long and how often before she opens a quiz, and offers no attempt she does not have", { skip }, async () => {
  const q = await quiz({ values: { time_limit_seconds: 900, max_attempts: 1 } });
  const who = await participant("limits");
  const before = await html(await page(who, PROGRAMME));
  assert.match(before, /You have 1 attempt\. You have 15 minutes\. The time starts when you open the quiz\./);
  assert.ok(hrefs(before).includes(`/programmes/assessments/${q.slug}`));
  await takeOnWeb(who, q, [1, 2]);
  const after = await html(await page(who, PROGRAMME));
  assert.ok(!after.includes("You have 15 minutes"));
  assert.ok(!hrefs(after).includes(`/programmes/assessments/${q.slug}`));
  assert.ok(hrefs(after).includes(`/programmes/assessments/${q.slug}/history`));
  await off(q);
});

test("several right answers on the website: the runner is told, the result shows them all once the key may be seen", { skip }, async () => {
  const q = await quiz({ several: true });
  const who = await participant("several");
  assert.deepEqual((await runner(who, q.slug)).questions.map((x) => x.multiple ?? false), [false, true]);
  const failed = (await takeOnWeb(who, q, [1, [0]])).split("/").pop()!;
  const before = await html(await page(who, `${PROGRAMME}/[slug]/result/[submissionId]`, { slug: q.slug, submissionId: failed }));
  assert.ok(before.includes("First 1") && !before.includes("Third 1") && !before.includes(MARKER), "her pick, not the key");
  const passed = (await takeOnWeb(who, q, [1, [2, 0]])).split("/").pop()!;
  const shown = await html(await page(who, `${PROGRAMME}/[slug]/result/[submissionId]`, { slug: q.slug, submissionId: passed }));
  assert.match(shown, /100%/);
  assert.ok(shown.includes("First 1; Third 1"), "both picks and both right answers, named");
  await off(q);
});

test("practice on the website: the page and its check store nothing, and the check answers only her", { skip }, async () => {
  const q = await quiz({ practice: true });
  const who = await participant("practice");
  const r = await page(who, `${PROGRAMME}/[slug]`, { slug: q.slug });
  const el = find(r.value, (e) => typeof e.props.checkAction === "function");
  assert.ok(el, "a practice runner");
  const shell = JSON.stringify(r.value, (_k, v) => (typeof v === "function" ? undefined : v));
  assert.ok(!shell.includes(MARKER) && !shell.includes("rightIndexes") && !shell.includes("correct"));
  const check = el.props.checkAction as (slug: string, versionId: string | null, questionId: string, picks: number[]) => Promise<unknown>;
  const versionId = el.props.versionId as string;
  asWeb(who);
  assert.deepEqual(await check(q.slug, versionId, q.questionIds[0]!, [0]), { correct: false, rightIndexes: [1], explanation: `${MARKER} invented explanation 1` });
  asWeb(await teacher("nosy"));
  assert.equal(await check(q.slug, versionId, q.questionIds[0]!, [0]), null);
  resetRequest({ "x-real-ip": freshIp() });
  assert.equal((await went(() => check(q.slug, versionId, q.questionIds[0]!, [0]))).to, "/login");
  assert.deepEqual(await stored(q.id), { attempts: 0, results: 0 });
  await off(q);
});

test("the message for a quiz that went away says no more than for one that never was", { skip }, async () => {
  const q = await quiz();
  const school = await quiz({ school: true });
  const lost = (who: Who, path: string, slug: string) => page(who, path, { slug }, { error: "not_found" }).then(html);
  const member = await participant("curious", "active", { enrol: false });
  const strangers = [await teacher("asks"), member, await participant("left", "withdrawn")];
  for (const who of strangers) {
    const missing = await lost(who, `${PROGRAMME}/[slug]`, `missing-${w.t}`);
    assert.match(missing, /no longer available/);
    for (const slug of [q.slug, school.slug]) assert.equal(await lost(who, `${PROGRAMME}/[slug]`, slug), missing);
    assert.equal(await lost(who, QUIZZES, q.slug), await lost(who, QUIZZES, `missing-${w.t}`));
  }
  // Sent by a stranger, by its name or by one that nothing has: to the same place.
  const { submitQuizAttempt } = await import(`${QUIZZES}/page.tsx`);
  for (const [who, base] of [[strangers[0]!, "/quizzes"], [member, "/programmes/assessments"]] as const) {
    for (const slug of [q.slug, `missing-${w.t}`]) {
      asWeb(who);
      assert.equal((await went(() => submitQuizAttempt(slug, randomUUID(), []))).to, `${base}/${slug}?error=not_found`);
    }
  }
  await off(q);
});

test("withdrawn or completed while she answers: she is told that nothing was recorded", { skip }, async () => {
  const q = await quiz();
  for (const status of ["withdrawn", "completed"]) {
    const who = await participant(`mid-${status}`);
    const r = await runner(who, q.slug);
    await setStatus(who.enrolment, status);
    asWeb(who);
    const { to } = await went(() => r.submitAction(q.slug, r.attemptId, answersTo(q, [1, 2])));
    assert.equal(to, `/programmes/assessments/${q.slug}?error=not_found`);
    assert.match(await html(await page(who, `${PROGRAMME}/[slug]`, { slug: q.slug }, { error: "not_found" })), /could not be recorded/, status);
  }
  assert.equal((await stored(q.id)).results, 0);
  // While she may take it, the address with the message is the quiz.
  assert.equal((await page(await participant("still"), QUIZZES, { slug: q.slug }, { error: "not_found" })).to, `/programmes/assessments/${q.slug}`);
  await off(q);
});

test("a marked attempt still open when the quiz becomes practice: its key, once shown, wins nothing", { skip }, async () => {
  const q = await quiz();
  const who = await participant("both");
  const other = await participant("honest");
  const r = await runner(who, q.slug);
  const hers = await runner(other, q.slug);
  const { approveQuiz } = await import("../../apps/web/src/lib/quizzes/versions.ts");
  assert.equal((await approveQuiz(appDb(), { id: admin, role: "programme_admin" }, q.id, null, true)).kind, "approved");

  const el = find((await page(who, `${PROGRAMME}/[slug]`, { slug: q.slug })).value, (e) => typeof e.props.checkAction === "function")!;
  const check = el.props.checkAction as (slug: string, versionId: string | null, questionId: string, picks: number[]) => Promise<unknown>;
  const open = async (user: string) => (await c.query("SELECT 1 FROM quiz_attempts WHERE quiz_id = $1 AND user_id = $2 AND closed_at IS NULL", [q.id, user])).rowCount;
  asWeb(who);
  assert.equal(await check(q.slug, el.props.versionId as string, randomUUID(), [0]), null);
  assert.equal(await open(who.id), 1, "a check that says nothing closes nothing");
  asWeb(who);
  assert.ok(await check(q.slug, el.props.versionId as string, q.questionIds[0]!, [0]));
  asWeb(who);
  assert.equal((await went(() => r.submitAction(q.slug, r.attemptId, answersTo(q, [1, 2])))).to, `/programmes/assessments/${q.slug}/history?error=attempt_closed`);
  assert.equal((await stored(q.id)).results, 0);
  // Somebody who only had her marked page open is scored.
  asWeb(other);
  assert.match((await went(() => hers.submitAction(q.slug, hers.attemptId, answersTo(q, [1, 2])))).to!, /\/result\//);
  await off(q);
});

// ── the phone ───────────────────────────────────────────────────────────────

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
const ROUTES = {
  start: () => import("../../apps/web/src/app/api/app/v1/quizzes/[slug]/start/route.ts"),
  submit: () => import("../../apps/web/src/app/api/app/v1/quizzes/[slug]/submit/route.ts"),
  result: () => import("../../apps/web/src/app/api/app/v1/quizzes/[slug]/result/[submissionId]/route.ts"),
};
const CONTRACT: Record<keyof typeof ROUTES, ZodTypeAny> = { start: quizStartResponse, submit: quizSubmitResponse, result: quizResultResponse };
type Said = { status: number; error?: string; body: Record<string, never>; raw: string };
async function send(route: keyof typeof ROUTES, params: Record<string, string>, who: Who, o: { query?: string; json?: unknown } = {}): Promise<Said> {
  resetRequest({ "x-real-ip": freshIp() });
  request.cookies = {};
  const method = route === "result" ? "GET" : "POST";
  const headers = new Headers({ authorization: `Bearer ${who.token}` });
  if (o.json !== undefined) headers.set("content-type", "application/json");
  const path = `quizzes/${params.slug}/${route}${params.submissionId ? `/${params.submissionId}` : ""}${o.query ?? ""}`;
  const req = new Request(`http://app.test/api/app/v1/${path}`, { method, headers, body: o.json === undefined ? undefined : JSON.stringify(o.json) });
  const handler = ((await ROUTES[route]()) as unknown as Partial<Record<"GET" | "POST", Handler>>)[method]!;
  const res = await handler(req, { params: Promise.resolve(params) });
  const raw = await res.text();
  const parsed = (res.ok ? CONTRACT[route] : appError).safeParse(JSON.parse(raw));
  assert.ok(parsed.success, `${path} (${res.status}) breaks its contract: ${raw.slice(0, 300)}`);
  return { status: res.status, error: res.ok ? undefined : (parsed.data as { error: string }).error, body: parsed.data as Record<string, never>, raw };
}
const CAN = "?multiple=1";
const startOn = (who: Who, q: { slug: string }, query = "") => send("start", { slug: q.slug }, who, { query });
const submitOn = (who: Who, q: { slug: string }, attemptId: string, answers: unknown) => send("submit", { slug: q.slug }, who, { json: { attemptId, answers } });
const resultOn = (who: Who, q: { slug: string }, submissionId: string, query = "") => send("result", { slug: q.slug, submissionId }, who, { query });
const code = (r: Said) => (r.error ? `${r.status} ${r.error}` : String(r.status));

test("on the phone an ASCEND login takes her programme quiz; anything else refuses it as before", { skip }, async () => {
  const q = await quiz();
  const school = await quiz({ school: true });
  const who = await participant("phone");
  const stranger = await participant("phoneless", "active", { enrol: false });
  const outsider = await teacher("outsider");

  const opened = await startOn(who, q);
  assert.equal(code(opened), "200");
  assert.ok(!opened.raw.includes(MARKER) && !opened.raw.includes("correct") && !opened.raw.includes("marks"));
  const attemptId = opened.body.attemptId as string;
  const sent = await submitOn(who, q, attemptId, answersTo(q, [1, 0]));
  assert.deepEqual([code(sent), sent.body.score, sent.body.answeredCount], ["200", 50, 2]);
  assert.deepEqual((await submitOn(who, q, attemptId, answersTo(q, [1, 2]))).body, sent.body, "sent again: what was recorded");
  const id = sent.body.submissionId as string;
  const seen = await resultOn(who, q, id);
  assert.equal(code(seen), "200");
  assert.ok(!seen.raw.includes(MARKER) && !seen.raw.includes("correctIndex"));
  assert.equal(seen.body.canRetake, true);

  for (const slug of [school.slug, `missing-${w.t}`]) {
    assert.equal(code(await startOn(who, { slug })), "403 forbidden", slug);
    assert.equal(code(await submitOn(who, { slug }, randomUUID(), [])), "403 forbidden", slug);
    assert.equal(code(await resultOn(who, { slug }, id)), "403 forbidden", slug);
  }
  assert.equal(code(await startOn(stranger, q)), "403 forbidden", "a member without it: as a quiz that is not there");
  assert.equal(code(await resultOn(stranger, q, id)), "403 forbidden");
  assert.equal(code(await startOn(outsider, q)), "404 not_found", "a teacher without it");

  await setStatus(who.enrolment, "completed");
  assert.equal(code(await startOn(who, q)), "404 not_found");
  assert.equal(code(await submitOn(who, q, randomUUID(), [])), "404 not_found");
  const kept = await resultOn(who, q, id);
  assert.deepEqual([code(kept), kept.body.canRetake], ["200", false]);
  await setStatus(who.enrolment, "withdrawn");
  assert.equal(code(await resultOn(who, q, id)), "403 forbidden");

  // A teacher who leaves the programme may still use the app: only the quiz's own rule keeps the result from her.
  const both = await participant("both-phone", "active", { role: "teacher" });
  const again = await startOn(both, q);
  const theirs = (await submitOn(both, q, again.body.attemptId as string, answersTo(q, [1, 2]))).body.submissionId as string;
  assert.equal(code(await resultOn(both, q, theirs)), "200");
  await setStatus(both.enrolment, "withdrawn");
  assert.equal(code(await resultOn(both, q, theirs)), "404 not_found");
  await off(q);
});

test("a phone that cannot take several answers, or practice, is sent to the website and nothing is opened", { skip }, async () => {
  const q = await quiz({ several: true });
  const who = await participant("oldphone");
  assert.equal(code(await startOn(who, q)), "409 on_website");
  assert.deepEqual(await stored(q.id), { attempts: 0, results: 0 });

  const opened = await startOn(who, q, CAN);
  assert.equal(code(opened), "200");
  assert.deepEqual((opened.body.questions as Array<{ multiple?: boolean }>).map((x) => x.multiple ?? false), [false, true]);
  assert.ok(!opened.raw.includes(MARKER) && !opened.raw.includes("correct"));
  assert.equal(code(await startOn(who, q)), "409 on_website", "an open attempt is no other matter");
  const sent = await submitOn(who, q, opened.body.attemptId, answersTo(q, [1, [0]]));
  assert.deepEqual([code(sent), sent.body.score, sent.body.answeredCount], ["200", 50, 2]);
  const id = sent.body.submissionId as string;
  assert.equal(code(await resultOn(who, q, id)), "409 on_website");
  const seen = await resultOn(who, q, id, CAN);
  const [, two] = seen.body.questions as unknown as Array<Record<string, unknown>>;
  assert.deepEqual([two!.multiple, two!.selectedIndex, two!.selectedIndexes, two!.correct, two!.correctIndexes], [true, null, [0], false, undefined]);
  assert.ok(!seen.raw.includes(MARKER));
  const again = await startOn(who, q, CAN);
  const all = await submitOn(who, q, again.body.attemptId, answersTo(q, [1, [2, 0]]));
  const [, both] = (await resultOn(who, q, all.body.submissionId, CAN)).body.questions as unknown as Array<Record<string, unknown>>;
  assert.deepEqual([both!.selectedIndexes, both!.correct, both!.correctIndexes, both!.correctIndex], [[0, 2], true, [0, 2], 0]);

  const practice = await quiz({ practice: true });
  for (const query of ["", CAN]) assert.equal(code(await startOn(who, practice, query)), "409 on_website");
  assert.deepEqual(await stored(practice.id), { attempts: 0, results: 0 });
  await off(q);
  await off(practice);
});

// ── her record and the inbox ────────────────────────────────────────────────

test("My Record lists programme results under ASCEND assessments, not with the other quizzes", { skip }, async () => {
  const { myRecord } = await import("../../apps/web/src/lib/learning/record.ts");
  const q = await quiz();
  const school = await quiz({ school: true });
  const who = await participant("record", "active", { role: "teacher" });
  await takeOnWeb(who, q, [1, 2]);
  await c.query("INSERT INTO quiz_submissions (quiz_id, user_id, score, passed) VALUES ($1, $2, 100, true)", [school.id, who.id]);
  const rec = await myRecord(appDb(), { id: who.id, role: "teacher" });
  assert.deepEqual(rec.quizzes.map((x) => x.title), [school.title]);
  assert.deepEqual(rec.assessments.map((x) => [x.title, x.attempts, x.passed]), [[q.title, 1, true]]);
  const shown = await html(await page(who, "../../apps/web/src/app/(authenticated)/record"));
  const section = shown.slice(shown.indexOf('data-section="assessments"'));
  assert.ok(shown.includes('data-section="assessments"') && section.includes(q.title));
  await off(q);
});

test("opening an inbox item about a quiz goes to its address, programme or not", { skip }, async () => {
  const q = await quiz();
  const school = await quiz({ school: true });
  const who = await participant("inbox");
  const { GET } = await import("../../apps/web/src/app/api/notifications/[id]/open/route.ts");
  const open = async (entityId: string) => {
    const { rows } = await c.query("INSERT INTO notifications (user_id, kind, subject, entity_type, entity_id) VALUES ($1, 'meeting.scheduled', $2, 'quiz', $3) RETURNING id", [who.id, `Note ${w.t}`, entityId]);
    asWeb(who);
    const res = await GET(new Request("http://app.test/x"), { params: Promise.resolve({ id: rows[0].id as string }) });
    return new URL(res.headers.get("location")!, "http://app.test").pathname;
  };
  assert.equal(await open(q.id), `/programmes/assessments/${q.slug}`);
  assert.equal(await open(school.id), `/quizzes/${school.slug}`);
  assert.equal(await open(randomUUID()), "/inbox");
  assert.equal(await open("not-an-id"), "/inbox");
  await off(q);
});
