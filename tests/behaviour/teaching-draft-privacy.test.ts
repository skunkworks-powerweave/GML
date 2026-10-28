// A teacher's lesson plan is hers alone until she first sends it for approval
// (spec 172, AP-M; area 1 M) -- executed: the real /repo and /teaching pages and
// /api/quickfind, signed in as each role, against Postgres.
//
// ── THE DEFECT ───────────────────────────────────────────────────────────────
//
// The plan page told her "A draft: only you can see and change it until you
// send it", yet administrators, mentors and observers listed, counted, searched
// and opened her unsent plan in the Repository, an approver opened it on
// /teaching/plans/<id>, and both session pages named its lesson. Now a plan in
// `draft` (never sent) is absent for everyone but its author, administrators
// included; once sent it is visible to them as before. A programme outline
// still in draft (no owner) is not a teacher's draft and stays visible to staff.
//
// Session drafts stay readable by staff (M4): their hint now says so.
//
// The world is made here, not in _repo-privacy-world.ts: a draft plan there
// would shift the other privacy files' counts.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { render, withAppRouter, decodeEntities } from "./_ui.js";
import { closeAppDb, outcome, signIn } from "./_server-actions.js";
import { fixture, form, type Fixture } from "./_admin-fixture.js";
import { needsDatabase, withClient, tag } from "./_harness.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const APP = "../../apps/web/src/app/(authenticated)";
const PRIVATE = "A lesson from the teacher's own plan, not yet sent for approval.";

type Page = (props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) => Promise<unknown>;
type Seen = { status: "404" } | { status: "redirect"; location: string } | { status: "ok"; html: string; text: string };

const text = (html: string) =>
  decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");

/** Call <APP>/<file> as the signed-in user, and render what it returned. */
async function open(file: string, id = "", searchParams: Record<string, string> = {}): Promise<Seen> {
  const { default: page } = (await import(`${APP}/${file}`)) as { default: Page };
  const r = await outcome(() => page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(searchParams) }));
  if (r.kind === "notFound") return { status: "404" };
  if (r.kind === "redirect") return { status: "redirect", location: r.location };
  const html = await render(withAppRouter((r as { value: unknown }).value));
  return { status: "ok", html, text: text(html) };
}

async function page(file: string, id = "", searchParams: Record<string, string> = {}): Promise<{ html: string; text: string }> {
  const seen = await open(file, id, searchParams);
  assert.equal(seen.status, "ok", `${file} (${id}) answered ${JSON.stringify(seen)}`);
  return seen as { html: string; text: string };
}

function shows(out: string, shown: string[], hidden: string[], where: string): void {
  for (const s of shown) assert.ok(out.includes(s), `${where}: "${s}" should be shown`);
  for (const s of hidden) assert.ok(!out.includes(s), `${where}: "${s}" must not be shown`);
}

async function quickfindOutlines(q: string): Promise<string[]> {
  const { GET } = await import("../../apps/web/src/app/api/quickfind/route.ts");
  const res = await GET(new Request(`http://x/api/quickfind?q=${encodeURIComponent(q)}`));
  assert.equal(res.status, 200, `quickfind answered ${res.status}`);
  const { results } = (await res.json()) as { results: Array<{ kind: string; id: string }> };
  return results.filter((r) => r.kind === "outline").map((r) => r.id).sort();
}

/** The Course outlines figure of this world's subject on /repo/subjects, for the signed-in viewer. */
async function subjectOutlines(T: string): Promise<string> {
  const { html } = await page("repo/subjects/page.tsx", "", { q: T });
  const row = html.split("<tr").find((tr) => text(tr.split("</td>")[0] ?? "").trim().endsWith(`Subject ${T}`));
  assert.ok(row, `/repo/subjects lists no row for Subject ${T}`);
  return text([...row.matchAll(/<td[^>]*>(.*?)<\/td>/gs)][2]![1]!).trim();
}

/** /repo shows its Course outlines tile with a figure. */
function homeOutlines(out: string): void {
  assert.match(out, /Course outlines \d+/, `no outlines figure on /repo: ${out.slice(0, 1500)}`);
}

