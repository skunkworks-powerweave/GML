// The list check (spec 175, P4 A), EXECUTED: the real library against Postgres and ./_fake_gotrue.ts, with the invented
// roster of 35 + 35 (./_c1-roster.ts). ascend-onboarding.test.ts covers the file, the matching and one row's fate.
//
//   - the check writes nothing about anybody and gives each row one state with its reasons; every number is counted, none
//     is written down;
//   - nobody without a verified identity gets in, and a row without an address gets no login;
//   - only what was checked is applied: another cell, cohort, role, link or login in between stops it;
//   - only a super admin applies a list; the refusal of anybody else is recorded;
//   - a held row needs proof of identity: a reason alone opens nothing, and a refused row never opens;
//   - again, in another order, or both districts one after the other: nobody twice;
//   - an interrupted try at the sign-in service ends with one login, one profile and one enrolment, or with nothing, and
//     nobody else's unfinished or used login is ever taken.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { Client } from "pg";
import { request, resetRequest, closeAppDb, webRequire } from "./_auth-harness.ts";
import { needsDatabase, DATABASE_URL, tag } from "./_harness.js";
import { authUsersTable, ensureAuthSessionsTable, fakeGoTrue, type FakeGoTrue } from "./_fake_gotrue.ts";
import { roster, rosterCsv, type RosterRow } from "./_c1-roster.ts";
import type { ListInput, OnboardingCheck, OnboardingResult, Release } from "../../apps/web/src/lib/programmes/onboarding.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
const lib = () => import("../../apps/web/src/lib/programmes/onboarding.ts");
const said = (key: string, values: Record<string, string> = {}) => {
  const text = (loadMessages("en") as { admin: { onboarding: { error: Record<string, string> } } }).admin.onboarding.error[key];
  assert.ok(text, `${key} is not a message`);
  return Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), text);
};

let pg: Client;
let fake: FakeGoTrue;
let restoreEnv: () => void;
let dropAuthUsers: () => Promise<void>;
let superAdmin: { id: string; role: string };
let programmeAdmin: { id: string; role: string };
const tags: string[] = [];

before(async () => {
  if (skip) return;
  pg = new Client({ connectionString: DATABASE_URL });
  await pg.connect();
  await ensureAuthSessionsTable(pg);
  dropAuthUsers = await authUsersTable();
  await pg.query("ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS raw_app_meta_data jsonb");
  fake = await fakeGoTrue({ sessionTable: pg });
  restoreEnv = fake.install();
  const t = tag("list-admin");
  tags.push(t);
  const make = async (role: string) => {
    const id = randomUUID();
    await pg.query("INSERT INTO users (id, email, name, role, active) VALUES ($1, $2, $3, $4::role, true)", [id, `${role}.${t}@example.test`, `${role} ${t}`, role]);
    return { id, role };
  };
  superAdmin = await make("super_admin");
  programmeAdmin = await make("programme_admin");
});

after(async () => {
  if (skip) return;
  await pg.query("SET session_replication_role = replica");
  for (const t of tags) {
    const like = `%${t}%`;
    await pg.query("DELETE FROM programme_enrolments WHERE cohort_id IN (SELECT id FROM cohorts WHERE label LIKE $1)", [like]);
    await pg.query("DELETE FROM ascend_participants WHERE full_name LIKE $1", [like]);
    await pg.query("DELETE FROM auth.users WHERE email ILIKE $1", [like]);
    await pg.query("DELETE FROM users WHERE email ILIKE $1", [like]);
    await pg.query("DELETE FROM cohorts WHERE label LIKE $1", [like]);
    await pg.query("DELETE FROM programmes WHERE name LIKE $1", [like]);
  }
  restoreEnv();
  await fake.close();
  await dropAuthUsers();
  await pg.end();
  await closeAppDb();
});

