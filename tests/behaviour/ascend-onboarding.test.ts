// Bulk onboarding of ASCEND participants (spec 172, AP-I), EXECUTED: the real
// library, action and pages, auth.ts and proxy.ts, against Postgres and
// ./_fake_gotrue.ts.
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
//   - a file goes to one planned or running cohort of a tracking programme;
//     an unknown column, a column named like a password, no rows or more than
//     200 refuse it whole, and nothing is written;
//   - each line is checked with the participants grid's own rules, and its
//     error is said in the admin's language (en, hi, bo); a cell holding a
//     NUL (U+0000), which a Postgres text cannot hold, refuses its own line by
//     its column, and never the file;
//   - matching is by e-mail, else by name and phone, never by a name alone; a
//     conflict is refused, never guessed; what could be another person is held
//     until its identity was proved (ascend-list-check.test.ts: the check, the
//     fingerprint, who may apply, releasing a row); a stored profile, an existing
//     login's role, an inactive profile and a withdrawn enrolment are never
//     changed; a new login is an active `member` with must_change_password;
//   - the report, its summary and the audit count as enrolled every row that
//     enrolled her, whatever else it did (a new login is created and enrolled);
//   - uploading the file again changes nothing, and two uploads of it at once
//     make one login, one profile and one enrolment per person;
//   - a name is compared by one function on both sides, nameKeySql in
//     Postgres, which takes as whitespace exactly what JavaScript's \s takes:
//     so a name pasted with a no-break space (U+00A0, U+202F, U+2007) or a
//     U+FEFF, new or stored before names were cleaned, and a name with a
//     capital that JavaScript and Postgres lower-case differently (İ, a final
//     Σ), is matched, enrolled once per programme and seen by the near-match;
//     a new name is stored with each run of spaces as one space;
//   - a row is all or nothing: a failure after its login was made removes the
//     login again, and the report says so;
//   - the generated password appears in no report, audit row, log line or
//     table: nobody can sign in with it;
//   - only administrators reach the page and the action.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { Client } from "pg";
import { React, request, resetRequest, form, outcome, closeAppDb, renderSync, webRequire } from "./_auth-harness.ts";
import { needsDatabase, DATABASE_URL, tag } from "./_harness.js";
import { authUsersTable, fakeGoTrue, ensureAuthSessionsTable, withRowFault, type FakeGoTrue } from "./_fake_gotrue.ts";
import type { OnboardingResult } from "../../apps/web/src/lib/programmes/onboarding.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();

const lib = () => import("../../apps/web/src/lib/programmes/onboarding.ts");
const serverClient = () => import("../../apps/web/src/lib/supabase/server.ts");
const onboardingActions = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/onboarding/actions.ts");
const RTT_ALL = "00000000-0000-0000-0000-000000000201";
const HEADER = "fullName,email,phone,institutionKind,school,institutionName,designation";

let pg: Client;
let fake: FakeGoTrue;
let restoreEnv: () => void;
let dropAuthUsers: () => Promise<void>;
const tags: string[] = [];
const IP = `203.0.113.${Math.floor(Math.random() * 250) + 1}`;
/** The administrator who uploads, with a login she can sign in with. */
let admin: { id: string; role: string; email: string; password: string };