/**
 * Which of this world's outlines the /repo figure counts for the viewer. The
 * figure is a count of every course_outlines row under outlinesWhere
 * (repo/page.tsx; test_187 pins that), so it is checked on these rows only:
 * comparing the global figure races any test file that adds or removes outlines.
 */
async function homeCounts(viewer: { id: string; role: string }, w: World): Promise<string[]> {
  const { db } = await import("@gml/db");
  const { courseOutlines } = await import("@gml/db/schema");
  const { and, inArray } = await import("drizzle-orm");
  const { outlinesWhere, repoScope } = await import("../../apps/web/src/lib/teaching/visibility.ts");
  const where = and(inArray(courseOutlines.id, [w.draft, w.programmeDraft]), outlinesWhere(await repoScope(db, viewer)));
  return (await db.select({ id: courseOutlines.id }).from(courseOutlines).where(where)).map((r) => r.id).sort();
}

/**
 * Teacher A with a class; her draft plan PD (one lesson) and a programme
 * outline still in draft (no owner), for one subject; her draft session S that
 * uses PD's lesson. Logins: A, a programme admin, a mentor and an observer.
 */
async function world(f: Fixture, T: string) {
  const code = T.replace(/[^a-z0-9]/gi, "").slice(-10).toUpperCase();
  const district = await f.row("districts", { name: `District ${T}`, code: `D${code}` });
  const zone = await f.row("zones", { district_id: district, name: `Zone ${T}` });
  const school = await f.row("schools", { zone_id: zone, name: `School ${T}`, code: `S${code}`.slice(0, 16) });
  const users = {
    teacher: await f.user("teacher", "ta"),
    admin: await f.user("programme_admin", "pa"),
    mentor: await f.user("mentor", "m"),
    observer: await f.user("observer", "o"),
  };
  // Quick find's per-user throttle counters.
  f.defer(`DELETE FROM rate_limits WHERE key LIKE ANY($1)`, [Object.values(users).map((id) => `%:${id}`)]);
  const teacher = await f.row("teachers", { school_id: school, full_name: `Teacher ${T}`, user_id: users.teacher });
  const klass = await f.row("classes", { school_id: school, grade: 4, stage: "Primary" });
  await f.row("teacher_classes", { teacher_id: teacher, class_id: klass });
  const subject = await f.row("subjects", { name: `Subject ${T}`, code: `SB${code}`.slice(0, 16), grades_min: 1, grades_max: 10 });
  const names = {
    draft: `Draft plan ${T}`,
    lesson: `Draft lesson ${T}`,
    programmeDraft: `Programme draft ${T}`,
    programmeLesson: `Programme lesson ${T}`,
    topic: `Topic ${T}`,
  };
  const outline = (values: Record<string, unknown>) => f.row("course_outlines", { subject_id: subject, term: 1, ...values });
  const draft = await outline({ grade: 4, name: names.draft, owner_teacher_id: teacher, approval_status: "draft" });
  const programmeDraft = await outline({ grade: 5, name: names.programmeDraft, approval_status: "draft" });
  const lesson = await f.row("outline_lessons", { outline_id: draft, sequence: 1, title: names.lesson });
  const programmeLesson = await f.row("outline_lessons", { outline_id: programmeDraft, sequence: 1, title: names.programmeLesson });
  const sessionOf = (outline_lesson_id: string) =>
    f.row("sessions", {
      school_id: school,
      class_id: klass,
      subject_id: subject,
      teacher_id: teacher,
      outline_lesson_id,
      scheduled_date: new Date().toISOString().slice(0, 10),
      topic: names.topic,
      approval_status: "draft",
    });
  const session = await sessionOf(lesson);
  // Not a lesson the app's picker offers her; an administrator can set it in the sessions grid.
  const programmeSession = await sessionOf(programmeLesson);
  // What sending and deciding the plan create, removed before the rows above (defers run last-registered first).
  f.defer(`DELETE FROM approvals WHERE item_id = $1`, [draft]);
  f.defer(`DELETE FROM notifications WHERE entity_type = 'approval' AND entity_id IN (SELECT id::text FROM approvals WHERE item_id = $1)`, [draft]);
  return { users, subject, draft, programmeDraft, session, programmeSession, names };
}

type World = Awaited<ReturnType<typeof world>>;

