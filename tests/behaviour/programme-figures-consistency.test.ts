// One set of figures on Home, the reports, the cohort pages and their
// downloads (spec 172, AP-L; area 3 section 6.3), on real Postgres.
//
// One world: a tracking programme P with cohorts C1 and C2, ASCEND
// participants A to E in two zones of one district, held sessions, a general
// consent for B, an RTT teacher T at a school in the first zone, and an active
// closing rule on C1. After each of eight steps the Home panel's figures are
// compared with the reports, the cohort pages, the cohort CSVs and the consent
// queue:
//   - activeEnrolments and completions = the reports' "Active" and
//     "Completed" = the cohort-page rows with that chip = the CSV rows with
//     that status;
//   - attended and possible = the reports' sums = the cohort pages' totals =
//     the cohort CSVs' attended and sessions_held over the rows not withdrawn;
//   - consentWaiting = the queue's waiting rows whose participant is enrolled
//     in the programme (a general form counts for each programme she is in).
//
// For P every figure is this file's own rows, compared as it is. For all
// programmes (and RTT) Home and the reports also count what files running
// beside this one write, so each step runs in one REPEATABLE READ transaction
// that reads them just before and just after its own writes, at one clock:
// what others commit meanwhile is in neither read, so the change must be
// exactly the change of this world's own rows -- on the cohort pages, the
// CSVs, the queue, and the reports filtered to this world's district, which
// holds only its rows. No assertion rests on a whole-database total.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { stubSupabaseServer, request, render, withAppRouter, decodeEntities } from "./_ui.js";
import { signIn, outcome, closeAppDb, type TestUser } from "./_server-actions.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { startFakeStorage } from "./_storage.js";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";
import type { Db } from "../../apps/web/src/lib/visibility.ts";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { createClient } = webRequire("@supabase/supabase-js") as typeof import("@supabase/supabase-js");
const Papa = webRequire("papaparse") as { parse: (s: string, o: { header: boolean; skipEmptyLines: boolean }) => { data: Record<string, string>[] } };
const appDb = () => (webRequire("@gml/db") as { db: Db }).db;
const RTT = "00000000-0000-0000-0000-000000000101";
const RTT_ALL = "00000000-0000-0000-0000-000000000201";
const DAY = 86_400_000;
const GATE = "CONSENT_ORIGINAL_DELETION";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1");
const EN = (loadMessages("en") as unknown as { admin: { cohort: { status: Record<string, string>; consent: Record<string, string> } } }).admin.cohort;

const panelLib = () => import("../../apps/web/src/lib/programmes/panel.ts");
const reportsLib = () => import("../../apps/web/src/lib/programmes/reports.ts");
const cohortPage = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/page.tsx");
const cohortCsv = () => import("../../apps/web/src/app/api/admin/programmes/cohorts/[id]/report/route.ts");
const consentQueue = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/consent/page.tsx");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

/** The figures every surface gives; `consent` is the consent forms waiting. */
type Figures = { active: number; completed: number; attended: number; possible: number; consent: number };
type Counts = Omit<Figures, "consent">;
const strip = ({ consent: _, ...rest }: Figures): Counts => rest;
const minus = <F extends Record<string, number>>(a: F, b: F): F => Object.fromEntries(Object.keys(a).map((k) => [k, a[k]! - b[k]!])) as F;

