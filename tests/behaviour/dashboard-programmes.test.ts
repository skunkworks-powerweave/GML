// Programme work on Home (spec 172), through the real dashboard page against
// Postgres.
//
//   - a member's Home has no empty stat strip, and an ASCEND participant's
//     Today lists what she owes -- her consent form, her tasks -- each row
//     linking to the page that settles it, until she has done it;
//   - staff see the sessions they are staffed on and the next one; no row asks
//     them to mark attendance, which GML administrators record (AP-D);
//   - a teacher who is also an indigenous trainer or an ASCEND participant sees
//     those items after her own; a plain teacher sees none of them;
//   - an administrator's Programmes panel: every figure equals a count taken
//     straight from the tables, for a programme, RTT and all of them (the last
//     two between the counts taken just before and just after it, as files
//     running beside this one write teachers, each with an RTT enrolment).

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { drizzle } from "drizzle-orm/node-postgres";
import { signIn, closeAppDb, type TestUser } from "./_server-actions.js";
import { render, withAppRouter, decodeEntities, elements, attr, openingTags, resetRequest, request } from "./_ui.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { day, RTT, trainingWorld, type TrainingWorld } from "./_training-admin-world.js";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";
import type { Db } from "../../apps/web/src/lib/visibility.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
beforeEach(() => {
  resetRequest();
  signIn(null);
});

const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const appDb = () => (webRequire("@gml/db") as typeof import("@gml/db")).db;
const ASCEND = "00000000-0000-0000-0000-000000000102";
const DAY = 86_400_000;
const dashboard = () => import("../../apps/web/src/app/(authenticated)/dashboard/page.tsx");
const panelLib = () => import("../../apps/web/src/lib/programmes/panel.ts");
const attendanceLib = () => import("../../apps/web/src/lib/training/attendance.ts");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

/** Home as `who` sees it, with the query the address carries. */
async function home(who: TestUser, sp: Record<string, string> = {}): Promise<string> {
  signIn(who);
  const { default: Page } = await dashboard();
  return render(withAppRouter(await Page({ searchParams: Promise.resolve(sp) })));
}
/** The to-do rows of Home (above the Programmes panel, whose figures are links too): text and link. */
const rows = (html: string) =>
  elements(html.split('data-testid="programmes-panel"')[0]!, "a")
    .filter((a) => (attr(a.open, "class") ?? "").includes("gml-row-link"))
    .map((a) => ({ text: a.text.replace(/\s+/g, " ").trim(), href: attr(a.open, "href") ?? "" }));
const todo = (html: string, pattern: RegExp) => rows(html).find((r) => pattern.test(r.text));
const t = (path: string, locale: "en" | "hi" | "bo" = "en"): string =>
  path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale)) as string;

async function withFixture(prefix: string, body: (f: Fixture, tg: string) => Promise<void>) {
  await withClient(async (c) => {
    const tg = tag(prefix);
    const f = fixture(c, tg);
    const teachers: string[] = [];
    const row = f.row;
    f.row = async (table, values) => {
      const id = await row(table, values);
      if (table === "teachers") teachers.push(id);
      return id;
    };
    try {
      await body(f, tg);
    } finally {
      signIn(null);
      // Deactivating a teacher withdraws her RTT enrolment in the same statement
      // only while triggers fire (_post/024), so that is done first: no other
      // file's catalog check sees an inactive teacher with an open one.
      await c.query(`UPDATE teachers SET active = false WHERE id = ANY($1::uuid[])`, [teachers]);
      // Submitted attempts and marks are kept by design; the cleanup bypasses the triggers.
      await c.query(`SET session_replication_role = replica`);
      try {
        await f.cleanup();
      } finally {
        await c.query(`SET session_replication_role = origin`);
      }
    }
  });
}