/** A tracking programme with two cohorts, and what a test stores beside the list. The tag has letters and digits only: it is in names and addresses. */
async function world(label: string) {
  const t = tag(label).replace(/[^A-Za-z0-9]/g, "").slice(-20);
  tags.push(t);
  const one = async (q: string, p: unknown[]) => (await pg.query(q, p)).rows[0].id as string;
  const programme = await one("INSERT INTO programmes (code, name, workflow) VALUES ($1, $2, 'tracking') RETURNING id", [`L${t}`, `List ${t}`]);
  const leh = await one("INSERT INTO cohorts (programme_id, code, label) VALUES ($1, 'LEH', $2) RETURNING id", [programme, `Leh ${t}`]);
  const kargil = await one("INSERT INTO cohorts (programme_id, code, label) VALUES ($1, 'KARGIL', $2) RETURNING id", [programme, `Kargil ${t}`]);
  const login = (email: string, name: string, role = "member", active = true) =>
    one("INSERT INTO users (id, email, name, role, active) VALUES ($1, $2, $3, $4::role, $5) RETURNING id", [randomUUID(), email, name, role, active]);
  const profile = (name: string, phone: string | null, userId: string | null = null) =>
    one("INSERT INTO ascend_participants (full_name, phone, institution_kind, user_id) VALUES ($1, $2, 'na', $3) RETURNING id", [name, phone && `+91${phone}`, userId]);
  const enrol = (cohort: string, participant: string, status = "active") =>
    one("INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id, status, ended_on) VALUES ($1, $2, $3, $4::text, CASE WHEN $4::text = 'withdrawn' THEN CURRENT_DATE END) RETURNING id", [programme, cohort, participant, status]);
  /** Everything a list can write, in numbers. */
  const stored = async () => {
    const n = async (q: string, p: unknown) => Number((await pg.query(q, [p])).rows[0].n);
    return {
      logins: await n("SELECT count(*) AS n FROM users WHERE email ILIKE $1", `%${t}%`),
      profiles: await n("SELECT count(*) AS n FROM ascend_participants WHERE full_name LIKE $1", `%${t}%`),
      enrolments: await n("SELECT count(*) AS n FROM programme_enrolments WHERE programme_id = $1", programme),
      accounts: [...fake.users.values()].filter((u) => u.email?.includes(t.toLowerCase())).length,
    };
  };
  return { t, programme, leh, kargil, login, profile, enrol, stored };
}

async function ready() {
  const { supabaseAdmin } = await import("../../apps/web/src/lib/supabase/server.ts");
  const { db } = webRequire("@gml/db") as { db: import("../../apps/web/src/lib/visibility.ts").Db };
  resetRequest({ "x-real-ip": "203.0.113.9" });
  request.locale = "en";
  return { db, admin: supabaseAdmin() };
}
const check = async (input: ListInput, actor = superAdmin): Promise<OnboardingCheck> => (await lib()).checkOnboardingFile(await ready(), actor as never, input);
const apply = async (input: ListInput & { fingerprint: string; confirmed?: string[]; release?: Release }, actor = superAdmin): Promise<OnboardingResult> =>
  (await lib()).onboardParticipants(await ready(), actor as never, input);

const of = (rows: RosterRow[], district: "leh" | "kargil") => rosterCsv(rows.filter((r) => r.district === district));
/** The rows that share a name or a number with another row, counted here and not taken from the library. */
const colliding = (rows: RosterRow[]) => rows.filter((r) => rows.some((o) => o !== r && (o.phone === r.phone || o.fullName === r.fullName)));
const line = (r: { fullName: string; email?: string; phone?: string; verified?: boolean }) =>
  [r.fullName, r.email ?? "", r.phone ?? "", r.verified === false ? "" : "yes", "na", "Headmaster"].join(",");
const file = (...rows: Parameters<typeof line>[0][]) => ["fullName,email,phone,identityVerified,institutionKind,designation", ...rows.map(line)].join("\n");
const phone = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
const states = (c: OnboardingCheck) => c.rows.map((r) => r.state);
const PROOF = { proof: "document", seen: true, reason: "Seen in person by GML" };