type Reports = Awaited<ReturnType<Awaited<ReturnType<typeof reportsLib>>["programmeReport"]>>;
/** A report's columns added up as the reports page adds them: per cohort once, attendance over tracked cohorts. */
async function sums(rows: Reports): Promise<Counts> {
  const { shown } = await reportsLib();
  const s = shown(rows);
  const add = (list: typeof s, pick: (r: Reports[number]) => number) => list.reduce((n, x) => n + pick(x.row), 0);
  const cohorts = s.filter((x) => x.cohort);
  const tracked = s.filter((x) => x.sessions);
  return {
    active: add(cohorts, (r) => r.enrolments.active),
    completed: add(cohorts, (r) => r.enrolments.completed),
    attended: add(tracked, (r) => r.attended),
    possible: add(tracked, (r) => r.possible),
  };
}
async function report(db: Db, f: { programmeId?: string; districtId?: string; zoneId?: string }, now = new Date()): Promise<Counts> {
  const { programmeReport } = await reportsLib();
  return sums(await programmeReport(db, { programmeId: f.programmeId ?? null, cohortId: null, districtId: f.districtId ?? null, zoneId: f.zoneId ?? null }, now));
}
async function home(db: Db, programme: string, now = new Date()): Promise<Figures> {
  const { programmePanel } = await panelLib();
  const p = await programmePanel(db, programme, now);
  assert.equal(p.selectedId, programme === "all" ? null : programme);
  return { active: p.activeEnrolments, completed: p.completions, attended: p.attended ?? 0, possible: p.possible ?? 0, consent: p.consentWaiting };
}

/** Home and the reports for all programmes and for RTT: what the whole database holds, in the caller's transaction. */
type Wide = { home: Figures; reports: Counts; rttHome: Figures; rttReports: Counts };
async function wide(db: Db, now: Date): Promise<Wide> {
  return { home: await home(db, "all", now), reports: await report(db, {}, now), rttHome: await home(db, RTT, now), rttReports: await report(db, { programmeId: RTT }, now) };
}

/**
 * Run `write` in one REPEATABLE READ transaction on `c`, reading the figures
 * for all programmes and for RTT just before and just after it, at one clock.
 * The completion triggers (deferred to the commit) run before the second read.
 */
async function step<T>(c: Client, write: (db: Db) => Promise<T>): Promise<{ result: T; before: Wide; after: Wide }> {
  const now = new Date();
  return drizzle(c).transaction(
    async (tx) => {
      const db = tx as unknown as Db;
      const before = await wide(db, now);
      const result = await write(db);
      await c.query(`SET CONSTRAINTS ALL IMMEDIATE`);
      return { result, before, after: await wide(db, now) };
    },
    { isolationLevel: "repeatable read" },
  );
}

async function page(who: TestUser, load: () => Promise<unknown>): Promise<string> {
  signIn(who);
  const r = await outcome(async () => render(withAppRouter(await load())));
  assert.equal(r.kind, "returned", JSON.stringify(r));
  return String((r as { value: unknown }).value);
}
const key = (labels: Record<string, string>, shown: string) => {
  const k = Object.keys(labels).find((x) => labels[x] === shown);
  assert.ok(k, `"${shown}" is none of ${JSON.stringify(labels)}`);
  return k!;
};