/** An ASCEND participant with a login, one open task at her cohort, and what she needs to be enrolled. */
async function participant(f: Fixture, tg: string, user: TestUser, name: string) {
  const person = await f.row("ascend_participants", { user_id: user.id, full_name: `${name} ${tg}`, institution_kind: "na" });
  const cohort = await f.row("cohorts", { programme_id: ASCEND, code: `p${tg}`.slice(0, 24), label: `Cohort ${tg}` });
  const enrolment = await f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohort, ascend_participant_id: person });
  const task = await f.row("assignments", { programme_id: ASCEND, cohort_id: cohort, title: `Plan ${tg}`, requires_review: true, required_for_completion: true });
  const consent = async (status: string) => {
    const file = await f.row("files", { bucket: "documents", object_key: `consent/${tg}/${randomUUID()}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
    return f.row("consent_documents", {
      participant_id: person,
      programme_id: ASCEND,
      file_id: file,
      status,
      ...(status === "received" ? {} : { reviewed_at: new Date(), review_note: "Unsigned" }),
    });
  };
  return { person, cohort, enrolment, task, consent, title: `Plan ${tg}` };
}

test("a member's Home has no empty stat strip; a participant's Today lists her consent form and task, each linking to what settles it", { skip }, async () => {
  await withFixture("dashasc", async (f, tg) => {
    const tashi: TestUser = { id: await f.user("member", "tashi"), role: "member" };
    const p = await participant(f, tg, tashi, "Tashi");
    const c = f.c;

    const first = await home(tashi);
    assert.ok(!first.includes('class="card card-hi" style="padding:14px 20px"'), "no stat strip when there are no stats");
    assert.doesNotMatch(text(first), /Nothing pending/);
    assert.deepEqual(todo(first, /consent form/i), { text: t("home.dashboard.todos.consentNone"), href: "/programmes" });
    assert.deepEqual(todo(first, /Start your task/), { text: `Start your task: ${p.title}`, href: "/programmes/assignments" });

    // Begun and not sent: her draft's own page.
    const draft = await f.row("assignment_submissions", { assignment_id: p.task, programme_id: ASCEND, enrolment_id: p.enrolment, attempt: 1 });
    assert.deepEqual(todo(await home(tashi), /Finish and send/), { text: `Finish and send your task: ${p.title}`, href: `/programmes/assignments/${draft}` });

    // Sent back with changes requested: that attempt's page. A rejected consent form asks to be sent again.
    await c.query(`UPDATE assignment_submissions SET status = 'submitted', submitted_at = now() WHERE id = $1`, [draft]);
    await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now(), feedback = 'Add the year' WHERE id = $1`, [draft]);
    const consent = await p.consent("rejected");
    const sentBack = await home(tashi);
    assert.deepEqual(todo(sentBack, /Changes were requested/), { text: `Changes were requested on your task: ${p.title}`, href: `/programmes/assignments/${draft}` });
    assert.deepEqual(todo(sentBack, /not accepted/), { text: t("home.dashboard.todos.consentRejected"), href: "/programmes" });

    // Handed in and waiting, her next attempt sent: nothing is asked of her.
    await c.query(`UPDATE consent_documents SET status = 'received', reviewed_at = NULL, review_note = NULL WHERE id = $1`, [consent]);
    const next = await f.row("assignment_submissions", { assignment_id: p.task, programme_id: ASCEND, enrolment_id: p.enrolment, attempt: 2 });
    await c.query(`UPDATE assignment_submissions SET status = 'submitted', submitted_at = now() WHERE id = $1`, [next]);
    const done = await home(tashi);
    assert.deepEqual(rows(done), [], `rows: ${JSON.stringify(rows(done))}`);
    assert.match(text(done), /Nothing pending/);

    // Her words, in her language: every row has a Hindi and a Bhoti form.
    for (const locale of ["hi", "bo"] as const) {
      request.locale = locale;
      await c.query(`UPDATE consent_documents SET status = 'rejected', reviewed_at = now(), review_note = 'x' WHERE id = $1`, [consent]);
      assert.deepEqual(todo(await home(tashi), /./)?.text, t("home.dashboard.todos.consentRejected", locale), locale);
    }
  });
});

/** A past and a coming session of the world's cohort, two people enrolled, and a trainer staffed on both. */
async function staffed(f: Fixture, w: TrainingWorld, trainer: TestUser) {
  const role = await w.staff(trainer.id, "trainer", { valid_from: day(-30) });
  const past = await w.session(-2);
  const coming = await w.session(3);
  await w.duty(past, role, trainer.id, "trainer");
  await w.duty(coming, role, trainer.id, "trainer");
  const enrol = async (n: string) => {
    const person = await f.row("ascend_participants", { full_name: `${n} ${w.programme.slice(0, 8)}`, institution_kind: "na" });
    return f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, ascend_participant_id: person });
  };
  const a = await enrol("Ann");
  const b = await enrol("Bea");
  return { role, past, coming, a, b };
}