// ── the two invented lists ───────────────────────────────────────────────────

test("no addresses and nobody verified: nobody is ready, everybody is explained, nothing is written", { skip }, async () => {
  const w = await world("bare");
  const rows = roster(w.t, { emails: false });
  for (const d of ["leh", "kargil"] as const) {
    const input = { cohortId: w[d], csv: of(rows, d), compare: of(rows, d === "leh" ? "kargil" : "leh") };
    const c = await check(input);
    assert.equal(c.error, null);
    assert.deepEqual(new Set(states(c)), new Set(["refused"]));
    assert.equal(c.rows.length, rows.filter((r) => r.district === d).length);
    assert.ok(c.rows.every((r) => r.why.includes(said("notVerified"))));
    const r = await apply({ ...input, fingerprint: c.fingerprint!, confirmed: c.rows.map((x) => x.key) });
    assert.ok(r.rows.every((x) => x.outcome === "error"));
  }
  assert.deepEqual(await w.stored(), { logins: 0, profiles: 0, enrolments: 0, accounts: 0 });
});

test("verified but without addresses: no row is ready for a login; each is for paper or held, and paper needs a tick", { skip }, async () => {
  const w = await world("paper");
  const rows = roster(w.t, { emails: false, verified: true });
  const held = colliding(rows).filter((r) => r.district === "leh").length;
  const input = { cohortId: w.leh, csv: of(rows, "leh"), compare: of(rows, "kargil") };
  const c = await check(input);
  const total = rows.filter((r) => r.district === "leh").length;
  assert.deepEqual([c.counts.new, c.counts.paper, c.counts.held], [0, total - held, held]);
  const without = await apply({ ...input, fingerprint: c.fingerprint! });
  assert.deepEqual([without.counts.waiting, without.counts.enrolled], [total, 0], "nothing without a tick");
  const chosen = c.rows.find((r) => r.state === "paper")!;
  const one = await apply({ ...input, fingerprint: c.fingerprint!, confirmed: [chosen.key, ...c.rows.filter((r) => r.state === "held").map((r) => r.key)] });
  assert.deepEqual([one.counts.created_profile, one.counts.created_login, one.counts.enrolled], [1, 0, 1], "one tick, one person; a tick does not open a held row");
  assert.deepEqual(await w.stored(), { logins: 0, profiles: 1, enrolments: 1, accounts: 0 });
});