type Locale = "en" | "hi" | "bo";
const msg = (locale: Locale, path: string, values: Record<string, string | number> = {}): string => {
  const v = path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${path} is not a message`);
  return Object.entries(values).reduce((s, [k, x]) => s.replace(`{${k}}`, String(x)), v as string);
};
const phone = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
/** Every row says that the identity was verified. */
const csvOf = (rows: string[][], header = HEADER) => [`${header},identityVerified`, ...rows.map((r) => [...r, "yes"].join(","))].join("\n");

before(async () => {
  if (skip) return;
  pg = new Client({ connectionString: DATABASE_URL });
  await pg.connect();
  await ensureAuthSessionsTable(pg);
  dropAuthUsers = await authUsersTable();
  await pg.query("ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS raw_app_meta_data jsonb");
  fake = await fakeGoTrue({
    sessionTable: pg,
    hook: async (id) => {
      const { rows } = await pg.query<{ role: string; active: boolean }>("SELECT role, active FROM users WHERE id = $1", [id]);
      if (!rows[0]?.active) return { error: { http_code: 403, message: "not active" } };
      return { role: rows[0].role };
    },
  });
  restoreEnv = fake.install();
  const t = tag("onb-admin");
  tags.push(t);
  admin = { id: randomUUID(), role: "super_admin", email: `padmin.${t}@example.test`, password: `pw-${randomUUID()}` };
  await pg.query("INSERT INTO users (id, email, name, role, active) VALUES ($1, $2, 'Onboarding Admin', 'super_admin', true)", [admin.id, admin.email]);
  fake.addUser({ id: admin.id, email: admin.email, password: admin.password });
});

after(async () => {
  if (skip) return;
  // The database keeps a participant who has a username (_post/033): this connection may clean up all the same.
  await pg.query("SET session_replication_role = replica");
  for (const t of tags.reverse()) {
    const like = `%${t}%`;
    await pg.query("DELETE FROM programme_enrolments WHERE cohort_id IN (SELECT id FROM cohorts WHERE label LIKE $1)", [like]);
    await pg.query("DELETE FROM programme_enrolments WHERE ascend_participant_id IN (SELECT id FROM ascend_participants WHERE full_name LIKE $1)", [like]);
    await pg.query("DELETE FROM ascend_participants WHERE full_name LIKE $1", [like]);
    await pg.query("DELETE FROM users WHERE email LIKE $1", [like]);
    await pg.query("DELETE FROM cohorts WHERE label LIKE $1", [like]);
    await pg.query("DELETE FROM programmes WHERE name LIKE $1", [like]);
    await pg.query("DELETE FROM schools WHERE name LIKE $1", [like]);
    await pg.query("DELETE FROM zones WHERE name LIKE $1", [like]);
    await pg.query("DELETE FROM districts WHERE name LIKE $1", [like]);
    await pg.query("DELETE FROM states WHERE name LIKE $1", [like]);
  }
  restoreEnv();
  await fake.close();
  await dropAuthUsers();
  await pg.end();
  await closeAppDb();
});

/** A placed school and a tracking programme with two running cohorts, all named with this test's tag. */
async function world(label: string) {
  const t = tag(label);
  tags.push(t);
  const one = async (q: string, p: unknown[]) => (await pg.query(q, p)).rows[0].id as string;
  const state = await one("INSERT INTO states (name, code) VALUES ($1, $2) RETURNING id", [`State ${t}`, t.slice(-8)]);
  const district = await one("INSERT INTO districts (name, code, state_id) VALUES ($1, $2, $3) RETURNING id", [`District ${t}`, t.slice(-12), state]);
  const zone = await one("INSERT INTO zones (district_id, name) VALUES ($1, $2) RETURNING id", [district, `Zone ${t}`]);
  const schoolName = `School ${t}`;
  const school = await one("INSERT INTO schools (zone_id, name, code) VALUES ($1, $2, $3) RETURNING id", [zone, schoolName, `s${t.slice(-11)}`]);
  const programme = await one("INSERT INTO programmes (code, name, workflow) VALUES ($1, $2, 'tracking') RETURNING id", [`T${t.slice(-22)}`, `Tracking ${t}`]);
  const cohort = await one("INSERT INTO cohorts (programme_id, code, label) VALUES ($1, 'C1', $2) RETURNING id", [programme, `C1 ${t}`]);
  const otherCohort = await one("INSERT INTO cohorts (programme_id, code, label) VALUES ($1, 'C2', $2) RETURNING id", [programme, `C2 ${t}`]);
  const user = async (label: string, role: string, extra = "") => {
    const id = randomUUID();
    await pg.query(`INSERT INTO users (id, email, name, role, active) VALUES ($1, $2, $3, $4::role, true)`, [id, `${label}.${t}@example.test`, `${label} ${t}`, role]);
    if (extra) await pg.query(`UPDATE users SET ${extra} WHERE id = $1`, [id]);
    return id;
  };
  const profile = (name: string, values: { phone?: string | null; userId?: string | null; active?: boolean } = {}) =>
    one("INSERT INTO ascend_participants (full_name, phone, institution_kind, user_id, active) VALUES ($1, $2, 'na', $3, $4) RETURNING id", [
      `${name} ${t}`,
      values.phone ? `+91${values.phone}` : null,
      values.userId ?? null,
      values.active ?? true,
    ]);
  const email = (label: string) => `${label}.${t}@example.test`;
  return { t, school, schoolName, district, programme, cohort, otherCohort, user, profile, email };
}

async function deps() {
  const { supabaseAdmin } = await serverClient();
  const { db } = webRequire("@gml/db") as { db: import("../../apps/web/src/lib/visibility.ts").Db };
  return { db, admin: supabaseAdmin() };
}

type Opts = { locale?: Locale; actor?: { id: string; role: string } };

async function check(cohortId: string, csv: string, opts: Opts = {}) {
  const { checkOnboardingFile } = await lib();
  resetRequest({ "x-real-ip": IP });
  request.locale = opts.locale ?? "en";
  return checkOnboardingFile(await deps(), opts.actor ?? admin, { cohortId, csv });
}

/**
 * A list as a super admin (or `actor`) takes it all the way: checked, applied with every existing login and paper row
 * ticked, and then each held row released after proof. The report is one: what each row ended as. `first` is the report
 * of the list without the releases.
 */
async function onboard(cohortId: string, csv: string, opts: Opts = {}): Promise<OnboardingResult & { first: OnboardingResult }> {
  const { onboardParticipants } = await lib();
  const actor = opts.actor ?? admin;
  const checked = await check(cohortId, csv, opts);
  const confirmed = checked.rows.filter((r) => r.state === "existing" || r.state === "paper").map((r) => r.key);
  const first = await onboardParticipants(await deps(), actor, { cohortId, csv, fingerprint: checked.fingerprint ?? "", confirmed });
  const rows = new Map(first.rows.map((r) => [r.line, r]));
  const counts = { ...first.counts };
  if (!first.error) {
    for (const held of checked.rows.filter((r) => r.state === "held")) {
      const { fingerprint } = await check(cohortId, csv, opts);
      const one = await onboardParticipants(await deps(), actor, { cohortId, csv, fingerprint: fingerprint ?? "", release: { key: held.key, proof: "document", seen: true, reason: "Seen in person by GML" } });
      assert.equal(one.error, null, `releasing line ${held.line}`);
      rows.set(held.line, one.rows[0]!);
      counts.waiting -= 1;
      for (const k of Object.keys(counts) as (keyof typeof counts)[]) counts[k] += one.counts[k];
    }
  }
  return { ok: first.ok && counts.error === 0, error: first.error, rows: [...rows.values()].sort((x, y) => x.line - y.line), counts, first };
}

const byLine = (rows: Array<{ line: number }>) => new Map(rows.map((r) => [r.line, r as Record<string, unknown>]));
const count = async (q: string, p: unknown[]) => Number((await pg.query(q, p)).rows[0].n);
const authCreates = () => fake.calls("POST", "/admin/users");

/** What everything printed to the console while `run` ran, beside its result. */
async function captureConsole<T>(run: () => Promise<T>): Promise<{ value: T; printed: string }> {
  const lines: string[] = [];
  const methods = ["log", "info", "warn", "error", "debug"] as const;
  const saved = methods.map((m) => console[m]);
  for (const m of methods) {
    console[m] = (...args: unknown[]) => void lines.push(args.map((a) => (a instanceof Error ? `${a.stack} ${JSON.stringify(a)}` : typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  }
  try {
    return { value: await run(), printed: lines.join("\n") };
  } finally {
    methods.forEach((m, i) => (console[m] = saved[i]!));
  }
}

async function signInThroughApp(email: string, password: string) {
  resetRequest({ "x-real-ip": IP });
  const { signInWithPassword } = await import("../../apps/web/src/auth.ts");
  const r = await signInWithPassword(email, password);
  assert.equal(r.error, null, `sign-in as ${email}: ${String(r.error)}`);
}

const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };
function renderPage(element: unknown): string {
  const { AppRouterContext } = webRequire("next/dist/shared/lib/app-router-context.shared-runtime") as {
    AppRouterContext: import("react").Context<unknown>;
  };
  return renderSync(React.createElement(AppRouterContext.Provider, { value: router }, element as never));
}

// ── the file ─────────────────────────────────────────────────────────────────

test("the sample on the page parses with no errors", { skip }, async () => {
  const { ONBOARDING_SAMPLE } = await lib();
  const w = await world("onb-sample");
  const r = await check(w.cohort, ONBOARDING_SAMPLE);
  assert.deepEqual([r.error, r.rows.map((x) => x.state)], [null, ["new", "paper"]]);
});

test("each refused line is said in the admin's language, by the grid's own rules", { skip }, async () => {
  const w = await world("onb-lines");
  const csv = csvOf([
    ["", w.email("noname"), phone(), "na", "", "", ""],
    [`Nobody ${w.t}`, "", "", "na", "", "", ""],
    [`Bad Mail ${w.t}`, "not-an-address", phone(), "na", "", "", ""],
    [`Wrong School ${w.t}`, w.email("school"), phone(), "school", `No such school ${w.t}`, "", ""],
    [`Long Title ${w.t}`, w.email("long"), phone(), "na", "", "", "x".repeat(121)],
    [`Fine ${w.t}`, w.email("fine"), phone(), "school", w.schoolName, "", "Headmaster"],
  ]);
  const seen: Record<string, string[]> = {};
  for (const locale of ["en", "hi", "bo"] as const) {
    const r = await check(w.cohort, csv, { locale });
    assert.equal(r.error, null);
    assert.equal(r.counts.new, 1, `${locale}: only the last line is valid (its school is named, and fills in the rest)`);
    const errors = r.rows.filter((x) => x.state === "refused").map((x) => ({ ...x, message: x.why.join(" ") }));
    const lines = byLine(errors);
    assert.deepEqual([...lines.keys()], [2, 3, 4, 5, 6], JSON.stringify(errors));
    assert.match(String(lines.get(2)!.message), /^fullName/, "a missing name names its column");
    assert.equal(lines.get(3)!.message, msg(locale, "admin.onboarding.error.emailOrPhone"));
    assert.equal(lines.get(4)!.message, msg(locale, "admin.onboarding.error.emailInvalid"));
    assert.match(String(lines.get(5)!.message), new RegExp(`^school: .*No such school ${w.t}`));
    assert.match(String(lines.get(6)!.message), /^designation/);
    const script = { en: /[A-Za-z]{3}/, hi: /[ऀ-ॿ]/, bo: /[ༀ-࿿]/ }[locale];
    for (const l of [2, 3, 4, 5, 6]) assert.match(String(lines.get(l)!.message), script, `${locale}: line ${l} is in ${locale}`);
    seen[locale] = errors.map((e) => e.message);
  }
  assert.notDeepEqual(seen.en, seen.hi);
  assert.notDeepEqual(seen.en, seen.bo);
});

test("a cell holding a NUL (U+0000), which a Postgres text cannot hold, refuses only its own line, by its column; the other lines are applied", { skip }, async () => {
  const w = await world("onb-nul");
  const good = `Padma Lhamo ${w.t}`;
  const ph = phone();
  // Each of these once reached Postgres: the name in its match, the place in
  // the lookup of the file's places (both stopped the whole file), the e-mail
  // and the designation in the row's own transaction.
  const lines = [
    [`Dolma\u0000Angmo ${w.t}`, "", phone(), "na", "", "", ""],
    [good, "", ph, "na", "", "", ""],
    [`Stanzin Dolkar ${w.t}`, "", phone(), "school", `${w.schoolName}\u0000`, "", ""],
    [`Tsering Yangzom ${w.t}`, `tsering\u0000.${w.t}@example.test`, phone(), "na", "", "", ""],
    [`Rigzin Angmo ${w.t}`, "", phone(), "na", "", "", "Head\u0000master"],
  ];
  const refused = (locale: Locale) =>
    (["fullName", "school", "email", "designation"] as const).map((column, n) => [[2, 4, 5, 6][n], msg(locale, "admin.onboarding.error.nulCharacter", { column })]);
  // Her name alone, beside a good line.
  const said = (c: Awaited<ReturnType<typeof check>>) => c.rows.filter((x) => x.state === "refused").map((x) => [x.line, x.why.join(" ")]);
  const nameOnly = await check(w.cohort, csvOf(lines.slice(0, 2)));
  assert.deepEqual([nameOnly.error, nameOnly.counts.paper, said(nameOnly)], [null, 1, refused("en").slice(0, 1)], "a name holding a NUL");
  const csv = csvOf(lines);
  for (const locale of ["en", "hi", "bo"] as const) {
    const r = await check(w.cohort, csv, { locale });
    assert.equal(r.error, null);
    assert.equal(r.counts.paper, 1, `${locale}: the good line is still valid`);
    assert.deepEqual(said(r), refused(locale), `${locale}: each line with a NUL, by its column`);
  }
  const creates = authCreates().length;
  const r = await onboard(w.cohort, csv);
  assert.equal(r.error, null);
  assert.deepEqual(
    r.rows.map((x) => [x.line, x.outcome === "error" ? x.message : x.outcome]),
    [...refused("en"), [3, "created_profile"]].sort((a, b) => Number(a[0]) - Number(b[0])),
  );
  assert.deepEqual(r.counts, { created_login: 0, created_profile: 1, linked: 0, enrolled: 1, unchanged: 0, waiting: 0, error: 4 });
  assert.equal(authCreates().length, creates, "no login was made");
  const { rows } = await pg.query("SELECT full_name FROM ascend_participants WHERE full_name LIKE $1 OR phone = $2", [`%${w.t}%`, `+91${ph}`]);
  assert.deepEqual(rows, [{ full_name: good }], "the good line's profile, and no other");
  assert.equal(await count("SELECT count(*) AS n FROM programme_enrolments WHERE cohort_id = $1", [w.cohort]), 1);
});

test("a file of one column, or with a column that has no name, is refused in the admin's language", { skip }, async () => {
  const w = await world("onb-col");
  for (const locale of ["en", "hi", "bo"] as const) {
    // Papa cannot tell the delimiter of a file with one column; the grid's import says so from the bundle.
    const one = await check(w.cohort, "fullName\nPema\nDolma\n", { locale });
    assert.deepEqual([one.error, one.fingerprint, one.rows], [
      null,
      null,
      [{ key: "", line: 1, fullName: "", email: null, state: "refused", why: [msg(locale, "adminData.import.parse.UndetectableDelimiter", { delimiter: "','" })] }],
    ]);
    // A trailing comma, or a blank column a spreadsheet kept: named by its place, since it has no name.
    const unnamed = await check(w.cohort, csvOf([["Pema", "", phone(), "na", ""]], "fullName,email,phone,institutionKind,"), { locale });
    assert.deepEqual([unnamed.error, unnamed.rows], [msg(locale, "admin.onboarding.error.unnamedColumn", { position: "5" }), []]);
  }
});

test("a column named like a password, an unknown column, no rows or too many refuse the whole file, and nothing is written", { skip }, async () => {
  const w = await world("onb-file");
  const { ONBOARDING_MAX_ROWS } = await lib();
  const row = [`Pema ${w.t}`, w.email("pema"), phone(), "na"];
  const creates = authCreates().length;
  for (const column of ["password", "Initial Password", "pwd", "secret"]) {
    const r = await onboard(w.cohort, csvOf([[...row, "hunter2-not-real"]], `fullName,email,phone,institutionKind,${column}`));
    assert.deepEqual({ ok: r.ok, error: r.error, rows: r.rows }, { ok: false, error: msg("en", "admin.onboarding.error.passwordColumn"), rows: [] }, column);
  }
  const unknown = await onboard(w.cohort, csvOf([[...row, "x"]], "fullName,email,phone,institutionKind,userId"));
  assert.equal(unknown.error, msg("en", "admin.onboarding.error.unknownColumn", { column: "userId" }));
  assert.equal((await onboard(w.cohort, "fullName,email,phone,institutionKind\n")).error, msg("en", "admin.onboarding.error.noRows"));
  const many = Array.from({ length: ONBOARDING_MAX_ROWS + 1 }, (_, i) => [`Many ${i} ${w.t}`, "", phone(), "na"]);
  const tooMany = await onboard(w.cohort, csvOf(many, "fullName,email,phone,institutionKind"));
  assert.equal(tooMany.error, msg("en", "admin.onboarding.error.tooManyRows", { max: ONBOARDING_MAX_ROWS }));

  assert.equal(authCreates().length, creates, "no login was made");
  assert.equal(await count("SELECT count(*) AS n FROM ascend_participants WHERE full_name LIKE $1", [`%${w.t}`]), 0);
  assert.equal(await count("SELECT count(*) AS n FROM programme_enrolments WHERE cohort_id = $1", [w.cohort]), 0);
});

test("only a planned or running cohort of a tracking programme takes a file", { skip }, async () => {
  const w = await world("onb-cohort");
  const csv = csvOf([[`Angmo ${w.t}`, "", phone(), "na", "", "", ""]]);
  const refused = msg("en", "admin.onboarding.error.cohortNotTracking");
  assert.equal((await onboard(RTT_ALL, csv)).error, refused, "the RTT cohort");
  await pg.query("UPDATE cohorts SET status = 'closed' WHERE id = $1", [w.otherCohort]);
  assert.equal((await onboard(w.otherCohort, csv)).error, refused, "a closed cohort");
  assert.equal((await onboard("not-a-uuid", csv)).error, refused);
  assert.equal(await count("SELECT count(*) AS n FROM ascend_participants WHERE full_name LIKE $1", [`%${w.t}`]), 0);
});

// ── matching ─────────────────────────────────────────────────────────────────

test("matching: by e-mail, else by name and phone; conflicts and other kinds of login are refused, never guessed", { skip }, async () => {
  const w = await world("onb-match");
  const ph = Array.from({ length: 10 }, phone);
  const unlinked = await w.profile("Yangchen", { phone: ph[1] });
  const teacherLogin = await w.user("teacher", "teacher");
  await w.user("mentor", "mentor");
  await w.user("admin", "programme_admin");
  await w.user("inactive", "member", "active = false");
  await w.user("deleted", "member", "deleted_at = now()");
  const inactiveProfile = await w.profile("Rigzin", { phone: ph[2], active: false });
  const linkedLogin = await w.user("linked", "member");
  await w.profile("Padma", { phone: ph[3], userId: linkedLogin });
  await w.profile("Sonam", { phone: ph[4] });
  await w.profile("Kunzes");
  const otherLogin = await w.user("other", "member");
  await w.profile("Diskit", { phone: ph[5], userId: otherLogin });

  const creates = authCreates().length;
  const r = await onboard(
    w.cohort,
    csvOf([
      [`New Dolma ${w.t}`, w.email("dolma").toUpperCase(), ph[6]!, "school", w.schoolName, "", "Headmaster"], // 2
      [`Stanzin ${w.t}`, "", ph[7]!, "na", "", "", ""], // 3
      [`  yangchen   ${w.t}`, w.email("yangchen"), ph[1]!, "na", "", "", ""], // 4: her stored profile, by name and phone
      [`Tsewang ${w.t}`, w.email("teacher"), ph[8]!, "na", "", "", ""], // 5
      [`Mentor ${w.t}`, w.email("mentor"), ph[9]!, "na", "", "", ""], // 6
      [`Admin ${w.t}`, w.email("admin"), "", "na", "", "", ""], // 7
      [`Inactive ${w.t}`, w.email("inactive"), "", "na", "", "", ""], // 8
      [`Deleted ${w.t}`, w.email("deleted"), "", "na", "", "", ""], // 9
      [`Rigzin ${w.t}`, "", ph[2]!, "na", "", "", ""], // 10
      [`Sonam ${w.t}`, w.email("linked"), ph[4]!, "na", "", "", ""], // 11
      [`Kunzes ${w.t}`, w.email("kunzes"), "", "na", "", "", ""], // 12
      [`Diskit ${w.t}`, w.email("diskit"), ph[5]!, "na", "", "", ""], // 13
    ]),
  );
  const lines = byLine(r.rows);
  const outcomes = Object.fromEntries([...lines].map(([l, x]) => [l, x.outcome]));
  assert.deepEqual(outcomes, {
    2: "created_login",
    3: "created_profile",
    4: "created_login",
    5: "linked",
    6: "error",
    7: "error",
    8: "error",
    9: "error",
    10: "error",
    11: "error",
    12: "created_login",
    13: "error",
  }, JSON.stringify(r.rows, null, 1));
  const said = (line: number, key: string, values?: Record<string, string>) => assert.equal(lines.get(line)!.message, msg("en", `admin.onboarding.error.${key}`, values), `line ${line}`);
  said(6, "loginOtherKind");
  said(7, "loginOtherKind");
  said(8, "loginInactive");
  said(9, "loginInactive");
  said(10, "profileInactive");
  said(11, "emailBelongsToOther");
  said(13, "profileHasOtherLogin");
  // Held until released: her stored profile (4), and a name that a stored profile has (12), who is another person here.
  assert.deepEqual(r.first.rows.filter((x) => x.outcome === "waiting").map((x) => [x.line, x.message]), [
    [4, msg("en", "admin.onboarding.error.profileKnown")],
    [12, msg("en", "admin.onboarding.error.nameStored")],
  ]);
  assert.equal(await count("SELECT count(*) AS n FROM ascend_participants WHERE full_name = $1", [`Kunzes ${w.t}`]), 2);
  // Each applied line enrolled her, whatever else it did.
  assert.deepEqual(r.counts, { created_login: 3, created_profile: 1, linked: 1, enrolled: 5, unchanged: 0, waiting: 0, error: 7 });
  assert.equal(r.ok, false);

  // A new person with an e-mail: an active member login, marked for a password change, confirmed, linked, enrolled.
  const dolmaEmail = w.email("dolma");
  const { rows: [dolma] } = await pg.query("SELECT id, role, active FROM users WHERE email = $1", [dolmaEmail]);
  assert.deepEqual({ role: dolma.role, active: dolma.active }, { role: "member", active: true }, "the address is stored lower-cased");
  const made = fake.users.get(dolma.id)!;
  assert.equal(made.appMetadata.must_change_password, true);
  const sent = authCreates().slice(creates);
  assert.deepEqual(sent.map((s) => s.body.email).sort(), [dolmaEmail, w.email("yangchen"), w.email("kunzes")].sort(), "an Auth call only for the three new logins");
  assert.ok(sent.every((s) => s.body.email_confirm === true));
  const { rows: [dolmaProfile] } = await pg.query(
    "SELECT p.user_id, p.school_id, p.zone_id IS NOT NULL AS placed, e.status, e.source, e.status_changed_by_user_id FROM ascend_participants p JOIN programme_enrolments e ON e.ascend_participant_id = p.id AND e.cohort_id = $2 WHERE p.full_name = $1",
    [`New Dolma ${w.t}`, w.cohort],
  );
  assert.deepEqual(dolmaProfile, { user_id: dolma.id, school_id: w.school, placed: true, status: "active", source: "import", status_changed_by_user_id: admin.id });

  // No e-mail: a profile and an enrolment, no login.
  const { rows: [stanzin] } = await pg.query("SELECT user_id FROM ascend_participants WHERE full_name = $1", [`Stanzin ${w.t}`]);
  assert.equal(stanzin.user_id, null);
  // Her stored profile (name folded, same phone) got the login; no second profile.
  const { rows: yangchen } = await pg.query("SELECT id, user_id FROM ascend_participants WHERE lower(full_name) LIKE $1", [`%yangchen ${w.t}`]);
  assert.equal(yangchen.length, 1);
  assert.equal(yangchen[0].id, unlinked);
  assert.ok(yangchen[0].user_id);
  // An existing teacher login: linked, role kept.
  const { rows: [teacher] } = await pg.query("SELECT u.role, p.full_name FROM users u JOIN ascend_participants p ON p.user_id = u.id WHERE u.id = $1", [teacherLogin]);
  assert.deepEqual(teacher, { role: "teacher", full_name: `Tsewang ${w.t}` });
  // Refused rows wrote nothing: the inactive profile stays inactive, no profile for the refused logins.
  const { rows: [rigzin] } = await pg.query("SELECT active FROM ascend_participants WHERE id = $1", [inactiveProfile]);
  assert.equal(rigzin.active, false);
  for (const name of ["Mentor", "Admin", "Inactive", "Deleted"]) {
    assert.equal(await count("SELECT count(*) AS n FROM ascend_participants WHERE full_name = $1", [`${name} ${w.t}`]), 0, name);
  }
  assert.equal(await count("SELECT count(*) AS n FROM programme_enrolments WHERE cohort_id = $1", [w.cohort]), 5);

  // Audited: a row per applied line, admin.user.create with its documented keys, one summary.
  const { rows: audit } = await pg.query(
    "SELECT action, entity_id, user_id, metadata FROM audit_log WHERE (action = 'ascend_onboarding.row' AND metadata->>'cohortId' = $1) OR (action = 'ascend_onboarding.bulk_import' AND entity_id = $1) OR (action = 'admin.user.create' AND entity_id = $2)",
    [w.cohort, dolma.id],
  );
  const rowAudit = audit.filter((a) => a.action === "ascend_onboarding.row");
  assert.equal(rowAudit.length, 5);
  assert.ok(audit.every((a) => a.user_id === admin.id));
  const line2 = rowAudit.find((a) => a.metadata.line === 2)!;
  assert.match(line2.metadata.row, /^[0-9a-f]{16}$/);
  assert.deepEqual({ ...line2.metadata, row: "" }, { row: "", line: 2, cohortId: w.cohort, state: "new", profile: "created", login: "created", enrolment: "created" });
  assert.deepEqual(rowAudit.find((a) => a.metadata.line === 4)!.metadata.profile, "matched");
  assert.deepEqual(rowAudit.find((a) => a.metadata.line === 5)!.metadata.login, "linked");
  assert.deepEqual(audit.find((a) => a.action === "admin.user.create")!.metadata, { email: dolmaEmail, role: "member", linkKind: null });
  const list = audit.find((a) => a.action === "ascend_onboarding.bulk_import" && a.metadata.rows > 1)!.metadata;
  assert.match(list.fingerprint, /^[0-9a-f]{64}$/);
  assert.deepEqual({ ...list, fingerprint: "" }, { fingerprint: "", rows: 12, ...r.first.counts });
});

test("matching: two profiles with her name and phone are refused, and neither is linked or enrolled", { skip }, async () => {
  const w = await world("onb-two");
  const ph = phone();
  const both = [await w.profile("Norbu", { phone: ph }), await w.profile("Norbu", { phone: ph })];
  const creates = authCreates().length;
  const r = await onboard(w.cohort, csvOf([[`Norbu ${w.t}`, w.email("norbu"), ph, "na", "", "", ""]]));
  assert.deepEqual(r.rows.map((x) => [x.outcome, x.message]), [["error", msg("en", "admin.onboarding.error.twoProfiles")]]);
  assert.equal(authCreates().length, creates, "refused before any login is made for her");
  const { rows } = await pg.query("SELECT user_id FROM ascend_participants WHERE id = ANY($1)", [both]);
  assert.deepEqual(rows, [{ user_id: null }, { user_id: null }]);
  assert.equal(await count("SELECT count(*) AS n FROM programme_enrolments WHERE ascend_participant_id = ANY($1)", [both]), 0);
  assert.equal(await count("SELECT count(*) AS n FROM users WHERE email = $1", [w.email("norbu")]), 0);
});

test("enrolment: open in another cohort is refused by name; withdrawn in this cohort stays withdrawn", { skip }, async () => {
  const w = await world("onb-enrol");
  const ph = [phone(), phone()];
  const open = await w.profile("Lobzang", { phone: ph[0] });
  await pg.query("INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id) VALUES ($1, $2, $3)", [w.programme, w.otherCohort, open]);
  const withdrawn = await w.profile("Chosdon", { phone: ph[1] });
  await pg.query(
    "INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id, status, ended_on) VALUES ($1, $2, $3, 'withdrawn', CURRENT_DATE)",
    [w.programme, w.cohort, withdrawn],
  );
  const creates = authCreates().length;
  const r = await onboard(
    w.cohort,
    csvOf([
      [`Lobzang ${w.t}`, w.email("lobzang"), ph[0]!, "na", "", "", ""],
      [`Chosdon ${w.t}`, "", ph[1]!, "na", "", "", ""],
    ]),
  );
  const lines = byLine(r.rows);
  assert.deepEqual(lines.get(2), {
    line: 2,
    fullName: `Lobzang ${w.t}`,
    email: w.email("lobzang"),
    outcome: "error",
    enrolled: false,
    message: msg("en", "admin.onboarding.error.otherOpenEnrolment", { cohort: `C2 ${w.t}` }),
  });
  assert.equal(authCreates().length, creates, "refused before any login is made for her");
  assert.deepEqual(lines.get(3), {
    line: 3,
    fullName: `Chosdon ${w.t}`,
    email: null,
    outcome: "unchanged",
    enrolled: false,
    message: msg("en", "admin.onboarding.error.alreadyInCohort", { status: msg("en", "admin.cohort.status.withdrawn") }),
  });
  const { rows } = await pg.query("SELECT ascend_participant_id AS p, status FROM programme_enrolments WHERE cohort_id = $1", [w.cohort]);
  assert.deepEqual(rows, [{ p: withdrawn, status: "withdrawn" }]);
});

test("enrolment: reopened in another cohort while her row is applied, it is refused by name and her new login removed", { skip }, async () => {
  const w = await world("onb-reopen");
  const ph = phone();
  const email = w.email("tsering");
  const her = await w.profile("Tsering", { phone: ph });
  const {
    rows: [{ id: elsewhere }],
  } = await pg.query(
    "INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id, status, ended_on) VALUES ($1, $2, $3, 'withdrawn', CURRENT_DATE) RETURNING id",
    [w.programme, w.otherCohort, her],
  );
  const creates = authCreates().length;
  // Someone reopens it in the enrolments grid and has not committed: the check before her INSERT cannot see it.
  const other = new Client({ connectionString: DATABASE_URL });
  await other.connect();
  try {
    const { rows: [{ pid }] } = await other.query("SELECT pg_backend_pid() AS pid");
    await other.query("BEGIN");
    await other.query("UPDATE programme_enrolments SET status = 'active', ended_on = NULL WHERE id = $1", [elsewhere]);
    const running = captureConsole(() => onboard(w.cohort, csvOf([[`Tsering ${w.t}`, email, ph, "na", "", "", ""]])));
    // Her INSERT waits on the reopening, past her row's own check; then the reopening commits.
    for (const deadline = Date.now() + 15_000; !(await count("SELECT count(*) AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [pid])); ) {
      assert.ok(Date.now() < deadline, "her row never waited on the reopening");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await other.query("COMMIT");
    const { value: r, printed } = await running;
    assert.deepEqual(r.rows.map((x) => [x.outcome, x.message]), [["error", msg("en", "admin.onboarding.error.otherOpenEnrolment", { cohort: `C2 ${w.t}` })]]);
    assert.ok(!printed.includes("[onboarding]"), "a refusal, not a failure");
  } finally {
    await other.query("ROLLBACK").catch(() => undefined);
    await other.end();
  }
  assert.equal(authCreates().length - creates, 1, "her login was made before the INSERT");
  assert.equal([...fake.users.values()].some((u) => u.email === email), false, "and removed again");
  assert.equal(await count("SELECT count(*) AS n FROM users WHERE email = $1", [email]), 0);
  const { rows: [profile] } = await pg.query("SELECT user_id FROM ascend_participants WHERE id = $1", [her]);
  assert.equal(profile.user_id, null);
  const { rows } = await pg.query("SELECT cohort_id, status FROM programme_enrolments WHERE ascend_participant_id = $1", [her]);
  assert.deepEqual(rows, [{ cohort_id: w.otherCohort, status: "active" }]);
});

test("the same file again changes nothing", { skip }, async () => {
  const w = await world("onb-again");
  const csv = csvOf([
    [`Tashi ${w.t}`, w.email("tashi"), phone(), "na", "", "", "ZEO"],
    [`Phuntsog ${w.t}`, "", phone(), "institution", "", `DIET ${w.t}`, ""],
    [`Nawang ${w.t}`, w.email("nawang"), "", "na", "", "", ""],
  ]);
  const first = await onboard(w.cohort, csv);
  assert.deepEqual(first.counts, { created_login: 2, created_profile: 1, linked: 0, enrolled: 3, unchanged: 0, waiting: 0, error: 0 }, JSON.stringify(first.rows));
  const snapshot = async () => ({
    users: await count("SELECT count(*) AS n FROM users WHERE email LIKE $1", [`%${w.t}%`]),
    profiles: await count("SELECT count(*) AS n FROM ascend_participants WHERE full_name LIKE $1", [`%${w.t}`]),
    enrolments: await count("SELECT count(*) AS n FROM programme_enrolments WHERE cohort_id = $1", [w.cohort]),
  });
  const before = await snapshot();
  const creates = authCreates().length;
  const again = await onboard(w.cohort, csv);
  assert.ok(again.ok);
  assert.deepEqual(again.rows.map((x) => x.outcome), ["unchanged", "unchanged", "unchanged"]);
  assert.deepEqual(again.counts, { created_login: 0, created_profile: 0, linked: 0, enrolled: 0, unchanged: 3, waiting: 0, error: 0 });
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(before, { users: 2, profiles: 3, enrolments: 3 });
  assert.equal(authCreates().length, creates);
});

// UAT ONB-D1 / PL-02: a new person whose login was made and who was enrolled
// was reported as "Login created" only, and the summary and the audit counted
// 0 enrolled: each row had one outcome, and "enrolled" was the last choice.
test("the report counts every row that enrolled her, whatever else it did: a new person is created and enrolled, an existing one enrolled", { skip }, async () => {
  const w = await world("onb-count");
  const ph = [phone(), phone(), phone()];
  await w.profile("Phuntsog", { phone: ph[1] });
  const padma = await w.profile("Padma", { phone: ph[2] });
  await pg.query("INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id) VALUES ($1, $2, $3)", [w.programme, w.cohort, padma]);
  const r = await onboard(
    w.cohort,
    csvOf([
      [`Dolkar ${w.t}`, w.email("dolkar"), ph[0]!, "na", "", "", ""], // 2: a new person with an e-mail
      [`Phuntsog ${w.t}`, "", ph[1]!, "na", "", "", ""], // 3: his stored profile, by name and phone
      [`Padma ${w.t}`, "", ph[2]!, "na", "", "", ""], // 4: already in this cohort
      [`No Contact ${w.t}`, "", "", "na", "", "", ""], // 5: neither e-mail nor phone
    ]),
  );
  // Created, linked, unchanged and errors stay one per row; enrolled counts every row that enrolled her.
  assert.deepEqual(r.counts, { created_login: 1, created_profile: 0, linked: 0, enrolled: 2, unchanged: 1, waiting: 0, error: 1 }, JSON.stringify(r.rows));
  const enrolledHere = msg("en", "admin.onboarding.enrolledInCohort");
  assert.deepEqual(r.rows.map((x) => [x.line, x.outcome, x.enrolled, x.message]), [
    [2, "created_login", true, enrolledHere],
    [3, "enrolled", true, enrolledHere],
    [4, "unchanged", false, msg("en", "admin.onboarding.error.alreadyInCohort", { status: msg("en", "admin.cohort.status.active") })],
    [5, "error", false, msg("en", "admin.onboarding.error.emailOrPhone")],
  ]);
  const { rows: [summary] } = await pg.query("SELECT metadata - 'fingerprint' AS metadata FROM audit_log WHERE action = 'ascend_onboarding.bulk_import' AND entity_id = $1 ORDER BY created_at LIMIT 1", [w.cohort]);
  assert.deepEqual(summary.metadata, { rows: 4, ...r.first.counts }, "the audit row's counts are the report's");
  assert.equal(await count("SELECT count(*) AS n FROM programme_enrolments WHERE cohort_id = $1", [w.cohort]), 3);
});

test("concurrency: two uploads of one file at once make one login, one profile and one enrolment per person", { skip }, async () => {
  const w = await world("onb-race");
  const csv = csvOf([
    [`Jigmet ${w.t}`, w.email("jigmet"), phone(), "na", "", "", ""],
    [`Thinles ${w.t}`, "", phone(), "na", "", "", ""],
    [`Skarma ${w.t}`, w.email("skarma"), "", "na", "", "", ""],
  ]);
  const creates = authCreates().length;
  const { onboardParticipants } = await lib();
  const { rows, fingerprint } = await check(w.cohort, csv);
  const input = { cohortId: w.cohort, csv, fingerprint: fingerprint!, confirmed: rows.map((x) => x.key) };
  const d = await deps();
  const [a, b] = await Promise.all([onboardParticipants(d, admin, input), onboardParticipants(d, admin, input)]);
  for (const r of [a, b]) {
    // The one that looks while the other is already writing is told that the list has changed, and writes nothing.
    if (r.error) {
      assert.deepEqual([r.error, r.rows], [msg("en", "admin.onboarding.error.changed"), []]);
      continue;
    }
    assert.deepEqual(r.rows.map((x) => x.line), [2, 3, 4]);
    assert.ok(r.rows.every((x) => x.outcome !== "error"), JSON.stringify(r.rows));
  }
  for (const line of [2, 3, 4]) {
    const made = [a, b].filter((r) => !r.error && r.rows.find((x) => x.line === line)!.outcome !== "unchanged");
    assert.equal(made.length, 1, `line ${line} was applied once and found the second time`);
  }
  assert.equal(authCreates().length - creates, 2, "one login per e-mail");
  for (const label of ["jigmet", "skarma"]) {
    assert.equal(await count("SELECT count(*) AS n FROM users WHERE email = $1", [w.email(label)]), 1);
  }
  for (const name of ["Jigmet", "Thinles", "Skarma"]) {
    assert.equal(await count("SELECT count(*) AS n FROM ascend_participants WHERE full_name = $1", [`${name} ${w.t}`]), 1, name);
  }
  assert.equal(await count("SELECT count(*) AS n FROM programme_enrolments WHERE cohort_id = $1", [w.cohort]), 3);
});

// ── a name written with another space ────────────────────────────────────────

/**
 * The spaces a name pasted from Word, a spreadsheet or a web page carries:
 * JavaScript's \s takes each, Postgres' own \s (bound to the database's
 * locale) does not. The plain space first, as the control: a pure-ASCII name
 * behaves as it always did.
 */
const SPACES = [
  ["ascii", " "],
  ["nbsp", "\u00a0"],
  ["nnbsp", "\u202f"],
  ["figure", "\u2007"],
  ["bom", "\ufeff"],
] as const;

test("the same whitespace on both sides: Postgres folds exactly the characters nameKey (JavaScript's \\s) folds, and a whole name the same way", { skip }, async () => {
  const { nameKey, nameKeySql } = await import("../../apps/web/src/admin/references.ts");
  const { db } = await deps();
  // Every code point a Postgres text can hold (no NUL, no surrogate), between
  // two letters. Two ranges, not a guard in the WHERE: chr() of a surrogate is
  // an error, and Postgres promises no order for the conditions of a WHERE.
  const { rows } = await db.execute<{ i: number }>(
    sql`SELECT i FROM (SELECT generate_series(1, 55295) UNION ALL SELECT generate_series(57344, 1114111)) AS g(i) WHERE ${nameKeySql(sql`'a' || chr(g.i) || 'b'`)} = 'a b' ORDER BY i`,
  );
  const inPostgres = rows.map((r) => Number(r.i).toString(16));
  const inJs: string[] = [];
  const nameKeyDisagrees: string[] = [];
  for (let i = 1; i <= 0x10ffff; i++) {
    if (i >= 0xd800 && i <= 0xdfff) continue;
    const c = String.fromCodePoint(i);
    const space = /\s/.test(c);
    if (space) inJs.push(i.toString(16));
    if ((nameKey(`a${c}b`) === "a b") !== space) nameKeyDisagrees.push(i.toString(16));
  }
  assert.deepEqual(nameKeyDisagrees, [], "nameKey folds JavaScript's whitespace and nothing else");
  assert.ok(inJs.includes("a0") && inJs.includes("202f") && inJs.includes("2007") && inJs.includes("feff"), "the no-break spaces are whitespace to JavaScript");
  assert.deepEqual(inPostgres, inJs, "Postgres folds the same characters as whitespace (hex code points)");

  // Whole names: runs, ends, case. ASCII letters only: on some other capitals
  // lower() and toLowerCase() differ, which is why a match folds both sides
  // with nameKeySql (the capitals test below).
  const names = [
    "Dolma Angmo",
    "  dolma   ANGMO ",
    "\u00a0Dolma\u00a0Angmo\u00a0",
    "\ufeffDolma \u202f\u2007Angmo\t",
    " \t Dolma\n\r\nAngmo \u3000",
    "\u2028Dolma\u205fAngmo\u2029",
    "\u00a0\u00a0",
  ];
  const values = sql.join(names.map((x, n) => sql`(${n}::int, ${x}::text)`), sql`, `);
  const { rows: folded } = await db.execute<{ k: string }>(sql`SELECT ${nameKeySql(sql`v.x`)} AS k FROM (VALUES ${values}) AS v(n, x) ORDER BY v.n`);
  assert.deepEqual(folded.map((r) => r.k), names.map(nameKey));
  assert.deepEqual(names.map(nameKey), ["dolma angmo", "dolma angmo", "dolma angmo", "dolma angmo", "dolma angmo", "dolma angmo", ""]);
});

test("a name pasted with a no-break space is her name: the file again changes nothing, her e-mail links that profile, a second cohort is refused", { skip }, async (t) => {
  for (const [label, sp] of SPACES) {
    await t.test(label, async () => {
      const w = await world(`onb-sp-${label}`);
      const ph = phone();
      const said = async (cohortId: string, csv: string) => (await onboard(cohortId, csv)).rows.map((x) => (x.outcome === "error" ? x.message : x.outcome));
      const pasted = csvOf([[`Dolma${sp}Angmo ${w.t}`, "", ph, "na", "", "", ""]]);
      assert.deepEqual(await said(w.cohort, pasted), ["created_profile"], label);
      assert.deepEqual(await said(w.cohort, pasted), ["unchanged"], `${label}: the same file again`);
      const withEmail = csvOf([[`Dolma Angmo ${w.t}`, w.email("dolma"), ph, "na", "", "", ""]]);
      assert.deepEqual(await said(w.cohort, withEmail), ["created_login"], `${label}: a plain space and her e-mail`);
      assert.deepEqual(
        await said(w.otherCohort, pasted),
        [msg("en", "admin.onboarding.error.otherOpenEnrolment", { cohort: `C1 ${w.t}` })],
        `${label}: another cohort of the programme`,
      );
      const { rows } = await pg.query(
        "SELECT p.full_name, u.email, (SELECT count(*)::int FROM programme_enrolments e WHERE e.ascend_participant_id = p.id) AS enrolments FROM ascend_participants p LEFT JOIN users u ON u.id = p.user_id WHERE p.phone = $1",
        [`+91${ph}`],
      );
      assert.deepEqual(rows, [{ full_name: `Dolma Angmo ${w.t}`, email: w.email("dolma"), enrolments: 1 }], `${label}: one profile, stored with a plain space, holding her login and one enrolment`);
    });
  }
});

test("a profile stored before names were cleaned, a no-break space inside it and at its ends, is matched by name and phone and seen by the near-match; a place is named the same way", { skip }, async (t) => {
  for (const [label, sp] of SPACES) {
    await t.test(label, async () => {
      const w = await world(`onb-old-${label}`);
      const ph = phone();
      const one = async (q: string, p: unknown[]) => (await pg.query(q, p)).rows[0].id as string;
      // As an upload stored them before: the spaces as pasted, the ends too.
      const stored = `${sp}Dolma${sp}Angmo ${w.t}${sp}`;
      const her = await one("INSERT INTO ascend_participants (full_name, phone, institution_kind) VALUES ($1, $2, 'na') RETURNING id", [stored, `+91${ph}`]);
      await one("INSERT INTO ascend_participants (full_name, institution_kind) VALUES ($1, 'na') RETURNING id", [`Stanzin${sp}${sp}Dolkar ${w.t}`]);
      const school = await one(
        "INSERT INTO schools (zone_id, name, code) SELECT zone_id, $2, $3 FROM schools WHERE id = $1 RETURNING id",
        [w.school, `Old${sp}School ${w.t}${sp}`, `o${w.t.slice(-11)}`],
      );
      const r = await onboard(
        w.cohort,
        csvOf([
          [`Dolma Angmo ${w.t}`, w.email("dolma"), ph, "na", "", "", ""], // 2: her stored profile, by name and phone
          [`Stanzin Dolkar ${w.t}`, w.email("stanzin"), "", "na", "", "", ""], // 3: a name alone, an unlinked profile has it: held
          [`Padma ${w.t}`, "", phone(), "school", `old school ${w.t}`, "", ""], // 4: the school by its name
        ]),
      );
      const lines = byLine(r.rows);
      assert.deepEqual(
        [2, 3, 4].map((l) => (lines.get(l)!.outcome === "error" ? lines.get(l)!.message : lines.get(l)!.outcome)),
        ["created_login", "created_login", "created_profile"],
        `${label}: ${JSON.stringify(r.rows)}`,
      );
      assert.equal(byLine(r.first.rows).get(3)!.message, msg("en", "admin.onboarding.error.nameStored"), `${label}: held, because a stored profile has the name`);
      const { rows: profiles } = await pg.query("SELECT id, full_name, user_id IS NOT NULL AS linked FROM ascend_participants WHERE phone = $1", [`+91${ph}`]);
      assert.deepEqual(profiles, [{ id: her, full_name: stored, linked: true }], `${label}: her login is on her stored profile, which is not rewritten`);
      assert.equal(await count("SELECT count(*) AS n FROM ascend_participants WHERE school_id = $1", [school]), 1, `${label}: the school was found by its name`);
      assert.deepEqual(
        (await onboard(w.otherCohort, csvOf([[`Dolma Angmo ${w.t}`, "", ph, "na", "", "", ""]]))).rows.map((x) => x.message),
        [msg("en", "admin.onboarding.error.otherOpenEnrolment", { cohort: `C1 ${w.t}` })],
        `${label}: another cohort of the programme`,
      );
      assert.equal(await count("SELECT count(*) AS n FROM programme_enrolments WHERE ascend_participant_id = $1", [her]), 1);
    });
  }
});

// ── a name with a capital the two languages lower-case differently ───────────

/**
 * Capitals that JavaScript's toLowerCase and Postgres' lower() fold apart: İ
 * (U+0130) is "i" and a combining dot to one and "i" to the other (on
 * en_US.UTF-8), a word-final Σ is ς to one and σ to the other, and in a
 * C-locale database lower() leaves every capital outside ASCII as it is. Each
 * name below is written the same way everywhere it appears, so what is tested
 * holds in any locale: the same text always matches itself. A plain capital
 * first, as the control.
 */
const CAPITALS = [
  ["ascii", "Ilkay"],
  ["dotted-I", "İlkay"],
  ["final-sigma", "ΝΙΚΟΛΑΣ"],
] as const;

test("a name with a capital JavaScript and Postgres lower-case differently is her name: the file again changes nothing, her e-mail links that profile, a second cohort is refused, the near-match sees it", { skip }, async (t) => {
  for (const [label, first] of CAPITALS) {
    await t.test(label, async () => {
      // Lower case: the tag is in her e-mail, which onboarding lower-cases.
      const w = await world(`onb-cap-${label.toLowerCase()}`);
      const ph = phone();
      const name = `${first} Dolma ${w.t}`;
      const said = async (cohortId: string, csv: string) => (await onboard(cohortId, csv)).rows.map((x) => (x.outcome === "error" ? x.message : x.outcome));
      const file = csvOf([[name, "", ph, "na", "", "", ""]]);
      assert.deepEqual(await said(w.cohort, file), ["created_profile"], label);
      assert.deepEqual(await said(w.cohort, file), ["unchanged"], `${label}: the same file again`);
      assert.deepEqual(await said(w.cohort, csvOf([[name, w.email("dolma"), ph, "na", "", "", ""]])), ["created_login"], `${label}: with her e-mail`);
      assert.deepEqual(
        await said(w.otherCohort, file),
        [msg("en", "admin.onboarding.error.otherOpenEnrolment", { cohort: `C1 ${w.t}` })],
        `${label}: another cohort of the programme`,
      );
      const { rows } = await pg.query(
        "SELECT p.full_name, u.email, (SELECT count(*)::int FROM programme_enrolments e WHERE e.ascend_participant_id = p.id) AS enrolments FROM ascend_participants p LEFT JOIN users u ON u.id = p.user_id WHERE p.phone = $1",
        [`+91${ph}`],
      );
      assert.deepEqual(rows, [{ full_name: name, email: w.email("dolma"), enrolments: 1 }], `${label}: one profile, holding her login and one enrolment`);
      // A name alone, which an unlinked profile has.
      await w.profile(`${first} Angmo`);
      const alone = await check(w.cohort, csvOf([[`${first} Angmo ${w.t}`, w.email("angmo"), "", "na", "", "", ""]]));
      assert.deepEqual(alone.rows.map((x) => [x.state, x.why]), [["held", [msg("en", "admin.onboarding.error.nameStored")]]], `${label}: a name alone`);
    });
  }
});

test("an upload waits for another of the same name under the lock its match takes: her name as Postgres folds it", { skip }, async (t) => {
  const { nameKeySql } = await import("../../apps/web/src/admin/references.ts");
  const { db } = await deps();
  for (const [label, first] of CAPITALS) {
    await t.test(label, async () => {
      const w = await world(`onb-lock-${label.toLowerCase()}`);
      const ph = phone();
      const name = `${first} Padma ${w.t}`;
      const { rows: folded } = await db.execute<{ key: string }>(sql`SELECT ${nameKeySql(sql`${name}`)} AS key`);
      // Another upload of her: it holds the lock onboarding takes for her name
      // (lib/programmes/onboarding.ts, applyRow) and has just made her profile.
      const other = new Client({ connectionString: DATABASE_URL });
      await other.connect();
      let upload: Promise<string[]> | null = null;
      try {
        await other.query("BEGIN");
        await other.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`onboard:name:${folded[0]!.key}`]);
        await other.query("INSERT INTO ascend_participants (full_name, phone, institution_kind) VALUES ($1, $2, 'na')", [name, `+91${ph}`]);
        let settled = false;
        upload = onboard(w.cohort, csvOf([[name, "", ph, "na", "", "", ""]])).then((r) => {
          settled = true;
          return r.rows.map((x) => (x.outcome === "error" ? String(x.message) : x.outcome));
        });
        await new Promise((r) => setTimeout(r, 1000));
        assert.equal(settled, false, `${label}: the upload waits for the other one`);
        await other.query("COMMIT");
        assert.deepEqual(await upload, [msg("en", "admin.onboarding.error.changed")], `${label}: and then sees that the list has changed`);
      } finally {
        await other.query("ROLLBACK").catch(() => undefined);
        await upload?.catch(() => undefined);
        await other.end();
      }
      assert.equal(await count("SELECT count(*) AS n FROM ascend_participants WHERE phone = $1", [`+91${ph}`]), 1, `${label}: one profile`);
    });
  }
});

// ── failure and secrets ──────────────────────────────────────────────────────

test("a row is all or nothing: a failure after its login was made removes the login, and the report says so", { skip }, async () => {
  const w = await world("onb-fail");
  const email = w.email("dechen");
  const creates = authCreates().length;
  const deletes = () => fake.seen.filter((s) => s.method === "DELETE" && s.path.startsWith("/admin/users/")).length;
  const deletedBefore = deletes();
  const { value: r, printed } = await captureConsole(() =>
    withRowFault(pg, "programme_enrolments", "INSERT", `NEW.cohort_id = '${w.cohort}'::uuid`, () =>
      onboard(w.cohort, csvOf([[`Dechen ${w.t}`, email, phone(), "na", "", "", ""]])),
    ),
  );
  assert.deepEqual(r.rows, [
    {
      line: 2,
      fullName: `Dechen ${w.t}`,
      email,
      outcome: "error",
      enrolled: false,
      message: msg("en", "admin.onboarding.error.rowFailed", { outcome: msg("en", "admin.users.actions.nothingCreated") }),
    },
  ]);
  const made = authCreates().slice(creates);
  assert.equal(made.length, 1, "the login was made before the enrolment failed");
  assert.equal(deletes() - deletedBefore, 1, "and deleted again");
  assert.equal([...fake.users.values()].some((u) => u.email === email), false);
  assert.equal(await count("SELECT count(*) AS n FROM users WHERE email = $1", [email]), 0);
  assert.equal(await count("SELECT count(*) AS n FROM ascend_participants WHERE full_name = $1", [`Dechen ${w.t}`]), 0);
  assert.ok(!printed.includes(String(made[0]!.body.password)), "the failure's log line carries no password");

  // GoTrue refusing the login: nothing saved, its message passed on.
  fake.setFault((s) => (s.method === "POST" && s.path === "/admin/users" && s.body.email === w.email("refused") ? { status: 500, code: "unexpected_failure", message: "Database error creating new user" } : null));
  try {
    const refused = await onboard(w.cohort, csvOf([[`Refused ${w.t}`, w.email("refused"), phone(), "na", "", "", ""]]));
    assert.equal(refused.rows[0]!.message, `${msg("en", "admin.onboarding.error.authFailed")} Database error creating new user`);
  } finally {
    fake.setFault(null);
  }
  // An address GoTrue already has, with no row in the user list: for IT.
  fake.addUser({ email: w.email("orphan"), password: `pw-${randomUUID()}` });
  const orphan = await onboard(w.cohort, csvOf([[`Orphan ${w.t}`, w.email("orphan"), phone(), "na", "", "", ""]]));
  assert.ok(String(orphan.rows[0]!.message).startsWith(msg("en", "admin.onboarding.error.authOrphan")), String(orphan.rows[0]!.message));
  // The rollback cannot remove her account's row in the user list (GoTrue's trigger wrote it, inactive, outside
  // the row's transaction; the fake has no such trigger, so the delete itself is refused): the next check finishes it.
  const stuck = w.email("stuck");
  const { onboardParticipants } = await lib();
  const real = await deps();
  const stuckFile = csvOf([[`Stuck ${w.t}`, stuck, phone(), "na", "", "", ""]]);
  const { fingerprint } = await check(w.cohort, stuckFile);
  const refusing = new Proxy(real.db, {
    get(target, prop, receiver) {
      if (prop !== "execute") return Reflect.get(target, prop, receiver);
      return (q: { queryChunks: ({ value?: unknown } | null)[] }) =>
        /DELETE FROM public\.users/.test(q.queryChunks.map((c) => String(c?.value)).join("")) ? Promise.reject(new Error("fault injected by a test")) : (target.execute as (q: unknown) => unknown)(q);
    },
  });
  resetRequest({ "x-real-ip": IP });
  request.locale = "en";
  const { value: left } = await captureConsole(() =>
    withRowFault(pg, "programme_enrolments", "INSERT", `NEW.cohort_id = '${w.cohort}'::uuid`, () =>
      onboardParticipants({ db: refusing, admin: real.admin }, admin, { cohortId: w.cohort, csv: stuckFile, fingerprint: fingerprint! }),
    ),
  );
  assert.equal(left.rows[0]!.message, msg("en", "admin.onboarding.error.rowFailed", { outcome: msg("en", "admin.onboarding.error.leftForNextTime") }));
  assert.equal(await count("SELECT count(*) AS n FROM ascend_participants WHERE full_name LIKE $1", [`%${w.t}`]), 0);
  assert.equal(await count("SELECT count(*) AS n FROM programme_enrolments WHERE cohort_id = $1", [w.cohort]), 0);
});

test("the generated password is in no report, audit row, log line or table, and nobody can sign in with it", { skip }, async () => {
  const w = await world("onb-secret");
  const creates = authCreates().length;
  const { value: r, printed } = await captureConsole(() =>
    onboard(
      w.cohort,
      csvOf([
        [`Spalzes ${w.t}`, w.email("spalzes"), phone(), "na", "", "", ""],
        [`Rinchen ${w.t}`, w.email("rinchen"), "", "na", "", "", ""],
      ]),
    ),
  );
  assert.deepEqual(r.counts.created_login, 2, JSON.stringify(r.rows));
  const secrets = authCreates().slice(creates).map((s) => String(s.body.password));
  assert.equal(secrets.length, 2);
  for (const s of secrets) assert.match(s, /^[A-Za-z0-9_-]{43}$/, "32 random bytes, base64url");
  assert.notEqual(secrets[0], secrets[1]);

  const ids = (await pg.query("SELECT id FROM users WHERE email = ANY($1)", [[w.email("spalzes"), w.email("rinchen")]])).rows.map((x) => x.id);
  const { rows: audit } = await pg.query(
    "SELECT row_to_json(a)::text AS j FROM audit_log a WHERE (action LIKE 'ascend_onboarding.%' AND (metadata->>'cohortId' = $1 OR entity_id = $1)) OR (action = 'admin.user.create' AND entity_id = ANY($2))",
    [w.cohort, ids],
  );
  assert.equal(audit.length, 1 + 2 + 1 + 2, "the check, two rows, the summary and two admin.user.create");
  const { rows: tables } = await pg.query(
    "SELECT row_to_json(u)::text AS j FROM users u WHERE id = ANY($1) UNION ALL SELECT row_to_json(p)::text FROM ascend_participants p WHERE user_id = ANY($1)",
    [ids],
  );
  const outputs = { report: JSON.stringify(r), audit: JSON.stringify(audit), console: printed, tables: JSON.stringify(tables) };
  for (const secret of secrets) {
    for (const [where, text] of Object.entries(outputs)) assert.ok(!text.includes(secret), `the generated password is in the ${where}`);
  }
  assert.ok(!/password/i.test(JSON.stringify(r)), "the report has no password field");

  // The login exists and is refused at sign-in: nobody knows its password.
  const signIn = await fake.deviceSignIn(w.email("spalzes"), "a-guess-1234");
  assert.equal(signIn.status, 400);
  assert.equal(signIn.body.code, "invalid_credentials");

  // At handover an administrator sets a first password; the holder signs in and must change it.
  await signInThroughApp(admin.email, admin.password);
  const { setPasswordAction } = await import("../../apps/web/src/app/(authenticated)/admin/users/actions.ts");
  const set = await setPasswordAction(undefined, form({ userId: ids.find((id) => fake.users.get(id)?.email === w.email("spalzes"))!, password: "handed-over-1" }));
  assert.ok(set.ok, JSON.stringify(set));
  resetRequest({ "x-real-ip": IP });
  const { loginAction } = await import("../../apps/web/src/app/login/actions.ts");
  assert.deepEqual(await outcome(() => loginAction(undefined, form({ email: w.email("spalzes"), password: "handed-over-1", from: "/dashboard" }))), {
    kind: "redirect",
    location: "/settings?password=required",
  });
});

// ── who may ──────────────────────────────────────────────────────────────────

test("only administrators: a member is sent to /forbidden by the action, refused 403 by the proxy, and refused by the library", { skip }, async () => {
  const w = await world("onb-who");
  const member = { id: randomUUID(), email: w.email("member"), password: `pw-${randomUUID()}` };
  await pg.query("INSERT INTO users (id, email, name, role, active) VALUES ($1, $2, 'Member', 'member', true)", [member.id, member.email]);
  fake.addUser({ id: member.id, email: member.email, password: member.password });
  const csv = csvOf([[`Yeshi ${w.t}`, w.email("yeshi"), phone(), "na", "", "", ""]]);

  await signInThroughApp(member.email, member.password);
  const { applyListAction, checkListAction } = await onboardingActions();
  assert.deepEqual(await outcome(() => checkListAction({ cohortId: w.cohort, csv })), { kind: "redirect", location: "/forbidden" });
  assert.deepEqual(await outcome(() => applyListAction({ cohortId: w.cohort, csv, fingerprint: "" })), { kind: "redirect", location: "/forbidden" });

  const { NextRequest } = webRequire("next/server") as typeof import("next/server");
  const { default: proxy } = await import("../../apps/web/src/proxy.ts");
  const cookie = Object.entries(request.cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  const res = await proxy(new NextRequest("http://0.0.0.0:3000/admin/programmes/onboarding", { headers: { cookie } }));
  assert.equal(res.status, 403);

  const actor = { id: member.id, role: "member" };
  assert.equal((await check(w.cohort, csv, { actor })).error, msg("en", "admin.onboarding.error.forbidden"));
  assert.equal((await onboard(w.cohort, csv, { actor })).error, msg("en", "admin.onboarding.error.superAdminOnly"));
  assert.equal(await count("SELECT count(*) AS n FROM ascend_participants WHERE full_name LIKE $1", [`%${w.t}`]), 0);
});

// ── the pages ────────────────────────────────────────────────────────────────

test("the pages: the overview links to onboarding; the page offers tracking cohorts and the sample; her page says she has never signed in", { skip }, async () => {
  const w = await world("onb-pages");
  await signInThroughApp(admin.email, admin.password);
  const { applyListAction, checkListAction } = await onboardingActions();
  const list = { cohortId: w.cohort, csv: csvOf([[`Lhamo ${w.t}`, w.email("lhamo"), phone(), "na", "", "", ""]]) };
  const r = await applyListAction({ ...list, fingerprint: (await checkListAction(list)).fingerprint! });
  assert.equal(r.counts.created_login, 1, JSON.stringify(r));

  const { default: Overview } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/page.tsx");
  const overview = renderPage(await Overview());
  assert.match(overview, /href="\/admin\/programmes\/onboarding"/);

  const { default: Onboarding } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/onboarding/page.tsx");
  const { ONBOARDING_SAMPLE } = await lib();
  const page = renderPage(await Onboarding());
  assert.ok(page.includes(`value="${w.cohort}"`), "her cohort is offered");
  assert.ok(!page.includes(`value="${RTT_ALL}"`), "the RTT cohort is not");
  assert.ok(page.includes(msg("en", "admin.onboarding.activation").replaceAll("'", "&#x27;")), "the handover is explained");
  assert.match(page, /data-testid="onboarding-sample"/);
  assert.ok(page.includes(ONBOARDING_SAMPLE.split("\n")[0]!), "the sample's header is shown");
  assert.doesNotMatch(page, /type="password"/);

  const { rows: [lhamo] } = await pg.query("SELECT id FROM ascend_participants WHERE full_name = $1", [`Lhamo ${w.t}`]);
  const { default: Participant } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/participants/[id]/page.tsx");
  const her = renderPage(await Participant({ params: Promise.resolve({ id: lhamo.id }), searchParams: Promise.resolve({}) }));
  assert.match(her, /data-testid="login-never-signed-in"/);
  assert.ok(her.includes(msg("en", "admin.ascendParticipant.login.neverSignedIn")));
  assert.match(her, /data-section="sign-in-code"/, "a one-time code opens the login");
  // Once she has signed in, the chip goes.
  await pg.query("UPDATE users SET last_seen_at = now() WHERE email = $1", [w.email("lhamo")]);
  const later = renderPage(await Participant({ params: Promise.resolve({ id: lhamo.id }), searchParams: Promise.resolve({}) }));
  assert.doesNotMatch(later, /data-testid="login-never-signed-in"/);
});