test("staff Home: sessions staffed on and the next one; no row asks to mark attendance (AP-D)", { skip }, async () => {
  await withFixture("dashstaff", async (f, tg) => {
    const w = await trainingWorld(f, tg);
    const trainer: TestUser = { id: await f.user("member", "trainer"), role: "member" };
    const helper: TestUser = { id: await f.user("member", "helper"), role: "member" };
    const s = await staffed(f, w, trainer);
    // An assistant is staffed on the same past session.
    await w.duty(s.past, await w.staff(helper.id, "assistant_trainer", { valid_from: day(-30) }), helper.id, "assistant_trainer");

    // Two people are unmarked at her past session; recording them is an administrator's work, not hers.
    const home1 = await home(trainer);
    assert.deepEqual(todo(home1, /staffed on/), { text: "2 training sessions you are staffed on", href: "/training" });
    assert.ok(!rows(home1).some((r) => r.href.startsWith("/attendance/")), `no row links to a sheet: ${JSON.stringify(rows(home1))}`);
    const next = todo(home1, /Next session/);
    assert.match(next!.text, new RegExp(`^Next session: S\\d+ ${tg}, `));
    assert.equal(next!.href, "/training");

    // In Hindi and Bhoti the same rows read in the reader's language, with their words filled in.
    for (const locale of ["hi", "bo"] as const) {
      request.locale = locale;
      const local = rows(await home(trainer));
      assert.ok(local.some((r) => r.href === "/training" && !/[{}]|Next session/.test(r.text) && /S\d+/.test(r.text)), `${locale}: next session`);
    }
    request.locale = "en";

    const assistant = await home(helper);
    assert.deepEqual(todo(assistant, /staffed on/), { text: "1 training session you are staffed on", href: "/training" });
    assert.equal(todo(assistant, /Next session/), undefined, "her only session is past");

    // A cancelled session is not coming up.
    await f.c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [s.coming]);
    assert.equal(todo(await home(trainer), /Next session/), undefined);
  });
});

test("a teacher who is also a trainer or an ASCEND participant sees those items after her own; a plain teacher sees none", { skip }, async () => {
  await withFixture("dashteach", async (f, tg) => {
    const w = await trainingWorld(f, tg);
    const asTeacher = (p: { user: string }): TestUser => ({ id: p.user, role: "teacher" });
    const plain = await w.teacherOf("Plain");
    const rinchen = await w.teacherOf("Rinchen");
    const padma = await w.teacherOf("Padma");

    // Rinchen: an indigenous trainer, live, with a session two days ago and one coming.
    const cert = await w.certify(rinchen);
    const role = await w.staff(rinchen.user, "indigenous_trainer", { certification_id: cert, valid_from: day(-30) });
    const past = await w.session(-2);
    await w.duty(past, role, rinchen.user, "trainer");
    await w.duty(await w.session(4), role, rinchen.user, "trainer");
    // Someone unmarked at her past session: still no row for it (AP-D).
    const person = await f.row("ascend_participants", { full_name: `Pupil ${tg}`, institution_kind: "na" });
    await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, ascend_participant_id: person });

    // Padma: a headmistress with an ASCEND participant record and an open task.
    await participant(f, tg, { id: padma.user, role: "teacher" }, "Padma");

    const programmeRow = /staffed on|Mark attendance|Next session|consent form|your task/i;
    const hers = rows(await home(asTeacher(rinchen)));
    assert.deepEqual(
      hers.filter((r) => programmeRow.test(r.text)).map((r) => r.href),
      ["/training", "/training"],
    );
    const padmas = rows(await home(asTeacher(padma)));
    assert.deepEqual(padmas.filter((r) => programmeRow.test(r.text)).map((r) => r.href), ["/programmes", "/programmes/assignments"]);
    // Her own rows come first.
    assert.ok(hers.findIndex((r) => /Unlock Observation/.test(r.text)) < hers.findIndex((r) => /staffed on/.test(r.text)));

    const plainHome = await home(asTeacher(plain));
    assert.deepEqual(rows(plainHome).filter((r) => programmeRow.test(r.text)), [], "a plain teacher's Home is her own");
  });
});

// ── the Programmes panel ─────────────────────────────────────────────────────