test("verified with addresses: all rows without a collision are ready in either order of the districts, the check writes nothing, and again or reordered changes nothing", { skip }, async () => {
  const w = await world("full");
  const rows = roster(w.t);
  const clash = new Set(colliding(rows).map((r) => `${r.district}${r.no}`));
  assert.ok(clash.size > 0 && clash.size < rows.length, "the roster has the pattern");
  const input = (d: "leh" | "kargil", list = rows) => ({ cohortId: w[d], csv: of(list, d), compare: of(list, d === "leh" ? "kargil" : "leh") });
  const first = { leh: await check(input("leh"), programmeAdmin), kargil: await check(input("kargil"), programmeAdmin) };
  assert.deepEqual(await w.stored(), { logins: 0, profiles: 0, enrolments: 0, accounts: 0 }, "a check writes nothing about anybody");
  for (const d of ["leh", "kargil"] as const) {
    const mine = rows.filter((r) => r.district === d);
    assert.deepEqual(states(first[d]), mine.map((r) => (clash.has(`${d}${r.no}`) ? "held" : "new")), d);
    // Another order is the same list, for another administrator too.
    const turned = [...rows].reverse();
    const again = await check(input(d, turned));
    assert.equal(again.fingerprint, first[d].fingerprint, `${d}: the same rows in another order`);
  }
  assert.notEqual(first.leh.fingerprint, first.kargil.fingerprint);

  for (const d of ["kargil", "leh"] as const) {
    const c = await check(input(d));
    const r = await apply({ ...input(d), fingerprint: c.fingerprint! });
    assert.deepEqual([r.error, r.counts.created_login, r.counts.waiting, r.counts.error], [null, c.counts.new, c.counts.held, 0], JSON.stringify(r.rows.filter((x) => x.outcome === "error")));
  }
  const readyRows = rows.length - clash.size;
  const after = { logins: readyRows, profiles: readyRows, enrolments: readyRows, accounts: readyRows };
  assert.deepEqual(await w.stored(), after);
  const { rows: names } = await pg.query("SELECT count(DISTINCT access_id)::int AS n FROM ascend_participants WHERE full_name LIKE $1", [`%${w.t}%`]);
  assert.equal(names[0].n, readyRows, "everybody with a login has a username of their own");

  // The old fingerprint is worth nothing now; a new check of the reordered list finds everybody in already.
  const stale = await apply({ ...input("leh"), fingerprint: first.leh.fingerprint! });
  assert.deepEqual([stale.error, stale.rows], [said("changed"), []]);
  for (const d of ["leh", "kargil"] as const) {
    const list = input(d, [...rows].reverse());
    const c = await check(list);
    assert.equal(c.counts.unchanged + c.counts.held, c.rows.length);
    const r = await apply({ ...list, fingerprint: c.fingerprint! });
    assert.deepEqual([r.counts.unchanged, r.counts.waiting], [c.counts.unchanged, c.counts.held]);
  }
  assert.deepEqual(await w.stored(), after, "nobody twice");
});

// ── one person at a time ─────────────────────────────────────────────────────

test("each kind of row gets its own state and reason", { skip }, async () => {
  const w = await world("kinds");
  const p = Array.from({ length: 12 }, phone);
  const mail = (x: string) => `${x}.${w.t.toLowerCase()}@roster.test`;
  await w.login(mail("teacher"), `Teacher ${w.t}`, "teacher");
  await w.login(mail("member"), `Member ${w.t}`);
  await w.login(mail("mentor"), `Mentor ${w.t}`, "mentor");
  await w.login(mail("off"), `Off ${w.t}`, "member", false);
  await w.login(mail("other"), `Namesake ${w.t}`, "teacher");
  await w.profile(`Stored ${w.t}`, p[5]!);
  await w.enrol(w.leh, await w.profile(`Left ${w.t}`, p[6]!, await w.login(mail("left"), `Left ${w.t}`)), "withdrawn");
  await w.enrol(w.kargil, await w.profile(`Elsewhere ${w.t}`, p[7]!, await w.login(mail("elsewhere"), `Elsewhere ${w.t}`)));
  await w.profile(`Somebody ${w.t}`, p[8]!, await w.login(mail("taken"), `Somebody ${w.t}`));
  const people = [
    [{ fullName: `Teacher ${w.t}`, email: mail("teacher"), phone: p[0]! }, "existing", ["loginExists"]],
    [{ fullName: `Member ${w.t}`, email: mail("member"), phone: p[1]! }, "existing", ["loginExists"]],
    [{ fullName: `Mentor ${w.t}`, email: mail("mentor"), phone: p[2]! }, "refused", ["loginOtherKind"]],
    [{ fullName: `Off ${w.t}`, email: mail("off"), phone: p[3]! }, "refused", ["loginInactive"]],
    [{ fullName: `Namesake ${w.t}`, email: mail("new"), phone: p[4]! }, "held", ["nameOfLogin"]],
    [{ fullName: `Stored ${w.t}`, email: mail("stored"), phone: p[5]! }, "held", ["profileKnown"]],
    [{ fullName: `Left ${w.t}`, email: mail("left"), phone: p[6]! }, "unchanged", null],
    [{ fullName: `Elsewhere ${w.t}`, email: mail("elsewhere"), phone: p[7]! }, "refused", null],
    [{ fullName: `Another ${w.t}`, email: mail("taken"), phone: p[9]! }, "refused", ["emailBelongsToOther"]],
    [{ fullName: `Unverified ${w.t}`, email: mail("unverified"), phone: p[10]!, verified: false }, "refused", ["notVerified"]],
    [{ fullName: `Nomail ${w.t}`, phone: p[11]! }, "paper", ["noAddress"]],
    [{ fullName: `Nothing ${w.t}` }, "refused", ["emailOrPhone"]],
    [{ fullName: `Fresh ${w.t}`, email: mail("fresh"), phone: phone() }, "new", []],
  ] as const;
  const c = await check({ cohortId: w.leh, csv: file(...people.map((x) => x[0])) });
  assert.deepEqual(states(c), people.map((x) => x[1]), JSON.stringify(c.rows, null, 1));
  people.forEach(([who, , why], i) => {
    if (why) assert.deepEqual(c.rows[i]!.why, why.map((k) => said(k, { name: who.fullName })), who.fullName);
  });
  const twice = await check({ cohortId: w.leh, csv: file({ fullName: `One ${w.t}`, email: mail("same"), phone: phone() }, { fullName: `Two ${w.t}`, email: mail("same"), phone: phone() }) });
  assert.deepEqual(twice.rows.map((r) => [r.state, r.why]), [["refused", [said("twiceInList", { line: "3" })]], ["refused", [said("twiceInList", { line: "2" })]]], "one address for two people");
  const both = file({ fullName: `Fresh ${w.t}`, phone: p[4]! });
  assert.deepEqual((await check({ cohortId: w.leh, csv: both, compare: both })).rows[0]!.why, [said("twiceInOther", { line: "2" })], "one person in both lists");
});