/** A cohort page: each enrolment's status chip and consent (only `only`'s, when given), and the page's totals. */
async function cohortView(who: TestUser, cohort: string, only?: string) {
  const { default: Page } = await cohortPage();
  const html = await page(who, () => Page({ params: Promise.resolve({ id: cohort }), searchParams: Promise.resolve({}) }));
  const rows = new Map<string, { status: string; consent: string }>();
  for (const part of html.split(/(?=data-enrolment-id=")/).slice(1)) {
    const id = part.match(/^data-enrolment-id="([^"]+)"/)![1]!;
    if (only && id !== only) continue;
    const own = part.split(/data-section="allocation"/)[0]!;
    const status = key(EN.status, decodeEntities(own.match(/class="chip">([^<]*)</)![1]!));
    const consent = Object.keys(EN.consent).find((k) => text(own).includes(EN.consent[k]!));
    assert.ok(consent, `enrolment ${id}: no consent state`);
    rows.set(id, { status, consent: consent! });
  }
  const totals = text(html.match(/data-testid="cohort-totals"[^>]*>([\s\S]*?)<\/p>/)![1]!);
  const m = totals.match(/^(\d+) counted, (\d+) withdrawn · (\d+) sessions? held · (\d+) of (\d+) possible/);
  assert.ok(m, totals);
  return { rows, attended: Number(m![4]), possible: Number(m![5]) };
}

/** A cohort CSV's rows. Each call signs in a new administrator (the route allows each 30 downloads in 10 minutes). */
let downloads = 0;
async function cohortCsvRows(f: Fixture, cohort: string): Promise<Record<string, string>[]> {
  const { GET } = await cohortCsv();
  signIn({ id: await f.user("programme_admin", `csv${++downloads}`), role: "programme_admin" });
  const res = await GET(new Request("http://app.test/x"), { params: Promise.resolve({ id: cohort }) });
  assert.equal(res.status, 200);
  return Papa.parse((await res.text()).replace(/^﻿/, ""), { header: true, skipEmptyLines: true }).data.map((r) => ({ ...r, cohort }));
}

/** The world, built in the first step's transaction; every row goes again in `f.cleanup`. */
async function build(f: Fixture, t: string) {
  const c = f.c;
  const state = await f.row("states", { name: `State ${t}`, code: t.slice(-8) });
  const district = await f.row("districts", { name: `D ${t}`, code: `D${t.slice(-10)}`, state_id: state });
  const z1 = await f.row("zones", { district_id: district, name: `Z1 ${t}` });
  const z2 = await f.row("zones", { district_id: district, name: `Z2 ${t}` });
  const s1 = await f.row("schools", { zone_id: z1, name: `S1 ${t}`, code: `S1${t.slice(-10)}` });
  const s2 = await f.row("schools", { zone_id: z2, name: `S2 ${t}`, code: `S2${t.slice(-10)}` });
  const admin: TestUser = { id: await f.user("programme_admin", "padmin"), role: "programme_admin" };
  const sadmin: TestUser = { id: await f.user("super_admin", "sadmin"), role: "super_admin" };
  const logins = { c: await f.user("member", "c"), d: await f.user("member", "d") };

  const programme = await f.row("programmes", { code: `FG${t.slice(-20)}`.slice(0, 24), name: `Figures ${t}`, workflow: "tracking" });
  // Two phases: a report has two rows per cohort, and a column counts each cohort once.
  await f.row("phases", { programme_id: programme, label: `Ph1 ${t}`, sequence: 1 });
  await f.row("phases", { programme_id: programme, label: `Ph2 ${t}`, sequence: 2 });
  const c1 = await f.row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
  const c2 = await f.row("cohorts", { programme_id: programme, code: "C2", label: `C2 ${t}` });
  let n = 0;
  const session = (cohort: string, days: number, status: string) =>
    f.row("rtt_sessions", { programme_id: programme, cohort_id: cohort, sequence: ++n, title: `S${n} ${t}`, status, scheduled_at: new Date(Date.now() + days * DAY) });
  const s = { s1: await session(c1, -10, "held"), s2: await session(c1, -5, "held"), s3: await session(c1, 5, "scheduled"), s4: await session(c2, -3, "held") };

  const person = (name: string, school: string, zone: string, user: string | null = null) =>
    f.row("ascend_participants", { full_name: `${name} ${t}`, state_id: state, district_id: district, zone_id: zone, school_id: school, institution_kind: "school", user_id: user });
  const p = { a: await person("A", s1, z1), b: await person("B", s1, z1), c: await person("C", s2, z2, logins.c), d: await person("D", s2, z2, logins.d), e: await person("E", s1, z1) };
  const enrol = (participant: string, cohort: string) => f.row("programme_enrolments", { programme_id: programme, cohort_id: cohort, ascend_participant_id: participant });
  const e = {
    a: await enrol(p.a, c1),
    b: await enrol(p.b, c1),
    c: await enrol(p.c, c2),
    d: await enrol(p.d, c2),
    // Completed long ago: her original consent form is due for deletion (step 8).
    e: await f.row("programme_enrolments", {
      programme_id: programme,
      cohort_id: c1,
      ascend_participant_id: p.e,
      status: "completed",
      enrolled_on: new Date(Date.now() - 300 * DAY),
      ended_on: new Date(Date.now() - 200 * DAY),
    }),
  };
  const mark = (session: string, enrolment: string, status: string) => f.row("rtt_attendance", { rtt_session_id: session, enrolment_id: enrolment, status, marked_by_user_id: admin.id });
  await mark(s.s1, e.a, "present");
  await mark(s.s1, e.b, "present");
  await mark(s.s2, e.b, "absent");
  await mark(s.s4, e.c, "present");
  await mark(s.s4, e.d, "late");

  // Consent forms: B's general one (no programme), C's and E's waiting, D's verified.
  const consents = new Map<string, { participant: string; programme: string | null; key: string }>();
  const consent = async (participant: string, scope: string | null, status: string) => {
    const objectKey = `consent/${t}/${consents.size}.pdf`;
    const file = await f.row("files", { bucket: "documents", object_key: objectKey, mime_type: "application/pdf", kind: "attachment", status: "stored" });
    const id = await f.row("consent_documents", { participant_id: participant, programme_id: scope, file_id: file, status, ...(status === "received" ? {} : { reviewed_at: new Date() }) });
    consents.set(id, { participant, programme: scope, key: objectKey });
    return id;
  };
  await consent(p.b, null, "received");
  await consent(p.c, programme, "received");
  await consent(p.d, programme, "verified");
  const eConsent = await consent(p.e, programme, "received");

  // T: an RTT teacher, enrolled in RTT-ALL by _post/024.
  const teacher = await f.row("teachers", { school_id: s1, full_name: `T ${t}` });
  const tEnrolment = (await c.query(`SELECT id FROM programme_enrolments WHERE teacher_id = $1 AND cohort_id = $2`, [teacher, RTT_ALL])).rows[0].id as string;

  // C1's closing rule: both held sessions, all of them. Nobody meets it yet.
  const rule = await f.row("completion_rules", {
    programme_id: programme,
    cohort_id: c1,
    label: `Figures rule ${t}`,
    closes_enrolment: true,
    min_attendance_pct: 100,
    active: false,
    created_by_user_id: admin.id,
  });
  for (const item of [s.s1, s.s2]) await c.query(`INSERT INTO completion_rule_items (rule_id, programme_id, rtt_session_id) VALUES ($1, $2, $3)`, [rule, programme, item]);
  await c.query(`UPDATE completion_rules SET active = true, updated_at = now() WHERE id = $1`, [rule]);

  // Rows the steps and the triggers write, children first (a defer runs before what was registered earlier).
  f.defer(`DELETE FROM programme_enrolments WHERE programme_id = $1`, [programme]);
  f.defer(`DELETE FROM completion_rule_items WHERE programme_id = $1`, [programme]);
  f.defer(`DELETE FROM enrolment_completions WHERE programme_id = $1`, [programme]);
  f.defer(`DELETE FROM rtt_attendance WHERE rtt_session_id = ANY($1)`, [Object.values(s)]);
  return { t, district, z1, z2, s1, s2, admin, sadmin, logins, programme, c1, c2, s, p, e, consents, eConsent, teacher, tEnrolment, rule };
}
type World = Awaited<ReturnType<typeof build>>;

/** Everything this world's own rows show, read after a step's commit. */
async function own(f: Fixture, w: World) {
  const db = appDb();
  const pages = [await cohortView(w.admin, w.c1), await cohortView(w.admin, w.c2)];
  const rows = new Map(pages.flatMap((pg) => [...pg.rows]));
  // T's row among every RTT teacher's: hers is this world's own.
  const rtt = await cohortView(w.admin, RTT_ALL, w.tEnrolment);
  const tRow = rtt.rows.get(w.tEnrolment);
  assert.ok(tRow, "T is on RTT-ALL's page");
  const csvRows = [...(await cohortCsvRows(f, w.c1)), ...(await cohortCsvRows(f, w.c2))];
  const tCsv = (await cohortCsvRows(f, RTT_ALL)).find((r) => r.name === `T ${w.t}`);
  assert.ok(tCsv, "T is in RTT-ALL's CSV");

  const { default: Queue } = await consentQueue();
  const queue = await page(w.admin, () => Queue({ searchParams: Promise.resolve({}) }));
  const at = queue.indexOf("card card-hi");
  const waitingHtml = queue.slice(at, queue.indexOf("</section>", at));
  const waiting = new Map<string, string>();
  for (const part of waitingHtml.split(/(?=data-consent-id=")/).slice(1)) {
    const id = part.match(/^data-consent-id="([^"]+)"/)![1]!;
    if (w.consents.has(id)) waiting.set(id, text(part));
  }
  // Whose consent counts for P: the programme's own forms, and the general forms of the people enrolled in it.
  const inP = new Set(
    (await f.c.query(`SELECT ascend_participant_id AS p FROM programme_enrolments WHERE programme_id = $1`, [w.programme])).rows.map((r) => r.p as string),
  );
  const consentP = [...waiting.keys()].filter((id) => {
    const c = w.consents.get(id)!;
    return c.programme === w.programme || (c.programme === null && inP.has(c.participant));
  }).length;

  const statuses = [...rows.values()].map((r) => r.status);
  const fromPages: Counts = {
    active: statuses.filter((s) => s === "active").length,
    completed: statuses.filter((s) => s === "completed").length,
    attended: pages.reduce((n, pg) => n + pg.attended, 0),
    possible: pages.reduce((n, pg) => n + pg.possible, 0),
  };
  const counted = csvRows.filter((r) => r.status !== "withdrawn");
  const fromCsv: Counts = {
    active: csvRows.filter((r) => r.status === "active").length,
    completed: csvRows.filter((r) => r.status === "completed").length,
    attended: counted.reduce((n, r) => n + Number(r.attended), 0),
    possible: counted.reduce((n, r) => n + Number(r.sessions_held), 0),
  };
  const zone = async (zoneId: string) => {
    const pair = (r: Counts) => [r.active, r.completed];
    return {
      p: pair(await report(db, { programmeId: w.programme, zoneId })),
      all: pair(await report(db, { zoneId })),
      rtt: pair(await report(db, { programmeId: RTT, zoneId })),
    };
  };
  const tActive = Number(tRow!.status === "active");
  const tCompleted = Number(tRow!.status === "completed");
  return {
    homeP: await home(db, w.programme),
    reportsP: await report(db, { programmeId: w.programme }),
    // All programmes in this world's district: its own rows alone, T's RTT enrolment included.
    reportsHere: await report(db, { districtId: w.district }),
    zones: { z1: await zone(w.z1), z2: await zone(w.z2) },
    p: { ...fromPages, consent: consentP },
    csvP: fromCsv,
    all: { ...fromPages, active: fromPages.active + tActive, completed: fromPages.completed + tCompleted, consent: waiting.size },
    csvAll: { ...fromCsv, active: fromCsv.active + Number(tCsv!.status === "active"), completed: fromCsv.completed + Number(tCsv!.status === "completed") },
    t: { active: tActive, completed: tCompleted },
    consentStates: new Map([...rows].map(([id, r]) => [id, r.consent])),
    csvConsent: new Map(csvRows.map((r) => [`${r.cohort}: ${r.name}`, r.consent!])),
    waiting,
  };
}
type Own = Awaited<ReturnType<typeof own>>;
const NOTHING = { all: { active: 0, completed: 0, attended: 0, possible: 0, consent: 0 }, t: { active: 0, completed: 0 } };

/** [active, completed] of the zone-filtered reports: for P, for all programmes, for RTT. */
type Zone = { p: number[]; all: number[]; rtt: number[] };
type Expected = { p: [number, number, number, number, number]; z1: Zone; z2: Zone };

/** Every surface agrees after `label`; for all programmes and RTT, Home's and the reports' change is this world's own. */
function agree(label: string, o: Own, prev: Pick<Own, "all" | "t">, snap: { before: Wide; after: Wide }, want: Expected) {
  // P: only this world's rows.
  assert.deepEqual(o.homeP, o.p, `${label}: P, Home = the cohort pages and the consent queue`);
  assert.deepEqual(o.reportsP, strip(o.p), `${label}: P, the reports = the cohort pages`);
  assert.deepEqual(o.csvP, strip(o.p), `${label}: P, the cohort CSVs = the cohort pages`);
  const [active, completed, attended, possible, consent] = want.p;
  assert.deepEqual(o.p, { active, completed, attended, possible, consent }, `${label}: P's figures`);

  // All programmes: this world's own rows, then the change of the whole.
  assert.deepEqual(o.reportsHere, strip(o.all), `${label}: all programmes in this district, the reports = the cohort pages`);
  assert.deepEqual(o.csvAll, strip(o.all), `${label}: all programmes, the cohort CSVs = the cohort pages`);
  const mine = minus(o.all, prev.all);
  assert.deepEqual(minus(snap.after.home, snap.before.home), mine, `${label}: all programmes, Home changes by this world's own change`);
  assert.deepEqual(minus(snap.after.reports, snap.before.reports), strip(mine), `${label}: all programmes, the reports change by this world's own change`);
  const t = minus(o.t, prev.t);
  assert.deepEqual(pickT(minus(snap.after.rttHome, snap.before.rttHome)), t, `${label}: RTT, Home changes by T's own change`);
  assert.deepEqual(pickT(minus(snap.after.rttReports, snap.before.rttReports)), t, `${label}: RTT, the reports change by T's own change`);

  // Zone filters: the place is the current one.
  assert.deepEqual(o.zones, { z1: want.z1, z2: want.z2 }, `${label}: the zone-filtered reports`);
}
const pickT = (f: Counts) => ({ active: f.active, completed: f.completed });

test("Home's figures equal the reports', the cohort pages', their CSVs' and the consent queue's through eight changes, for P and for all programmes", { skip }, async () => {
  const { markCohortAttendance } = await import("../../apps/web/src/lib/training/attendance.ts");
  const { revokeCompletion } = await import("../../apps/web/src/lib/programmes/completion.ts");
  const { transferTeacher } = await import("../../apps/web/src/lib/teachers/postings.ts");
  const { deleteDueOriginals } = await import("../../apps/web/src/lib/consent-retention.ts");
  const { todayInProgramme } = await import("../../apps/web/src/lib/teaching/records.ts");
  await withClient(async (c) => {
    const t = tag("figures");
    const f = fixture(c, t);
    const storage = await startFakeStorage();
    try {
      // 1. The baseline: the world itself is the change.
      const built = await step(c, () => build(f, t));
      const w = built.result;
      let o = await own(f, w);
      agree("1 baseline", o, NOTHING, built, {
        p: [4, 1, 4, 8, 3],
        z1: { p: [2, 1], all: [3, 1], rtt: [1, 0] },
        z2: { p: [2, 0], all: [2, 0], rtt: [0, 0] },
      });
      const consentAtStart = { page: o.consentStates, csv: o.csvConsent };
      let prev = o;
      const next = async (label: string, write: (db: Db) => Promise<unknown>, want: Expected) => {
        const snap = await step(c, write);
        o = await own(f, w);
        agree(label, o, prev, snap, want);
        prev = o;
      };

      // 2. B leaves C1 and joins C2: her C1 row stays, withdrawn, outside the totals; her general consent still counts.
      await next(
        "2 B moves to C2",
        async () => {
          await c.query(
            `UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date, status_reason = 'Moved to C2',
               status_changed_at = now(), status_changed_by_user_id = $2, updated_at = now() WHERE id = $1`,
            [w.e.b, w.admin.id],
          );
          await c.query(`INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id) VALUES ($1, $2, $3)`, [w.programme, w.c2, w.p.b]);
        },
        { p: [4, 1, 3, 7, 3], z1: { p: [2, 1], all: [3, 1], rtt: [1, 0] }, z2: { p: [2, 0], all: [2, 0], rtt: [0, 0] } },
      );
      assert.deepEqual(o.consentStates.get(w.e.b), "received", "her withdrawn row still shows her general consent");

      // 3. A's school moves to the other zone: nothing unfiltered changes; the zone filter follows her.
      await next(
        "3 A's school moves zone",
        () => c.query(`UPDATE ascend_participants SET school_id = $2, zone_id = $3, updated_at = now() WHERE id = $1`, [w.p.a, w.s2, w.z2]),
        { p: [4, 1, 3, 7, 3], z1: { p: [1, 1], all: [2, 1], rtt: [1, 0] }, z2: { p: [3, 0], all: [3, 0], rtt: [0, 0] } },
      );

      // 4. Logins never enter a figure: C's becomes a teacher's, D's is deactivated.
      await next(
        "4 C's login a teacher's, D's deactivated",
        async () => {
          await c.query(`UPDATE users SET role = 'teacher' WHERE id = $1`, [w.logins.c]);
          await c.query(`UPDATE users SET active = false WHERE id = $1`, [w.logins.d]);
        },
        { p: [4, 1, 3, 7, 3], z1: { p: [1, 1], all: [2, 1], rtt: [1, 0] }, z2: { p: [3, 0], all: [3, 0], rtt: [0, 0] } },
      );

      // 5. An administrator marks A present at the second session: the rule completes her at the commit.
      await next(
        "5 A completed automatically",
        async (db) => {
          const r = await markCohortAttendance(db, { sessionId: w.s.s2, marks: new Map([[w.e.a, "present" as const]]), actorId: w.admin.id });
          assert.equal(r.ok, true, JSON.stringify(r));
        },
        { p: [3, 2, 4, 7, 3], z1: { p: [1, 1], all: [2, 1], rtt: [1, 0] }, z2: { p: [2, 1], all: [2, 1], rtt: [0, 0] } },
      );
      const [record] = (await c.query(`SELECT id, method FROM enrolment_completions WHERE enrolment_id = $1 AND revoked_at IS NULL`, [w.e.a])).rows;
      assert.equal(record?.method, "auto", "completed by the rule");

      // 6. Her completion is revoked: she is open again, and the rule never records her again.
      await next(
        "6 A's completion revoked",
        async (db) => assert.deepEqual(await revokeCompletion(db, w.admin, { completionId: record.id, reason: "Marked present at the wrong session" }), { ok: true }),
        { p: [4, 1, 4, 7, 3], z1: { p: [1, 1], all: [2, 1], rtt: [1, 0] }, z2: { p: [3, 0], all: [3, 0], rtt: [0, 0] } },
      );

      // 7. T is transferred to the other zone's school: RTT's unfiltered figures stay; the zone filter follows her school.
      const year = Number(todayInProgramme().slice(0, 4));
      await next(
        "7 T transferred",
        (db) => transferTeacher(db, { teacherId: w.teacher, toSchoolId: w.s2, leftYear: year, startYear: year, currentStartYear: null, removeClassLinks: false, actorId: w.admin.id }),
        { p: [4, 1, 4, 7, 3], z1: { p: [1, 1], all: [1, 1], rtt: [0, 0] }, z2: { p: [3, 0], all: [4, 0], rtt: [1, 0] } },
      );

      // 8. E's original consent form is deleted under the retention policy, the gate on: no consent figure moves.
      request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
      storage.put("documents", w.consents.get(w.eConsent)!.key, PDF, "application/pdf");
      const gate = process.env[GATE];
      process.env[GATE] = "enabled";
      try {
        await next(
          "8 E's original deleted",
          async (db) => assert.deepEqual(await deleteDueOriginals(db, w.sadmin, [w.eConsent], todayInProgramme()), { ok: true, deleted: [w.eConsent], skipped: [] }),
          { p: [4, 1, 4, 7, 3], z1: { p: [1, 1], all: [1, 1], rtt: [0, 0] }, z2: { p: [3, 0], all: [4, 0], rtt: [1, 0] } },
        );
      } finally {
        if (gate === undefined) delete process.env[GATE];
        else process.env[GATE] = gate;
      }
      assert.ok((await c.query(`SELECT original_deleted_at FROM consent_documents WHERE id = $1`, [w.eConsent])).rows[0].original_deleted_at, "the original is gone");
      assert.equal(storage.get("documents", w.consents.get(w.eConsent)!.key), undefined);
      assert.match(o.waiting.get(w.eConsent) ?? "", /Original deleted on/, "her form still waits in the queue, marked deleted");

      // No step changed a consent: every row that was there at the start shows the same on its page and in its CSV.
      for (const [id, state] of consentAtStart.page) assert.equal(o.consentStates.get(id), state, `enrolment ${id}: the cohort page's consent`);
      for (const [name, state] of consentAtStart.csv) assert.equal(o.csvConsent.get(name), state, `${name}: the CSV's consent`);
    } finally {
      signIn(null);
      await storage.close();
      await f.cleanup();
    }
  });
});