/** A tracking programme with the rows every figure counts, and rows each must leave out. */
async function figuresWorld(f: Fixture, w: TrainingWorld) {
  const c = f.c;
  const person = (n: string) => f.row("ascend_participants", { full_name: `${n} ${w.programme.slice(0, 8)}`, institution_kind: "na" });
  const enrol = async (cohort: string, n: string, status = "active") =>
    f.row("programme_enrolments", {
      programme_id: w.programme,
      cohort_id: cohort,
      ascend_participant_id: await person(n),
      status,
      ...(status === "active" || status === "paused" ? {} : { ended_on: day(0) }),
    });
  await c.query(`UPDATE cohorts SET status = 'closed' WHERE id = $1`, [w.otherCohort]);
  // Two phases: every cohort has two report rows, each carrying the cohort's figures; the panel counts a cohort once (its first row).
  await f.row("phases", { programme_id: w.programme, label: `Ph1 ${w.programme.slice(0, 8)}`, sequence: 1 });
  await f.row("phases", { programme_id: w.programme, label: `Ph2 ${w.programme.slice(0, 8)}`, sequence: 2 });
  const e = {
    a1: await enrol(w.cohort, "A1"),
    a2: await enrol(w.cohort, "A2"),
    a3: await enrol(w.cohort, "A3", "paused"),
    a4: await enrol(w.cohort, "A4", "withdrawn"),
    a5: await enrol(w.cohort, "A5", "completed"),
    b1: await enrol(w.otherCohort, "B1"),
    b2: await enrol(w.otherCohort, "B2", "completed"),
  };
  const session = (cohort: string, days: number, status: string, n: number, more: Record<string, unknown> = {}) =>
    f.row("rtt_sessions", { programme_id: w.programme, cohort_id: cohort, sequence: 100 + n, title: `Held ${n}`, scheduled_at: new Date(Date.now() + days * DAY).toISOString(), status, ...more });
  const s = {
    held5: await session(w.cohort, -5, "held", 1),
    past10: await session(w.cohort, -10, "scheduled", 2),
    old40: await session(w.cohort, -40, "held", 3),
    future: await session(w.cohort, 5, "scheduled", 4),
    cancelled: await session(w.cohort, -3, "cancelled", 5, { cancelled_at: new Date() }),
    other2: await session(w.otherCohort, -2, "held", 6),
  };
  f.defer(`DELETE FROM rtt_attendance WHERE rtt_session_id = ANY($1)`, [Object.values(s)]);
  const { markCohortAttendance } = await attendanceLib();
  const mark = async (sessionId: string, marks: Array<[string, "present" | "late" | "absent"]>) =>
    assert.equal((await markCohortAttendance(appDb(), { sessionId, marks: new Map(marks), actorId: w.admin })).ok, true);
  await mark(s.held5, [[e.a1, "present"], [e.a2, "late"], [e.a3, "absent"]]);
  await mark(s.past10, [[e.a1, "present"]]);
  await mark(s.other2, [[e.b1, "present"]]);

  // Consent forms: two waiting here, one verified, one waiting for another programme, and one
  // general (no programme) from B1, which counts here because B1 is enrolled here (area 3 section 6.2).
  const consent = async (participant: string, programme: string | null, status: string) => {
    const file = await f.row("files", { bucket: "documents", object_key: `consent/${w.programme}/${randomUUID()}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
    return f.row("consent_documents", { participant_id: participant, programme_id: programme, file_id: file, status, ...(status === "received" ? {} : { reviewed_at: new Date() }) });
  };
  const holder = async (id: string) => (await c.query(`SELECT ascend_participant_id AS p FROM programme_enrolments WHERE id = $1`, [id])).rows[0].p as string;
  await consent(await holder(e.a1), w.programme, "received");
  await consent(await holder(e.a2), w.programme, "received");
  await consent(await holder(e.a3), w.programme, "verified");
  await consent(await holder(e.a1), ASCEND, "received");
  await consent(await holder(e.b1), null, "received");

  // Attempts waiting for review: two here, one decided, and one in another programme; plus a pending approval of another kind.
  const task = (programme: string, cohort: string, title: string) => f.row("assignments", { programme_id: programme, cohort_id: cohort, title: `${title} ${w.programme.slice(0, 8)}` });
  const attempt = async (assignment: string, programme: string, enrolment: string, approval: string) => {
    const id = await f.row("assignment_submissions", { assignment_id: assignment, programme_id: programme, enrolment_id: enrolment });
    await c.query(`UPDATE assignment_submissions SET status = 'submitted', submitted_at = now() WHERE id = $1`, [id]);
    await f.row("approvals", { item_type: "assignment_submission", item_id: id, status: approval, submitted_by_user_id: w.admin, ...(approval === "pending" ? {} : { decided_at: new Date(), decided_by_user_id: w.admin }) });
    if (approval !== "pending") await c.query(`UPDATE assignment_submissions SET status = $2, decided_at = now() WHERE id = $1`, [id, approval]);
    return id;
  };
  await attempt(await task(w.programme, w.cohort, "T1"), w.programme, e.a1, "pending");
  await attempt(await task(w.programme, w.cohort, "T2"), w.programme, e.a2, "pending");
  await attempt(await task(w.programme, w.cohort, "T3"), w.programme, e.a1, "approved");
  await f.row("approvals", { item_type: "lesson_plan", item_id: randomUUID(), status: "pending", submitted_by_user_id: w.admin });

  const other = await f.row("programmes", { code: `T${w.programme.slice(0, 20)}`, name: `Other ${w.programme.slice(0, 8)}`, workflow: "tracking" });
  const otherCohort = await f.row("cohorts", { programme_id: other, code: "O1", label: `O1 ${w.programme.slice(0, 8)}` });
  const otherEnrolment = await f.row("programme_enrolments", { programme_id: other, cohort_id: otherCohort, ascend_participant_id: await person("O") });
  await attempt(await task(other, otherCohort, "TO"), other, otherEnrolment, "pending");
  // A general consent waiting from the other programme's participant: it counts there, not here.
  await consent(await holder(otherEnrolment), null, "received");
  return { e, s, other };
}

/** Every figure, counted straight from the tables for one programme (null: all). */
async function counted(f: Fixture, programme: string | null) {
  const p = programme;
  const one = async (sql: string) => Number((await f.c.query(sql, [p])).rows[0].n);
  // The condition on a programme, spelled out for each table.
  const on = (col: string) => `($1::uuid IS NULL OR ${col} = $1::uuid)`;
  const held = `(s.status = 'held' OR (s.status = 'scheduled' AND s.scheduled_at < now()))`;
  const sessions = `FROM rtt_sessions s WHERE s.cohort_id IS NOT NULL AND ${on("s.programme_id")} AND s.programme_id <> '${RTT}'`;
  return {
    activeEnrolments: await one(`SELECT count(*) n FROM programme_enrolments WHERE status = 'active' AND ${on("programme_id")}`),
    cohortsRunning: await one(`SELECT count(*) n FROM cohorts WHERE status = 'running' AND ${on("programme_id")}`),
    sessionsHeld: await one(`SELECT count(*) n ${sessions} AND ${held} AND s.scheduled_at >= now() - interval '30 days'`),
    attended: await one(
      `SELECT count(*) n FROM rtt_attendance a JOIN rtt_sessions s ON s.id = a.rtt_session_id JOIN programme_enrolments e ON e.id = a.enrolment_id AND e.cohort_id = s.cohort_id
        WHERE a.status IN ('present', 'late') AND e.status <> 'withdrawn' AND ${held} AND ${on("s.programme_id")} AND s.programme_id <> '${RTT}'`,
    ),
    possible: await one(
      `SELECT coalesce(sum(h.n * e.n), 0) n
         FROM (SELECT s.cohort_id, count(*) n ${sessions} AND ${held} GROUP BY s.cohort_id) h
         JOIN (SELECT cohort_id, count(*) n FROM programme_enrolments WHERE status <> 'withdrawn' GROUP BY cohort_id) e ON e.cohort_id = h.cohort_id`,
    ),
    // The programme's own forms, and the general forms of the people enrolled in it.
    consentWaiting: await one(
      `SELECT count(*) n FROM consent_documents c WHERE c.status = 'received' AND (${on("c.programme_id")} OR (c.programme_id IS NULL AND EXISTS (
         SELECT 1 FROM programme_enrolments e WHERE e.ascend_participant_id = c.participant_id AND e.programme_id = $1::uuid)))`,
    ),
    attemptsWaiting: await one(
      `SELECT count(*) n FROM approvals a JOIN assignment_submissions s ON s.id = a.item_id
        WHERE a.item_type = 'assignment_submission' AND a.status = 'pending' AND ${on("s.programme_id")}`,
    ),
    completions: await one(`SELECT count(*) n FROM programme_enrolments WHERE status = 'completed' AND ${on("programme_id")}`),
  };
}

const FIGURES = ["activeEnrolments", "cohortsRunning", "sessionsHeld", "attended", "possible", "consentWaiting", "attemptsWaiting", "completions"] as const;
type Figure = (typeof FIGURES)[number];
const pick = (panel: Record<Figure, number | null>, keys: readonly Figure[]) => Object.fromEntries(keys.map((k) => [k, panel[k]]));

/**
 * Each of `keys` that `read` gives lies between the tables' counts for `programme` taken just before
 * and just after it. A count can also fall and rise again in between (a file's cleanup), so a miss is
 * read again; a figure that is wrong misses every time.
 */
async function between(f: Fixture, programme: string | null, keys: readonly Figure[], read: () => Promise<Record<Figure, number | null>>) {
  let misses: string[] = [];
  for (let attempt = 0; attempt < 10; attempt++) {
    const before = await counted(f, programme);
    const got = await read();
    const after = await counted(f, programme);
    misses = keys
      .filter((k) => got[k] === null || got[k]! < Math.min(before[k], after[k]) || got[k]! > Math.max(before[k], after[k]))
      .map((k) => `${k}: ${got[k]} not within ${before[k]}..${after[k]}`);
    if (!misses.length) return;
  }
  assert.fail(`${programme ?? "all programmes"}: ${misses.join("; ")}`);
}

const figure = (html: string, key: string) => {
  const li = elements(html, "li").find((l) => attr(l.open, "data-figure") === key);
  assert.ok(li, `no figure ${key}`);
  const a = elements(li!.inner, "a")[0]!;
  return { text: text(a.inner), href: attr(a.open, "href") };
};

test("the Programmes panel: every figure equals a count from the tables, for a programme, for RTT and for all", { skip }, async () => {
  await withFixture("dashpanel", async (f, tg) => {
    const w = await trainingWorld(f, tg);
    const world = await figuresWorld(f, w);
    const { programmePanel } = await panelLib();
    const db = appDb();

    // The seeded world is not trivial: each figure has something to count and something to leave out.
    const mine = await counted(f, w.programme);
    assert.deepEqual(mine, { activeEnrolments: 3, cohortsRunning: 1, sessionsHeld: 3, attended: 4, possible: 14, consentWaiting: 3, attemptsWaiting: 2, completions: 2 });

    const own = await programmePanel(db, w.programme);
    assert.equal(own.selectedId, w.programme);
    assert.deepEqual(pick(own, FIGURES), mine, "the programme: its two forms and B1's general one");
    assert.ok(world.other, "another programme's rows exist");
    const other = await programmePanel(db, world.other);
    assert.equal(other.consentWaiting, 1, "the other programme: its participant's general form alone");
    assert.deepEqual(pick(other, FIGURES), await counted(f, world.other), "the other programme");

    // All programmes and RTT count rows that files running beside this one write: each teacher has an
    // RTT enrolment (_post/024). Each figure lies between the counts taken just before and just after it.
    await between(f, null, FIGURES, async () => {
      const all = await programmePanel(db, "all");
      assert.equal(all.selectedId, null, "all programmes");
      return all;
    });

    // RTT: sessions and attendance are not kept per cohort, as the reports page shows "—".
    const rtt = await programmePanel(db, RTT);
    assert.equal(rtt.selectedId, RTT);
    assert.deepEqual([rtt.sessionsHeld, rtt.attended, rtt.possible], [null, null, null]);
    await between(f, RTT, ["activeEnrolments", "cohortsRunning", "consentWaiting", "attemptsWaiting", "completions"], () => programmePanel(db, RTT));

    // The default is the first active programme that is not RTT, else all; nothing else decides it.
    // Files running beside this one create and delete programmes (cohort-attendance's "ASC <tag>"
    // sorts before ASCEND), so the query and the panels read one REPEATABLE READ snapshot.
    await drizzle(f.c).transaction(
      async (tx) => {
        const snap = tx as unknown as Db;
        const firstActive = (await f.c.query(`SELECT id FROM programmes WHERE active AND workflow <> 'rtt' ORDER BY name LIMIT 1`)).rows[0]?.id ?? null;
        for (const asked of [undefined, "", "nonsense", "00000000-0000-4000-8000-00000000dead"]) {
          assert.equal((await programmePanel(snap, asked)).selectedId, firstActive, `asked ${JSON.stringify(asked)}`);
        }
        await f.c.query(`UPDATE programmes SET active = false WHERE id = $1`, [w.programme]);
        assert.equal((await programmePanel(snap, w.programme)).selectedId, (await programmePanel(snap, undefined)).selectedId, "an inactive programme is not offered");
        assert.ok(!(await programmePanel(snap, undefined)).options.some((o) => o.id === w.programme));
        await f.c.query(`UPDATE programmes SET active = true WHERE id = $1`, [w.programme]);
      },
      { isolationLevel: "repeatable read" },
    );
  });
});

test("the Programmes panel on Home: the selector, each figure with its value and its link, for both administrator roles", { skip }, async () => {
  await withFixture("dashpanelui", async (f, tg) => {
    const w = await trainingWorld(f, tg);
    await figuresWorld(f, w);
    const expected = await counted(f, w.programme);

    for (const who of [{ id: w.sadmin, role: "super_admin" }, { id: w.admin, role: "programme_admin" }] as TestUser[]) {
      const html = await home(who, { programme: w.programme });
      const reports = `/admin/programmes/reports?programme=${w.programme}`;
      assert.deepEqual(figure(html, "activeEnrolments"), { text: `Active enrolments ${expected.activeEnrolments}`, href: reports });
      assert.deepEqual(figure(html, "cohortsRunning"), { text: `Cohorts running ${expected.cohortsRunning}`, href: "/admin/programmes" });
      assert.deepEqual(figure(html, "sessionsHeld"), { text: `Sessions held (last 30 days) ${expected.sessionsHeld}`, href: reports });
      assert.deepEqual(figure(html, "attendance"), { text: `Attendance ${expected.attended} of ${expected.possible} attended of possible`, href: reports });
      assert.deepEqual(figure(html, "consentWaiting"), { text: `Consent forms waiting for verification ${expected.consentWaiting}`, href: "/admin/programmes/consent" });
      assert.deepEqual(figure(html, "attemptsWaiting"), { text: `Assignment attempts waiting for review ${expected.attemptsWaiting}`, href: "/approvals?type=assignment_submission" });
      assert.deepEqual(figure(html, "completions"), { text: `Completions recorded ${expected.completions}`, href: reports });

      // The selector is a GET form: RTT, ASCEND and the others are options, the choice is selected, and "all" is one.
      const select = elements(html, "select").find((s) => attr(s.open, "name") === "programme")!;
      const options = elements(select.inner, "option").map((o) => ({ value: attr(o.open, "value"), selected: /\sselected(=|\s|>)/.test(o.open) }));
      assert.equal(options[0]!.value, "all");
      assert.deepEqual(options.filter((o) => o.selected).map((o) => o.value), [w.programme]);
      for (const id of [RTT, ASCEND, w.programme]) assert.ok(options.some((o) => o.value === id), `option ${id}`);
      const filter = openingTags(html, "form").find((tag) => attr(tag, "action") === "/dashboard");
      assert.equal(attr(filter!, "method"), "get");

      // In Hindi and Bhoti: the labels are the bundle's.
      for (const locale of ["hi", "bo"] as const) {
        request.locale = locale;
        const local = await home(who, { programme: w.programme });
        for (const key of ["activeEnrolments", "cohortsRunning", "sessionsHeld", "consentWaiting", "attemptsWaiting", "completions"]) {
          assert.ok(figure(local, key).text.startsWith(t(`home.dashboard.programmes.${key}`, locale)), `${locale}: ${key}`);
        }
        assert.ok(figure(local, "attendance").text.includes(t("home.dashboard.programmes.attendanceHint", locale)), locale);
      }
      request.locale = "en";

      // RTT: "—" where the figure is not per cohort.
      const rtt = await home(who, { programme: RTT });
      assert.match(figure(rtt, "sessionsHeld").text, /^Sessions held \(last 30 days\) — /);
      assert.match(figure(rtt, "attendance").text, /^Attendance — /);
      assert.equal(figure(rtt, "activeEnrolments").href, `/admin/programmes/reports?programme=${RTT}`);

      // All programmes: the links carry no filter.
      assert.equal(figure(await home(who, { programme: "all" }), "activeEnrolments").href, "/admin/programmes/reports");
    }

    // Only administrators have it.
    const teacher = await w.teacherOf("NoPanel");
    assert.ok(!(await home({ id: teacher.user, role: "teacher" })).includes('data-testid="programmes-panel"'));
  });
});

// ── Home stays up; its rows have their own keys ──────────────────────────────

/** Keys that two siblings share anywhere in a rendered element tree (React drops or repeats such rows on update). */
function duplicateKeys(node: unknown, found: string[] = []): string[] {
  if (Array.isArray(node)) {
    const keys = node.flatMap((c) => (c && typeof c === "object" && (c as { key?: unknown }).key != null ? [String((c as { key: unknown }).key)] : []));
    for (const k of keys) if (keys.indexOf(k) !== keys.lastIndexOf(k) && !found.includes(k)) found.push(k);
    node.forEach((c) => duplicateKeys(c, found));
  } else if (node && typeof node === "object" && "props" in node) {
    duplicateKeys((node as { props: { children?: unknown } }).props.children, found);
  }
  return found;
}

test("two tasks with one title give two rows with the same text and link, and no two rows share a React key", { skip }, async () => {
  await withFixture("dashkeys", async (f, tg) => {
    const tashi: TestUser = { id: await f.user("member", "tashi"), role: "member" };
    const p = await participant(f, tg, tashi, "Tashi");
    await f.row("assignments", { programme_id: ASCEND, cohort_id: p.cohort, title: p.title, requires_review: true, required_for_completion: true });

    signIn(tashi);
    const { default: Page } = await dashboard();
    const tree = await Page({ searchParams: Promise.resolve({}) });
    const same = rows(await render(withAppRouter(tree))).filter((r) => r.text === `Start your task: ${p.title}`);
    assert.equal(same.length, 2, "both tasks are listed, though they read alike");
    assert.deepEqual(duplicateKeys(tree), []);

    const { programmeTodos } = await import("../../apps/web/src/app/(authenticated)/dashboard/programme-todos.ts");
    const { getTranslations } = await import("next-intl/server");
    const list = await programmeTodos(await getTranslations("home.dashboard"), tashi.id, (d) => d.toISOString());
    assert.equal(new Set(list.map((r) => r.id)).size, list.length, "each programme row has its own id");
    assert.ok(list.length >= 3 && list.every((r) => r.id), "the consent form and both tasks");
  });
});

test("Home still renders when the programme rows cannot be read (a member's, and a teacher's own rows stay)", { skip }, async () => {
  await withFixture("dashfail", async (f, tg) => {
    const w = await trainingWorld(f, tg);
    const tashi: TestUser = { id: await f.user("member", "tashi"), role: "member" };
    await participant(f, tg, tashi, "Tashi");
    const padma = await w.teacherOf("Padma");
    await participant(f, `${tg}b`, { id: padma.user, role: "teacher" }, "Padma");
    assert.ok(todo(await home(tashi), /consent form/i), "the rows are there when the read works");

    // Her consent form's table cannot be read: the one read both roles' participant rows make.
    // Only through this process's app pool, so files running beside this one still read it.
    const pool = (webRequire("@gml/db") as { getPool: () => { query: (...args: unknown[]) => unknown } }).getPool();
    const query = pool.query;
    pool.query = function (this: unknown, ...args: unknown[]) {
      const q = args[0] as string | { text?: string };
      if (/\bconsent_documents\b/.test(typeof q === "string" ? q : (q?.text ?? ""))) {
        return Promise.reject(new Error(`relation "consent_documents" does not exist`));
      }
      return query.apply(this, args);
    };
    try {
      const member = await home(tashi);
      assert.deepEqual(rows(member), []);
      assert.match(text(member), /Nothing pending/);
      const teacher = await home({ id: padma.user, role: "teacher" });
      assert.ok(todo(teacher, /Unlock Observation/), "her own rows are there");
      assert.ok(!todo(teacher, /your task/), "and not the programme's");
    } finally {
      pool.query = query;
    }
  });
});

// ── the sidebar's subtitle, through the real layout ──────────────────────────

test("the sidebar names RTT for a member only with a live RTT role: an ASCEND trainer or participant reads Member, an RTT trainer or volunteer RTT · Member", { skip }, async () => {
  await withFixture("dashsub", async (f, tg) => {
    const w = await trainingWorld(f, tg);
    const subtitle = async (who: TestUser) => {
      signIn(who);
      request.cookies["gml-device"] = "desktop";
      const { default: Layout } = await import("../../apps/web/src/app/(authenticated)/layout.tsx");
      const html = (await render(withAppRouter(await Layout({ children: null })))).replace(/<!-- -->/g, "");
      return html.match(/letter-spacing:0\.12em[^>]*>([^<]*)</)?.[1];
    };
    const member = async (name: string, staff?: [programme: string, role: string, extra?: Record<string, unknown>]): Promise<TestUser> => {
      const user: TestUser = { id: await f.user("member", name), role: "member" };
      if (staff) await w.staff(user.id, staff[1], { programme_id: staff[0], valid_from: day(-30), ...staff[2] });
      return user;
    };

    assert.equal(await subtitle(await member("plain")), "RTT · Member", "a member with no grant");
    assert.equal(await subtitle(await member("atrainer", [w.programme, "trainer"])), "Member", "an ASCEND-side trainer");
    assert.equal(await subtitle(await member("aassist", [w.programme, "assistant_trainer"])), "Member", "an ASCEND-side assistant");
    assert.equal(await subtitle(await member("rtrainer", [RTT, "trainer"])), "RTT · Member", "an RTT trainer");
    assert.equal(await subtitle(await member("rvol", [RTT, "support", { engagement: "volunteer" }])), "RTT · Member", "an RTT volunteer");

    const both = await member("both", [RTT, "trainer"]);
    await participant(f, tg, both, "Both");
    assert.equal(await subtitle(both), "RTT · Member", "a participant who also holds an RTT role");
    const ended = await member("ended", [RTT, "trainer", { valid_to: day(-1) }]);
    await f.row("ascend_participants", { user_id: ended.id, full_name: `Ended ${tg}`, institution_kind: "na" });
    assert.equal(await subtitle(ended), "Member", "an ASCEND participant whose RTT role has ended");

    const teacher = await w.teacherOf("Dorje");
    await w.staff(teacher.user, "trainer", { programme_id: w.programme, valid_from: day(-30) });
    assert.equal(await subtitle({ id: teacher.user, role: "teacher" }), "RTT · Teacher", "a teacher stays as she was");
  });
});