test("an existing login is linked only after its tick, keeps its role, address and RTT rights, and gets a username", { skip }, async () => {
  const w = await world("tick");
  const email = `teacher.${w.t.toLowerCase()}@roster.test`;
  const id = await w.login(email, `Teacher ${w.t}`, "teacher");
  const input = { cohortId: w.leh, csv: file({ fullName: `Teacher ${w.t}`, email, phone: phone() }) };
  const c = await check(input);
  assert.equal((await apply({ ...input, fingerprint: c.fingerprint! })).rows[0]!.outcome, "waiting");
  assert.equal((await w.stored()).profiles, 0);
  const r = await apply({ ...input, fingerprint: c.fingerprint!, confirmed: [c.rows[0]!.key] });
  assert.equal(r.rows[0]!.outcome, "linked", JSON.stringify(r));
  const { rows } = await pg.query("SELECT u.role, u.email, u.active, p.access_id IS NOT NULL AS named FROM users u JOIN ascend_participants p ON p.user_id = u.id WHERE u.id = $1", [id]);
  assert.deepEqual(rows, [{ role: "teacher", email, active: true, named: true }]);
  assert.equal((await w.stored()).accounts, 0, "no second login");
});

// ── held rows ────────────────────────────────────────────────────────────────

test("a held row opens only with a kind of proof, the tick and a reason, alone and once; a refused row never does", { skip }, async () => {
  const w = await world("held");
  const shared = phone();
  const a = { fullName: `First ${w.t}`, email: `a.${w.t.toLowerCase()}@roster.test`, phone: shared };
  const b = { fullName: `Second ${w.t}`, email: `b.${w.t.toLowerCase()}@roster.test`, phone: shared };
  const input = { cohortId: w.leh, csv: file(a, b, { fullName: `Third ${w.t}`, email: `c.${w.t.toLowerCase()}@roster.test`, phone: phone(), verified: false }) };
  const c = await check(input);
  assert.deepEqual(states(c), ["held", "held", "refused"]);
  const open = (release: Partial<Release>, row = 0) => apply({ ...input, fingerprint: c.fingerprint!, release: { key: c.rows[row]!.key, proof: "", seen: false, reason: "", ...release } });
  for (const bad of [{ reason: PROOF.reason }, { ...PROOF, proof: "trust me" }, { ...PROOF, seen: false }, { ...PROOF, reason: "ok" }, { ...PROOF, reason: "x".repeat(301) }]) {
    assert.equal((await open(bad)).error, said("releaseIncomplete"), JSON.stringify(bad).slice(0, 80));
  }
  for (const reason of [`Met first ${w.t} in person`, `Called ${shared}`, `Wrote to ${a.email}`]) assert.equal((await open({ ...PROOF, reason })).error, said("reasonPersonal"), reason);
  assert.equal((await open(PROOF, 2)).error, said("notHeld"), "a refused row, with everything filled in");
  assert.deepEqual(await w.stored(), { logins: 0, profiles: 0, enrolments: 0, accounts: 0 });

  const r = await open(PROOF);
  assert.deepEqual([r.error, r.rows.map((x) => [x.line, x.outcome])], [null, [[2, "created_login"]]], "this row and no other");
  assert.equal((await open(PROOF)).error, said("changed"), "the same release again");
  assert.deepEqual(await w.stored(), { logins: 1, profiles: 1, enrolments: 1, accounts: 1 });
  const { rows } = await pg.query("SELECT metadata FROM audit_log WHERE action = 'ascend_onboarding.row' AND user_id = $1 AND metadata->>'cohortId' = $2", [superAdmin.id, w.leh]);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].metadata.proof, rows[0].metadata.reason, rows[0].metadata.state], [PROOF.proof, PROOF.reason, "held"]);
  const { rows: all } = await pg.query("SELECT metadata::text AS m FROM audit_log WHERE action LIKE 'ascend_onboarding.%' AND (metadata->>'cohortId' = $1 OR entity_id = $1)", [w.leh]);
  for (const { m } of all) for (const secret of [w.t, w.t.toLowerCase(), shared]) assert.ok(!m.includes(secret), `the audit list holds ${secret}`);
});