const STAFF = [
  ["admin", "programme_admin"],
  ["mentor", "mentor"],
  ["observer", "observer"],
] as const;

/** What staff see of PD while it is a draft (hidden) or once sent (shown). */
async function staffSee(w: World, T: string, sent: boolean): Promise<void> {
  const n = w.names;
  const [shown, hidden] = sent ? [[n.draft], []] : [[], [n.draft]];
  for (const [who, role] of STAFF) {
    signIn({ id: w.users[who], role });
    const where = `${role} (${sent ? "sent" : "draft"})`;

    shows((await page("repo/outlines/page.tsx", "", { q: T })).text, [n.programmeDraft, ...shown], hidden, `${where} /repo/outlines`);
    assert.equal((await open("repo/outline/[id]/page.tsx", w.draft)).status, sent ? "ok" : "404", `${where} /repo/outline/PD`);
    shows((await page("repo/outline/[id]/page.tsx", w.programmeDraft)).text, [n.programmeDraft], [], `${where} a programme draft`);

    homeOutlines((await page("repo/page.tsx")).text);
    assert.deepEqual(
      await homeCounts({ id: w.users[who], role }, w),
      [w.programmeDraft, ...(sent ? [w.draft] : [])].sort(),
      `${where} /repo outlines figure`,
    );
    // The programme draft, and PD once it has been sent.
    assert.equal(await subjectOutlines(T), sent ? "2" : "1", `${where} /repo/subjects outlines`);
    shows(
      (await page("repo/subject/[id]/page.tsx", w.subject)).text,
      [`Course outlines (${sent ? 2 : 1})`, n.programmeDraft, ...shown],
      hidden,
      `${where} /repo/subject`,
    );

    assert.deepEqual(await quickfindOutlines(T), [w.programmeDraft, ...(sent ? [w.draft] : [])].sort(), `${where} quick find`);

    // The lesson's title and its outline link, or the sentence instead.
    const repoSession = await page("repo/session/[id]/page.tsx", w.session);
    const lesson = [n.lesson, `/repo/outline/${w.draft}"`];
    shows(repoSession.html, sent ? lesson : [], sent ? [] : [...lesson, n.draft], `${where} /repo/session/S`);
    shows(repoSession.text, sent ? [] : [PRIVATE], sent ? [PRIVATE] : [], `${where} /repo/session/S`);
  }

  signIn({ id: w.users.admin, role: "programme_admin" });
  const plan = await open("teaching/plans/[id]/page.tsx", w.draft);
  assert.equal(plan.status, sent ? "ok" : "404", "the admin's /teaching/plans/PD");
  shows(
    (await page("teaching/sessions/[id]/page.tsx", w.session)).text,
    sent ? [`${n.draft}: 1. ${n.lesson}`] : [PRIVATE],
    sent ? [PRIVATE] : [n.lesson, n.draft],
    `admin /teaching/sessions/S (${sent ? "sent" : "draft"})`,
  );
}