// ── what was checked is what is applied ──────────────────────────────────────

test("a changed cell, cohort, role, link, login or enrolment between check and apply stops the list, and nothing is written", { skip }, async () => {
  const w = await world("moved");
  const low = w.t.toLowerCase();
  const ph = phone();
  const email = `her.${low}@roster.test`;
  const id = await w.login(email, `Her ${w.t}`, "teacher");
  const people = [{ fullName: `Her ${w.t}`, email, phone: ph }, { fullName: `Plain ${w.t}`, email: `plain.${low}@roster.test`, phone: phone() }];
  const input = { cohortId: w.leh, csv: file(...people) };
  const stopped = async (what: string, now: ListInput, before: OnboardingCheck) => {
    const r = await apply({ ...now, fingerprint: before.fingerprint!, confirmed: before.rows.map((x) => x.key) });
    assert.deepEqual([r.error, r.rows], [said("changed"), []], what);
  };
  const c = await check(input);
  await stopped("a cell", { ...input, csv: input.csv.replace("Headmaster", "Principal") }, c);
  await stopped("a row more", { ...input, csv: `${input.csv}\n${line({ fullName: `More ${w.t}`, phone: phone() })}` }, c);
  await stopped("the cohort", { ...input, cohortId: w.kargil }, c);
  await stopped("no check at all", input, { ...c, fingerprint: "" });
  await pg.query("UPDATE users SET role = 'member' WHERE id = $1", [id]);
  await stopped("the role of her login", input, c);
  await pg.query("UPDATE users SET role = 'teacher', active = false WHERE id = $1", [id]);
  await stopped("her login switched off", input, c);
  await pg.query("UPDATE users SET active = true WHERE id = $1", [id]);
  assert.equal((await check(input)).fingerprint, c.fingerprint, "all as before: the same list again");
  const profile = await w.profile(`Her ${w.t}`, ph, id);
  await stopped("her login linked", input, c);
  const linked = await check(input);
  await w.enrol(w.kargil, profile);
  await stopped("enrolled in the other cohort", input, linked);
  assert.deepEqual(await w.stored(), { logins: 1, profiles: 1, enrolments: 1, accounts: 0 }, "only what this test stored itself");
});

test("a programme admin checks, and is refused and recorded when applying or releasing", { skip }, async () => {
  const w = await world("who");
  const input = { cohortId: w.leh, csv: file({ fullName: `One ${w.t}`, email: `one.${w.t.toLowerCase()}@roster.test`, phone: phone() }) };
  const c = await check(input, programmeAdmin);
  assert.deepEqual(states(c), ["new"]);
  for (const extra of [{}, { release: { key: c.rows[0]!.key, ...PROOF } }]) {
    const r = await apply({ ...input, fingerprint: c.fingerprint!, ...extra }, programmeAdmin);
    assert.deepEqual([r.error, r.rows], [said("superAdminOnly"), []]);
  }
  assert.deepEqual(await w.stored(), { logins: 0, profiles: 0, enrolments: 0, accounts: 0 });
  const { rows } = await pg.query("SELECT entity_id, metadata FROM audit_log WHERE action = 'ascend_access.refused' AND user_id = $1", [programmeAdmin.id]);
  assert.deepEqual(rows, Array(2).fill({ entity_id: w.leh, metadata: { way: "onboarding", role: "programme_admin" } }));
});

// ── between the two systems ──────────────────────────────────────────────────

test("a row that the database refuses leaves no name, number or address in the server's log", { skip }, async () => {
  const w = await world("logs");
  const her = { fullName: `Her ${w.t}`, email: `her.${w.t.toLowerCase()}@roster.test`, phone: phone() };
  const input = { cohortId: w.leh, csv: file(her) };
  const { fingerprint } = await check(input);
  // As a check constraint of Postgres says it: the whole row stands in the detail.
  const fault = `test_fault_${randomUUID().replaceAll("-", "")}`;
  await pg.query(`CREATE FUNCTION public.${fault}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'refused by a test', DETAIL = 'Failing row contains ' || NEW::text; END $f$`);
  const printed: string[] = [];
  const kept = console.error;
  try {
    await pg.query(`CREATE TRIGGER ${fault} BEFORE INSERT ON ascend_participants FOR EACH ROW WHEN (NEW.full_name = '${her.fullName}') EXECUTE FUNCTION public.${fault}()`);
    console.error = (...a: unknown[]) => void printed.push(a.map((v) => (typeof v === "string" ? v : inspect(v, { depth: 6 }))).join(" "));
    assert.equal((await apply({ ...input, fingerprint: fingerprint! })).rows[0]!.outcome, "error");
  } finally {
    console.error = kept;
    await pg.query(`DROP TRIGGER IF EXISTS ${fault} ON ascend_participants`);
    await pg.query(`DROP FUNCTION public.${fault}()`);
  }
  const log = printed.join("\n");
  assert.match(log, /line 2 of an upload/);
  for (const value of [her.fullName, her.phone, her.email]) assert.ok(!log.includes(value), "a value of the row is in the log");
});