test("a draft lesson plan is its author's alone, administrators included, until she sends it", { skip }, async () => {
  const approvals = await import("../../apps/web/src/lib/approvals/index.ts");
  const { db } = await import("@gml/db");
  await withClient(async (c) => {
    const T = tag("tdraft");
    const f = fixture(c, T);
    try {
      const w = await world(f, T);
      const n = w.names;

      // Her own: every surface, and the hint promises what is now true.
      signIn({ id: w.users.teacher, role: "teacher" });
      shows((await page("teaching/plans/page.tsx")).text, [n.draft], [], "her /teaching/plans");
      const plan = await page("teaching/plans/[id]/page.tsx", w.draft);
      shows(plan.html, [n.draft, n.lesson], [], "her /teaching/plans/PD");
      shows(plan.text, ["A draft: only you can see and change it until you send it."], [], "her /teaching/plans/PD");
      shows((await page("repo/outlines/page.tsx", "", { q: T })).text, [n.draft], [], "her /repo/outlines");
      shows((await page("repo/outline/[id]/page.tsx", w.draft)).text, [n.draft, n.lesson], [], "her /repo/outline/PD");
      assert.deepEqual(await quickfindOutlines(T), [w.draft], "her quick find");
      // Her own plan; the programme draft is not an approved outline.
      assert.equal(await subjectOutlines(T), "1", "her /repo/subjects outlines");
      shows((await page("repo/session/[id]/page.tsx", w.session)).html, [n.lesson, `/repo/outline/${w.draft}"`], [], "her /repo/session/S");
      // A programme outline's lesson is not a teacher's plan: never the private sentence.
      shows((await page("repo/session/[id]/page.tsx", w.programmeSession)).text, [n.programmeLesson], [PRIVATE], "her session on a programme draft's lesson");
      // Her session draft is not private, and its hint no longer says it is.
      shows(
        (await page("teaching/sessions/[id]/page.tsx", w.session)).text,
        ["Programme administrators, mentors and observers can already read it."],
        ["only you can see"],
        "her /teaching/sessions/S",
      );

      await staffSee(w, T, false);

      // She sends it: everyone sees it, and it is in the queue.
      signIn({ id: w.users.teacher, role: "teacher" });
      const { submitPlanAction } = (await import(`${APP}/teaching/plans/actions.ts`)) as {
        submitPlanAction: (prev: unknown, fd: FormData) => Promise<{ ok?: string; error?: string } | undefined>;
      };
      assert.match((await submitPlanAction(undefined, form({ id: w.draft })))?.ok ?? "", /Sent for approval/);
      await staffSee(w, T, true);
      const admin = { id: w.users.admin, role: "programme_admin" as never };
      const [entry] = (await approvals.listApprovals(db as never, admin, { limit: 1000 })).filter((e) => e.itemId === w.draft);
      assert.ok(entry, "the sent plan is in the admin's queue");

      // Sent back for changes: it has been submitted, so it stays visible.
      assert.equal(
        (await approvals.decideApproval(db as never, { approvalId: entry.id, decision: "changes_requested", comment: "More detail", actor: admin })).ok,
        true,
      );
      assert.equal((await c.query(`SELECT approval_status FROM course_outlines WHERE id = $1`, [w.draft])).rows[0].approval_status, "changes_requested");
      await staffSee(w, T, true);
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

// Security review, gate 9 (spec 172 SX-SCOPE, rowscope#1): the session page
// decided "private" only for a viewer who was not the session's teacher, so a
// teacher given another teacher's session on a lesson of that teacher's unsent
// plan read the plan's name and the lesson's title. Now the plan's owner
// decides: anyone but her reads the sentence instead.
test("a teacher's session on a lesson of another teacher's unsent plan names neither, pending or approved; the author's own names hers", { skip }, async () => {
  await withClient(async (c) => {
    const T = tag("tdraftmove");
    const f = fixture(c, T);
    try {
      const w = await world(f, T);
      const n = w.names;
      const s = (await c.query(`SELECT school_id, class_id, subject_id, teacher_id, outline_lesson_id FROM sessions WHERE id = $1`, [w.session])).rows[0];
      const login = await f.user("teacher", "ty");
      const y = await f.row("teachers", { school_id: s.school_id, full_name: `Teacher Y ${T}`, user_id: login });
      // As an administrator could give them to her before the grid refused it (admin-draft-plans-grid).
      const sessionOf = (teacher: string, state: string) =>
        f.row("sessions", {
          school_id: s.school_id,
          class_id: s.class_id,
          subject_id: s.subject_id,
          teacher_id: teacher,
          outline_lesson_id: s.outline_lesson_id,
          scheduled_date: new Date().toISOString().slice(0, 10),
          topic: `${state} ${T}`,
          status: "complete",
          approval_status: state,
        });
      for (const state of ["pending", "approved"]) {
        const hers = await sessionOf(y, state);
        signIn({ id: login, role: "teacher" });
        shows((await page("teaching/sessions/[id]/page.tsx", hers)).text, [PRIVATE], [n.lesson, n.draft], `Y's ${state} session on PD's lesson`);
        const own = await sessionOf(s.teacher_id, state);
        signIn({ id: w.users.teacher, role: "teacher" });
        shows((await page("teaching/sessions/[id]/page.tsx", own)).text, [`${n.draft}: 1. ${n.lesson}`], [PRIVATE], `A's own ${state} session`);
      }
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});