test("a try that broke off at the sign-in service is finished by the next one for the same person, and by nobody else", { skip }, async () => {
  const w = await world("broken");
  const low = w.t.toLowerCase();
  const her = { fullName: `Her ${w.t}`, email: `her.${low}@roster.test`, phone: phone() };
  const input = { cohortId: w.leh, csv: file(her) };
  const creating = (s: { method: string; path: string }) => s.method === "POST" && s.path === "/admin/users";
  const once = async () => apply({ ...input, fingerprint: (await check(input)).fingerprint! });

  // The service did nothing.
  fake.setFault((s) => (creating(s) ? { status: 503 } : null));
  assert.equal((await once()).rows[0]!.outcome, "error");
  assert.deepEqual(await w.stored(), { logins: 0, profiles: 0, enrolments: 0, accounts: 0 });
  // The service made the login and its answer was lost, or this server stopped right then.
  fake.setFault((s) => (creating(s) ? { status: 0, acted: true } : null));
  const lost = await once().finally(() => fake.setFault(null));
  assert.equal(lost.rows[0]!.outcome, "error");
  assert.deepEqual(await w.stored(), { logins: 0, profiles: 0, enrolments: 0, accounts: 1 });
  // What Supabase's own table and the trigger of _post/003 hold after that: an inactive row nobody can use.
  const account = [...fake.users.values()].find((u) => u.email === her.email)!;
  await pg.query("INSERT INTO auth.users (id, email, email_confirmed_at, raw_app_meta_data) VALUES ($1, $2, now(), $3)", [account.id, her.email, account.appMetadata]);
  await pg.query("INSERT INTO users (id, email, name, role, active) VALUES ($1, $2, $3, 'teacher', false)", [account.id, her.email, her.fullName]);

  // Another person with this address, a used login, or a login that was made elsewhere: never taken.
  const other = await check({ cohortId: w.leh, csv: file({ ...her, fullName: `Him ${w.t}`, phone: phone() }) });
  assert.deepEqual(other.rows.map((r) => [r.state, r.why]), [["refused", [said("loginInactive")]]]);
  await pg.query("UPDATE auth.users SET last_sign_in_at = now() WHERE id = $1", [account.id]);
  assert.deepEqual(states(await check(input)), ["refused"], "somebody has used it");
  await pg.query("UPDATE auth.users SET last_sign_in_at = NULL, raw_app_meta_data = '{}' WHERE id = $1", [account.id]);
  assert.deepEqual(states(await check(input)), ["refused"], "made elsewhere");
  await pg.query("UPDATE auth.users SET raw_app_meta_data = $2 WHERE id = $1", [account.id, account.appMetadata]);

  const c = await check(input);
  assert.deepEqual(c.rows.map((r) => [r.state, r.why]), [["new", [said("unfinished")]]]);
  const creates = fake.calls("POST", "/admin/users").length;
  const r = await apply({ ...input, fingerprint: c.fingerprint! });
  assert.equal(r.rows[0]!.outcome, "created_login", JSON.stringify(r));
  assert.equal(fake.calls("POST", "/admin/users").length, creates, "no second login");
  assert.deepEqual(await w.stored(), { logins: 1, profiles: 1, enrolments: 1, accounts: 1 });
  const { rows } = await pg.query("SELECT u.role, u.active, p.access_id IS NOT NULL AS named FROM users u JOIN ascend_participants p ON p.user_id = u.id WHERE u.id = $1", [account.id]);
  assert.deepEqual(rows, [{ role: "member", active: true, named: true }]);
  assert.deepEqual(states(await check(input)), ["unchanged"]);

  // Finished, never used, then taken off the participant and switched off: somebody did that, so a list does not undo it.
  await pg.query("UPDATE ascend_participants SET user_id = NULL WHERE user_id = $1", [account.id]);
  await pg.query("UPDATE users SET active = false WHERE id = $1", [account.id]);
  const off = await check(input);
  assert.deepEqual([off.rows[0]!.state, off.rows[0]!.why[0]], ["refused", said("loginInactive")]);
  await pg.query("UPDATE ascend_participants SET user_id = $1 WHERE id = (SELECT ascend_participant_id FROM programme_enrolments WHERE programme_id = $2)", [account.id, w.programme]);

  // Left without a row in our list (the undoing stopped half way): the same.
  await pg.query("SET session_replication_role = replica");
  await pg.query("DELETE FROM programme_enrolments WHERE programme_id = $1", [w.programme]);
  await pg.query("DELETE FROM ascend_participants WHERE user_id = $1", [account.id]);
  await pg.query("DELETE FROM users WHERE id = $1", [account.id]);
  await pg.query("SET session_replication_role = origin");
  assert.equal((await once()).rows[0]!.outcome, "created_login");
  assert.deepEqual(await w.stored(), { logins: 1, profiles: 1, enrolments: 1, accounts: 1 });
});
