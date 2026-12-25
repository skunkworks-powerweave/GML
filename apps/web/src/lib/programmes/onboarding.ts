// Bulk onboarding of ASCEND participants (spec 172, AP-I; spec 175): one CSV of
// people for one cohort of a tracking programme. The page is
// /admin/programmes/onboarding.
//
//   check      writes nothing about anybody. Each line gets one state, worked
//              out by `judge` from the file and from what is stored now:
//                new        a profile, a login and an enrolment will be made
//                existing   the address belongs to a login: only with a tick
//                           for exactly this line
//                paper      no address: a profile and an enrolment, no login,
//                           only with a tick
//                held       a name or number also belongs to somebody else, or
//                           a stored profile looks like her: only one by one,
//                           after proof of identity
//                unchanged  is in this cohort already
//                refused    nothing on the page changes it
//   apply      Super Admin only, with the same file and the fingerprint of the
//              check. The fingerprint covers the rows in any order, the cohort
//              and everything `judge` saw. It is worked out again before the
//              first row, and for each row again under its locks: what differs
//              is refused, never guessed.
//   verified   the column identityVerified is GML's word that a person checked
//              the identity and that the address is her own. Without "yes" a
//              row is refused. A reason typed on the page never replaces it.
//   matching   by e-mail (her login), else by folded name and phone (her
//              profile). A name, a number or an address alone never links
//              anything. One function folds both sides: Postgres folds the
//              row's name and the stored ones alike with admin/references.ts
//              nameKeySql (matchKey), so a name pasted with a no-break space,
//              or with a capital JavaScript and Postgres lower-case differently
//              (İ, a final Σ), matches her stored self (a new name is also
//              stored with plain spaces: the grid's schema).
//   never      overwrites a stored profile, changes an existing login's role,
//              or reactivates a profile, a login or an enrolment. A new login
//              is a `member`; programme roles stay in the Programme staff grid.
//   secrets    a new login gets a random password made inside the call that
//              creates it, and nowhere else: it is not stored, logged,
//              returned, audited or reported, so nobody can sign in with it.
//              A one-time code opens the login (lib/ascend/sign-in-codes.ts).
//              A file with a column named like a password is refused whole
//              (tests/governance/test_190).
//   rows       checked first with the participants grid's own rules (its
//              schema, fill-in and entityRowProblems). Each row is applied in
//              its own transaction, all or nothing: advisory locks on her
//              e-mail, name and number serialise two uploads of one person, and
//              a failure after her login was made removes the login again
//              (lib/accounts.ts). A login that was left behind all the same (the
//              answer was lost, the process died) carries the row's mark: the
//              next check knows it as this row's own and finishes it. One bad
//              row never stops the others: a cell holding a NUL (U+0000), which
//              a Postgres text cannot hold, refuses its line before any query
//              (nulColumn).
//   audit      `ascend_onboarding.checked` with the fingerprint and counts;
//              `ascend_onboarding.row` in each row's transaction, with
//              `admin.user.create` for a new login; one
//              `ascend_onboarding.bulk_import` with the counts at the end
//              (docs/audit-actions.md). No name or number in them, and the
//              address only in admin.user.create, as everywhere.
//
// db and the Supabase admin client are parameters so the behaviour suite runs
// this directly (tests/behaviour/ascend-onboarding.test.ts).

import "server-only";
import { createHash, randomBytes } from "node:crypto";
import Papa from "papaparse";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ascendParticipants, cohorts, programmes } from "@gml/db/schema";
import { ADMIN_ROLES, hasAnyRole, type RoleName } from "@gml/shared/auth/roles";
import { ASCEND_LOGIN_ROLES, ascendParticipantsEntity } from "@/admin/entities/ascend-participants";
import { entityFilledColumns, entityRowProblems } from "@/admin/access";
import { unescapeFormulaCell } from "@/admin/csv-safety";
import { issueLine } from "@/admin/issues";
import { problemsText, type Translate } from "@/admin/labels";
import { nameKeySql, resolveReferenceNames } from "@/admin/references";
import type { RowLookups } from "@/admin/types";
import { coerceFormValues, unwrapShape } from "@/admin/zod-shape";
import { createAuthLogin, rollbackNewAccount, upsertProfile } from "@/lib/accounts";
import { onlySuperAdmin } from "@/lib/ascend/super-admin-only";
import { giveUsername } from "@/lib/ascend/username";
import { noteAuditDegraded, recordAudit, recordAuditTx } from "@/lib/audit";
import { getActiveGrant } from "@/lib/gates";
import { isUuid } from "@/lib/ids";
import type { Actor, Db } from "@/lib/visibility";

/** Rows in one file: each new login is a sequential Auth call. */
export const ONBOARDING_MAX_ROWS = 200;

/**
 * The columns a file may carry, in any order: the participants grid's field
 * names, its places by name or code (school, zone, district, state), the e-mail
 * and identityVerified. Any other column refuses the file.
 */
export const ONBOARDING_COLUMNS = [
  "fullName",
  "email",
  "phone",
  "identityVerified",
  "hindiName",
  "institutionKind",
  "school",
  "institutionName",
  "zone",
  "district",
  "state",
  "designation",
  "designationDetail",
  "roleJoinedYear",
  "expectedRetirementYear",
  "leadershipYears",
  "preferredTrainingLanguage",
] as const;

/** The place columns, and the grid field each names (admin/references.ts resolveReferenceNames). */
const PLACE_FIELD: Record<string, string> = { school: "schoolId", zone: "zoneId", district: "districtId", state: "stateId" };

/** A header like this refuses the file: a file must never carry credentials. */
export const PASSWORD_HEADER = /pass(word)?|pwd|secret/i;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The page's sample file, which parses with no errors. Places are left out: their names differ per deployment. */
// i18n-ignore: a data file's contents; its header is the file format, the rows are examples
export const ONBOARDING_SAMPLE = `fullName,email,phone,identityVerified,hindiName,institutionKind,school,institutionName,zone,district,state,designation,designationDetail,roleJoinedYear,expectedRetirementYear,leadershipYears,preferredTrainingLanguage
Dolma Angmo,dolma.angmo@example.org,9876543210,yes,डोल्मा आंगमो,institution,,DIET Leh,,,,DIET Coordinator,Teacher education,2018,2045,6,en
Stanzin Padma,,+919812345678,yes,,na,,,,,,Headmaster,,2015,2038,9,hi
`;

export const ROW_STATES = ["new", "existing", "paper", "held", "unchanged", "refused"] as const;
export type RowState = (typeof ROW_STATES)[number];
/** One line of the check. `key` names it when the list is applied; `why` says each reason in the admin's language. */
export type CheckedRow = { key: string; line: number; fullName: string; email: string | null; state: RowState; why: string[] };
export type OnboardingCheck = {
  /** Why the whole file is refused; null when its rows were checked. */
  error: string | null;
  /** What `onboardParticipants` must be given; null when nothing can be applied. */
  fingerprint: string | null;
  rows: CheckedRow[];
  counts: Record<RowState, number>;
};

/** How somebody's identity was proved, when a held row is released. */
export const PROOFS = ["document", "department", "call"] as const;
export type Release = { key: string; proof: string; seen: boolean; reason: string };

/** `waiting`: held, or its tick was not set. */
export type RowOutcome = "created_login" | "created_profile" | "linked" | "enrolled" | "unchanged" | "waiting" | "error";
/**
 * One line of the report. It has no password field because no password exists outside one call.
 * `enrolled`: this row enrolled her in the cohort, whatever its outcome (a new login can be enrolled too).
 */
export type RowReport = { line: number; fullName: string; email: string | null; outcome: RowOutcome; enrolled: boolean; message: string | null };
export type OnboardingResult = {
  ok: boolean;
  /** Why nothing was written; null when the rows were applied. */
  error: string | null;
  rows: RowReport[];
  counts: Record<RowOutcome, number>;
};

type Deps = { db: Db; admin: SupabaseClient };
type Cohort = { id: string; programmeId: string };
type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];
type Line = { line: number; cells: Record<string, string> };
/** `name` is her name as matched (matchKey); `key` stands for everything the line says. */
type ValidRow = { key: string; line: number; fullName: string; email: string | null; name: string; phone: string | null; verified: boolean; data: Record<string, unknown> };
/** A reason, said with onboarding.error.<key>. */
type Why = { key: string; values?: Record<string, string> };
type Beside = { refuse: Why[]; hold: Why[] };

/** A refusal of one row, said with onboarding.error.<key>; `detail` is what Supabase said, passed on. */
class RowRefused extends Error {
  constructor(
    readonly key: string,
    readonly values?: Record<string, string>,
    readonly detail?: string | null,
  ) {
    super(key);
  }
}

function tally(rows: readonly RowReport[]): Record<RowOutcome, number> {
  const counts: Record<RowOutcome, number> = { created_login: 0, created_profile: 0, linked: 0, enrolled: 0, unchanged: 0, waiting: 0, error: 0 };
  // One outcome per row, except `enrolled`: every row that enrolled her, so a row can count as created and enrolled.
  for (const r of rows) {
    if (r.outcome !== "enrolled") counts[r.outcome] += 1;
    if (r.enrolled) counts.enrolled += 1;
  }
  return counts;
}

/** PapaParse's complaint about a line, in the admin's language (as the grid's import says it). */
function parseErrorText(tData: Translate, e: { code?: string; message: string }): string {
  const m = /expected (\d+) fields but parsed (\d+)/.exec(e.message);
  if ((e.code === "TooFewFields" || e.code === "TooManyFields") && m) return tData(`import.parse.${e.code}`, { expected: m[1]!, parsed: m[2]! });
  if (e.code === "MissingQuotes" || e.code === "InvalidQuotes") return tData(`import.parse.${e.code}`);
  if (e.code === "UndetectableDelimiter") return tData("import.parse.UndetectableDelimiter", { delimiter: `'${Papa.DefaultDelimiter}'` });
  return e.message;
}

/** The file's lines, or why the whole file is refused (with the lines it could not read). */
function readFile(t: Translate, tData: Translate, csv: string): { lines: Line[] } | { error: string | null; rows: CheckedRow[] } {
  const parsed = Papa.parse<Record<string, string>>(csv.replace(/^﻿/, ""), {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim(),
  });
  const header = parsed.meta.fields ?? [];
  if (header.some((h) => PASSWORD_HEADER.test(h))) return { error: t("onboarding.error.passwordColumn"), rows: [] };
  // A trailing comma, or a blank column a spreadsheet kept: said by its place, since it has no name.
  const unnamed = header.indexOf("");
  if (unnamed >= 0) return { error: t("onboarding.error.unnamedColumn", { position: String(unnamed + 1) }), rows: [] };
  const unknown = header.find((h) => !(ONBOARDING_COLUMNS as readonly string[]).includes(h));
  if (unknown !== undefined) return { error: t("onboarding.error.unknownColumn", { column: unknown }), rows: [] };
  if (parsed.data.length === 0) return { error: t("onboarding.error.noRows"), rows: [] };
  if (parsed.data.length > ONBOARDING_MAX_ROWS) return { error: t("onboarding.error.tooManyRows", { max: ONBOARDING_MAX_ROWS }), rows: [] };
  // A line Papa could not read may have shifted the ones after it: nothing is applied.
  if (parsed.errors.length > 0) {
    return {
      error: null,
      rows: parsed.errors.map((e) => ({
        key: "",
        line: e.row != null ? e.row + 2 : 1,
        fullName: "",
        email: null,
        state: "refused" as const,
        why: [parseErrorText(tData, e)],
      })),
    };
  }
  // Papa's row is the 0-based data row; the spreadsheet's line is that + 2 (the header is line 1).
  return { lines: parsed.data.map((cells, i) => ({ line: i + 2, cells })) };
}

/**
 * A name as matched: its nameKeySql, worked out by Postgres. The stored names
 * are folded by the same function, so the row, the lock it takes and the
 * profiles it is compared with all agree, and the same text always matches
 * itself. nameKey (JavaScript) takes the same whitespace but not the same
 * capitals: toLowerCase and lower() disagree on İ and a word-final Σ, and in a
 * C-locale database on every capital outside ASCII, so such a name once never
 * matched its stored profile (spec 172 security review, SX-ONB follow-up).
 */
async function matchKey(conn: DbOrTx, name: string): Promise<string> {
  const { rows } = await conn.execute<{ key: string }>(sql`SELECT ${nameKeySql(sql`${name}`)} AS key`);
  return rows[0]!.key;
}

/**
 * The first column of a line whose cell holds a NUL (U+0000), or undefined.
 * Nothing on the way drops one (Papa, the cell's trim, the name's whitespace),
 * and a Postgres text cannot hold one, so a query carrying it fails: the
 * lookup of the file's places or the name's match (matchKey) would stop the
 * whole file. Such a line is refused before any query instead (spec 172
 * security review, SX-ONB follow-up 2).
 */
function nulColumn(cells: Record<string, string>): string | undefined {
  return ONBOARDING_COLUMNS.find((column) => typeof cells[column] === "string" && cells[column].includes("\u0000"));
}

const cell = (cells: Record<string, string>, column: string) => (typeof cells[column] === "string" ? unescapeFormulaCell(cells[column]).trim() : "");
const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/**
 * Each line checked with the grid's own rules, writing nothing: the rows that
 * can be judged, and the lines refused, each with its sentence.
 */
async function checkLines(deps: Deps, actor: Actor, t: Translate, tData: Translate, lines: Line[]): Promise<{ valid: ValidRow[]; refused: CheckedRow[] }> {
  const entity = ascendParticipantsEntity;
  const shape = unwrapShape(entity.formSchema);
  // The login comes from the e-mail, and a new profile is active.
  const fields = entity.formFields.filter((f) => f !== "userId" && f !== "active");

  // The place names the file uses, one query per column.
  const wanted: Record<string, Set<string>> = {};
  for (const { cells } of lines) {
    if (nulColumn(cells)) continue; // refused below; its places are not looked up
    for (const [column, field] of Object.entries(PLACE_FIELD)) {
      const v = cell(cells, column);
      if (v && !isUuid(v)) (wanted[field] ??= new Set()).add(v);
    }
  }
  const names = Object.keys(wanted).length
    ? await resolveReferenceNames(deps.db, entity, { gateOpen: async (gate) => Boolean(await getActiveGrant(actor.id, gate)) }, wanted)
    : null;

  const lookups: RowLookups = new Map();
  const valid: ValidRow[] = [];
  const refused: CheckedRow[] = [];
  for (const { line, cells } of lines) {
    const key = sha(ONBOARDING_COLUMNS.map((c) => cell(cells, c)));
    const fullName = cell(cells, "fullName");
    const email = cell(cells, "email").toLowerCase() || null;
    const refuse = (message: string) => void refused.push({ key, line, fullName, email, state: "refused", why: [message] });
    const nul = nulColumn(cells);
    if (nul) {
      refuse(t("onboarding.error.nulCharacter", { column: nul }));
      continue;
    }
    if (email && !EMAIL.test(email)) {
      refuse(t("onboarding.error.emailInvalid"));
      continue;
    }
    if (!email && !cell(cells, "phone")) {
      refuse(t("onboarding.error.emailOrPhone"));
      continue;
    }

    // Each cell under its grid field, a place by its id.
    const values: Record<string, string> = {};
    let problem: string | null = null;
    for (const column of ONBOARDING_COLUMNS) {
      if (column === "email" || column === "identityVerified" || !(column in cells)) continue;
      const v = cell(cells, column);
      const field = PLACE_FIELD[column];
      if (!field) {
        values[column] = v;
        continue;
      }
      if (!v || isUuid(v) || !names || !(field in names.fields)) {
        values[field] = v;
        continue;
      }
      const found = names.match(field, v);
      if (found.kind === "found") {
        values[field] = found.id;
      } else {
        problem =
          found.kind === "none"
            ? tData("import.referenceNone", { field: column, value: v })
            : tData("import.referenceMany", { field: column, value: v, count: String(found.total), options: found.candidates.map((c) => c.label).join("; ") });
        break;
      }
    }
    if (problem) {
      refuse(problem);
      continue;
    }

    const parse = entity.formSchema.safeParse(coerceFormValues(fields, shape, (f) => values[f] ?? null));
    if (!parse.success) {
      const issue = parse.error.issues[0];
      refuse(issue ? issueLine(tData, issue) : tData("import.invalidRow"));
      continue;
    }
    const parsedRow = parse.data as Record<string, unknown>;
    const data = { ...parsedRow, ...(await entityFilledColumns(entity, parsedRow, deps.db, lookups)) };
    const problems = await entityRowProblems(entity, data, undefined, deps.db, lookups, actor.id);
    if (problems) {
      refuse(problemsText(tData, problems).summary);
      continue;
    }

    const name = await matchKey(deps.db, String(data.fullName));
    const phone = typeof data.phone === "string" ? data.phone : null;
    valid.push({ key, line, fullName: String(data.fullName), email, name, phone, verified: cell(cells, "identityVerified").toLowerCase() === "yes", data });
  }
  return { valid, refused };
}

/**
 * What the rest of the file, and the list it is compared with (the other district's), say about each row: listed twice
 * (refused), or a name or number she shares with another line (held).
 */
function besides(rows: readonly ValidRow[], compared: readonly ValidRow[]): Map<ValidRow, Beside> {
  const look = (r: ValidRow, others: readonly ValidRow[], list: "List" | "Other"): Beside => {
    const twice = (o: ValidRow) => (r.email !== null && o.email === r.email) || (r.phone !== null && o.phone === r.phone && o.name === r.name);
    const said = (key: string, on: ValidRow[]): Why[] => (on.length ? [{ key: `${key}${list}`, values: { line: on.map((o) => o.line).join(", ") } }] : []);
    const once = others.filter((o) => !twice(o));
    return {
      refuse: said("twiceIn", others.filter(twice)),
      hold: [...said("phoneIn", once.filter((o) => r.phone !== null && o.phone === r.phone)), ...said("nameIn", once.filter((o) => o.name === r.name))],
    };
  };
  return new Map(
    rows.map((r) => {
      const here = look(r, rows.filter((o) => o !== r), "List");
      const there = look(r, compared, "Other");
      return [r, { refuse: [...here.refuse, ...there.refuse], hold: [...here.hold, ...there.hold] }];
    }),
  );
}

type Judged = {
  state: RowState;
  why: Why[];
  /** Everything the state rests on. The same text means that nothing that matters has changed. */
  seen: string;
  loginId: string | null;
  /** A login this very row left behind in an earlier try. */
  unfinished: string | null;
  profileId: string | null;
  /** The status of her enrolment in this cohort. */
  enrolled: string | null;
};

/** The person a row is about, kept with a login while it is being made (app_metadata, which only the server writes). */
const markOf = (row: ValidRow) => sha([row.email, row.name, row.phone]).slice(0, 16);

/** The state of one row as things stand now. `lock`: hold what was read until the transaction ends. */
async function judge(conn: DbOrTx, cohort: Cohort, row: ValidRow, file: Beside, lock: boolean): Promise<Judged> {
  const all = async <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) => (await conn.execute<T>(q)).rows;
  const [login] = row.email
    ? await all<{ id: string; name: string | null; role: string; open: boolean }>(sql`
        SELECT id, name, role, active AND deleted_at IS NULL AS open FROM users WHERE lower(email) = ${row.email} ${lock ? sql`FOR SHARE` : sql``}`)
    : [];
  const profiles = await all<{ id: string; userId: string | null; active: boolean; phone: string | null; name: string }>(sql`
    SELECT id, user_id AS "userId", active, phone, ${nameKeySql(ascendParticipants.fullName)} AS name FROM ascend_participants
     WHERE user_id = ${login?.id ?? null}::uuid OR phone = ${row.phone}::varchar OR ${nameKeySql(ascendParticipants.fullName)} = ${row.name}
     ORDER BY id ${lock ? sql`FOR UPDATE` : sql``}`);
  const linked = login ? profiles.find((p) => p.userId === login.id) : undefined;
  const keyed = profiles.filter((p) => row.phone !== null && p.phone === row.phone && p.name === row.name);
  const found = linked ?? keyed[0];
  const strangers = profiles.filter((p) => p !== linked && !keyed.includes(p));
  // A login of the same name that belongs to no participant: perhaps her own, with another address.
  const [namesake] = await all(sql`
    SELECT 1 FROM users u WHERE ${nameKeySql(sql`u.name`)} = ${row.name} AND u.active AND u.deleted_at IS NULL AND u.id IS DISTINCT FROM ${login?.id ?? null}::uuid
       AND NOT EXISTS (SELECT 1 FROM ascend_participants p WHERE p.user_id = u.id) LIMIT 1`);
  const enrolments = found
    ? await all<{ cohortId: string; status: string; cohort: string }>(sql`
        SELECT e.cohort_id AS "cohortId", e.status, c.label AS cohort FROM programme_enrolments e JOIN cohorts c ON c.id = e.cohort_id
         WHERE e.programme_id = ${cohort.programmeId}::uuid AND e.ascend_participant_id = ${found.id}::uuid ORDER BY e.id`)
    : [];
  // The sign-in service's own table: an account that our list does not show as usable.
  const [account] =
    row.email && !login?.open
      ? await all<{ id: string; mine: boolean }>(sql`
          SELECT id, last_sign_in_at IS NULL AND raw_app_meta_data->>'onboarding' IS NOT DISTINCT FROM ${markOf(row)} AS mine FROM auth.users WHERE lower(email) = ${row.email} LIMIT 1`)
      : [];
  const unfinished = account?.mine && !linked ? account.id : null;

  const refuse: Why[] = [...(row.verified ? [] : [{ key: "notVerified" }]), ...file.refuse];
  if (login && !unfinished) {
    if (!ASCEND_LOGIN_ROLES.includes(login.role as RoleName)) refuse.push({ key: "loginOtherKind" });
    else if (!login.open) refuse.push({ key: "loginInactive" });
  }
  if (account && !login && !unfinished) refuse.push({ key: "authOrphan" });
  if (keyed.length > 1) refuse.push({ key: "twoProfiles" });
  // The address alone does not say that it is she: the name or the number must agree too.
  if (linked && (keyed.some((p) => p !== linked) || !(linked.name === row.name || (row.phone !== null && linked.phone === row.phone)))) refuse.push({ key: "emailBelongsToOther" });
  if (!linked && row.email && keyed[0]?.userId) refuse.push({ key: "profileHasOtherLogin" });
  if (found && !found.active) refuse.push({ key: "profileInactive" });
  const elsewhere = enrolments.find((e) => e.cohortId !== cohort.id && ["active", "paused"].includes(e.status));
  if (elsewhere) refuse.push({ key: "otherOpenEnrolment", values: { cohort: elsewhere.cohort } });

  const hold: Why[] = [
    ...(found && !linked && !refuse.length ? [{ key: "profileKnown" }] : []),
    ...file.hold,
    ...(row.phone !== null && strangers.some((p) => p.phone === row.phone) ? [{ key: "phoneStored" }] : []),
    ...(strangers.some((p) => p.name === row.name) ? [{ key: "nameStored" }] : []),
    ...(namesake ? [{ key: "nameOfLogin" }] : []),
  ];
  const enrolled = enrolments.find((e) => e.cohortId === cohort.id)?.status ?? null;
  const exists: Why[] = login && !unfinished ? [{ key: "loginExists", values: { name: login.name || row.email! } }] : [];
  const paper: Why[] = row.email ? [] : [{ key: "noAddress" }];
  const [state, why]: [RowState, Why[]] = refuse.length
    ? ["refused", [...refuse, ...hold]]
    : enrolled && (linked || !row.email)
      ? ["unchanged", [{ key: "alreadyInCohort", values: { status: enrolled } }]]
      : hold.length
        ? ["held", [...hold, ...exists, ...paper]]
        : exists.length
          ? ["existing", exists]
          : paper.length
            ? ["paper", paper]
            : ["new", unfinished ? [{ key: "unfinished" }] : []];
  const seen = JSON.stringify([state, why.map((w) => w.key), login ?? null, found ? [found.id, found.userId, found.active] : null, enrolments, unfinished]);
  return { state, why, seen, loginId: login && !unfinished ? login.id : null, unfinished, profileId: found?.id ?? null, enrolled };
}

/** A reason in the admin's language. */
const say = (t: Translate, why: readonly Why[]) =>
  why.map((w) => t(`onboarding.error.${w.key}`, w.key === "alreadyInCohort" ? { status: t(`cohort.status.${w.values!.status}`) } : w.values));

/** The unique index a failed write broke, or null when it failed for another reason. */
function brokenUnique(err: unknown): string | null {
  const e = err as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const pg = e.code ? e : e.cause;
  return pg?.code === "23505" ? (pg.constraint ?? null) : null;
}

/** One row that may be applied, in its own transaction: all of it, or nothing. */
async function applyRow(
  deps: Deps,
  actor: Actor,
  cohort: Cohort,
  item: { row: ValidRow; file: Beside; before: Judged },
  release: Release | null,
  t: Translate,
): Promise<RowReport> {
  const { row } = item;
  const report = (outcome: RowOutcome, message: string | null = null, enrolled = false): RowReport => ({
    line: row.line,
    fullName: row.fullName,
    email: row.email,
    outcome,
    enrolled,
    message,
  });
  /** The login this row made, to remove again if the row fails after it. */
  let newLogin: string | null = null;
  /** Her stored profile: another write can still open an enrolment of hers elsewhere. */
  let foundId: string | null = null;
  try {
    return await deps.db.transaction(async (tx) => {
      // Two uploads of one person wait for each other: the name is her name as
      // matched (matchKey), so two spellings the match takes for one name share
      // a lock. Sorted, so two rows that share a lock take theirs in one order
      // and never wait in a cycle.
      const keys = [`onboard:name:${row.name}`, ...(row.email ? [`onboard:email:${row.email}`] : []), ...(row.phone ? [`onboard:phone:${row.phone}`] : [])].sort();
      for (const key of keys) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);

      // Looked up again under the locks: this is the read that decides.
      const now = await judge(tx, cohort, row, item.file, true);
      if (now.state === "unchanged") return report("unchanged", say(t, now.why).join(" "));
      if (now.state === "refused") throw new RowRefused(now.why[0]!.key, now.why[0]!.values);
      if (now.seen !== item.before.seen) throw new RowRefused("changed");
      foundId = now.profileId;

      // Her profile: the one found, never changed, or a new one from the row.
      const profileId = now.profileId ?? (await tx.insert(ascendParticipants).values(row.data as never).returning({ id: ascendParticipants.id }))[0]!.id;

      // Her login: the one found, or a new member login nobody can sign in with yet.
      let loginId = now.loginId;
      let loginOutcome: "created" | "finished" | "linked" | "existing" | "none" = loginId ? "existing" : "none";
      if (row.email && !loginId) {
        loginId = now.unfinished;
        loginOutcome = "finished";
        if (!loginId) {
          const made = await createAuthLogin(deps.admin, { email: row.email, name: row.fullName, onboarding: markOf(row), password: randomBytes(32).toString("base64url") });
          // Registered with GoTrue since the look above: the next check says whose it is.
          if (!made.ok) throw new RowRefused(made.code === "email_exists" ? "authOrphan" : "authFailed", undefined, made.error);
          newLogin = loginId = made.id;
          loginOutcome = "created";
        }
        await upsertProfile(tx, { id: loginId, email: row.email, name: row.fullName, role: "member" });
      }
      if (loginId) {
        // Compare-and-set; ascend_participants_user_uq is the backstop.
        const linked = await tx
          .update(ascendParticipants)
          .set({ userId: loginId, updatedAt: new Date() })
          .where(and(eq(ascendParticipants.id, profileId), isNull(ascendParticipants.userId)))
          .returning({ id: ascendParticipants.id });
        if (linked.length && loginOutcome === "existing") loginOutcome = "linked";
        await giveUsername(tx, profileId);
      }

      // Her enrolment in this cohort. One she already has, in any status, is left as it is.
      const { rows: enrolled } = await tx.execute<{ id: string }>(sql`
        INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id, status, source, status_changed_at, status_changed_by_user_id)
        VALUES (${cohort.programmeId}::uuid, ${cohort.id}::uuid, ${profileId}::uuid, 'active', 'import', now(), ${actor.id}::uuid)
        ON CONFLICT (cohort_id, ascend_participant_id) WHERE ascend_participant_id IS NOT NULL DO NOTHING
        RETURNING id
      `);

      const newInList = loginOutcome === "created" || loginOutcome === "finished";
      if (newInList) {
        await recordAuditTx(tx, {
          action: "admin.user.create",
          entityType: "user",
          entityId: loginId!,
          userId: actor.id,
          metadata: { email: row.email, role: "member", linkKind: null },
        });
      }
      await recordAuditTx(tx, {
        action: "ascend_onboarding.row",
        entityType: "ascend_participant",
        entityId: profileId,
        userId: actor.id,
        metadata: {
          row: row.key.slice(0, 16),
          line: row.line,
          cohortId: cohort.id,
          state: now.state,
          profile: now.profileId ? "matched" : "created",
          login: loginOutcome,
          enrolment: enrolled.length ? "created" : "existing",
          ...(release ? { proof: release.proof, reason: release.reason.trim() } : {}),
        },
      });

      const outcome: RowOutcome = newInList ? "created_login" : loginOutcome === "linked" ? "linked" : !now.profileId ? "created_profile" : enrolled.length ? "enrolled" : "unchanged";
      // The message says what became of her enrolment here, beside the outcome.
      const enrolment = enrolled.length ? t("onboarding.enrolledInCohort") : now.enrolled ? say(t, [{ key: "alreadyInCohort", values: { status: now.enrolled } }])[0]! : null;
      return report(outcome, enrolment, enrolled.length > 0);
    });
  } catch (caught) {
    const left = newLogin ? await rollbackNewAccount(deps.admin, deps.db, newLogin) : "ok";
    let err = caught;
    if (foundId && brokenUnique(caught) === "programme_enrolments_open_participant_uq") {
      // Someone opened an enrolment of hers in another cohort after the look above
      // (the enrolments grid reopening one, say): said as the check says it.
      const again = await judge(deps.db, cohort, row, item.file, false).catch(() => null);
      const other = again?.why.find((w) => w.key === "otherOpenEnrolment");
      if (other) err = new RowRefused(other.key, other.values);
    }
    // What is left carries the row's mark: the next check finds it and finishes it.
    const leftText = left === "ok" ? null : t("onboarding.error.leftForNextTime");
    if (err instanceof RowRefused) {
      const message = [t(`onboarding.error.${err.key}`, err.values), err.detail, leftText].filter(Boolean).join(" ");
      return report("error", message);
    }
    console.error(`[onboarding] line ${row.line} of an upload to cohort ${cohort.id} failed:`, err);
    return report("error", t("onboarding.error.rowFailed", { outcome: leftText ?? t("users.actions.nothingCreated") }));
  }
}

/** The cohort a file may go to: a planned or running cohort of an active tracking programme. */
async function onboardingCohort(db: Db, cohortId: string): Promise<Cohort | null> {
  if (!isUuid(cohortId)) return null;
  const [cohort] = await db
    .select({ id: cohorts.id, programmeId: cohorts.programmeId })
    .from(cohorts)
    .innerJoin(programmes, eq(programmes.id, cohorts.programmeId))
    .where(
      and(
        eq(cohorts.id, cohortId),
        eq(programmes.workflow, "tracking"),
        eq(programmes.active, true),
        inArray(cohorts.status, ["planned", "running"]),
      ),
    )
    .limit(1);
  return cohort ?? null;
}

async function translators(): Promise<{ t: Translate; tData: Translate }> {
  return {
    t: (await getTranslations("admin")) as unknown as Translate,
    tData: (await getTranslations("adminData")) as unknown as Translate,
  };
}

/** `compare`: the other list of the same programme, only looked at for people, names and numbers that are in both. */
export type ListInput = { cohortId: string; csv: string; compare?: string };
type Examined = { cohort: Cohort; refused: CheckedRow[]; items: { row: ValidRow; file: Beside; before: Judged }[]; fingerprint: string };

/** The whole file as things stand now, writing nothing: why it is refused, or the state of every line and the fingerprint. */
async function examine(deps: Deps, actor: Actor, t: Translate, tData: Translate, input: ListInput): Promise<{ error: string | null; rows: CheckedRow[] } | Examined> {
  const cohort = await onboardingCohort(deps.db, input.cohortId);
  if (!cohort) return { error: t("onboarding.error.cohortNotTracking"), rows: [] };
  const file = readFile(t, tData, input.csv);
  if (!("lines" in file)) return file;
  const { valid, refused } = await checkLines(deps, actor, t, tData, file.lines);
  let compared: ValidRow[] = [];
  if (input.compare) {
    const other = readFile(t, tData, input.compare);
    if (!("lines" in other)) return { error: t("onboarding.error.compareUnread", { why: other.error ?? other.rows[0]!.why[0]! }), rows: [] };
    compared = (await checkLines(deps, actor, t, tData, other.lines)).valid;
  }
  const beside = besides(valid, compared);
  const items: Examined["items"] = [];
  for (const row of valid) items.push({ row, file: beside.get(row)!, before: await judge(deps.db, cohort, row, beside.get(row)!, false) });
  // Sorted: the same rows in another order are the same list.
  const fingerprint = sha([cohort.id, [...items.map((i) => `${i.row.key} ${i.before.seen}`), ...refused.map((r) => r.key)].sort()]);
  return { cohort, refused, items, fingerprint };
}

/**
 * Check a file for one cohort (see the header). Nothing about anybody is written: only the audit row, with counts. For
 * programme admins and super admins.
 */
export async function checkOnboardingFile(deps: Deps, actor: Actor, input: ListInput): Promise<OnboardingCheck> {
  const { t, tData } = await translators();
  const result = (error: string | null, rows: CheckedRow[], fingerprint: string | null = null): OnboardingCheck => {
    const counts = Object.fromEntries(ROW_STATES.map((s) => [s, rows.filter((r) => r.state === s).length])) as Record<RowState, number>;
    return { error, fingerprint, rows, counts };
  };
  if (!hasAnyRole(actor.role, ADMIN_ROLES)) return result(t("onboarding.error.forbidden"), []);
  const seen = await examine(deps, actor, t, tData, input);
  if (!("items" in seen)) return result(seen.error, seen.rows);
  const rows = seen.items.map(({ row, before }): CheckedRow => ({ key: row.key, line: row.line, fullName: row.fullName, email: row.email, state: before.state, why: say(t, before.why) }));
  const checked = result(null, [...seen.refused, ...rows].sort((a, b) => a.line - b.line), seen.fingerprint);
  const wrote = await recordAudit({
    action: "ascend_onboarding.checked",
    entityType: "cohort",
    entityId: seen.cohort.id,
    userId: actor.id,
    metadata: { fingerprint: seen.fingerprint, rows: checked.rows.length, ...checked.counts },
  });
  if (!wrote) noteAuditDegraded("lib/programmes/onboarding");
  return checked;
}

/** Something that looks like an address, a number or her name has no place in the audit list. */
const personal = async (conn: Db, reason: string, row: ValidRow) => /@|\d[\d\s-]{5,}/.test(reason) || (await matchKey(conn, reason)).includes(row.name);

/**
 * Apply a checked file: super admins only. `fingerprint` is the check's; `confirmed` holds the keys of the rows ticked one
 * by one (an existing login, a profile on paper). With `release`, only that one held row is applied.
 */
export async function onboardParticipants(
  deps: Deps,
  actor: Actor,
  input: ListInput & { fingerprint: string; confirmed?: readonly string[]; release?: Release },
): Promise<OnboardingResult> {
  const { t, tData } = await translators();
  const refused = (error: string | null, rows: RowReport[] = []): OnboardingResult => ({ ok: false, error, rows, counts: tally(rows) });
  if (!(await onlySuperAdmin(actor, "onboarding", isUuid(input.cohortId) ? input.cohortId : null))) return refused(t("onboarding.error.superAdminOnly"));
  const seen = await examine(deps, actor, t, tData, input);
  const line = (r: Pick<CheckedRow, "line" | "fullName" | "email">, outcome: RowOutcome, message: string): RowReport => ({ line: r.line, fullName: r.fullName, email: r.email, outcome, enrolled: false, message });
  if (!("items" in seen)) return refused(seen.error, seen.rows.map((r) => line(r, "error", r.why.join(" "))));
  if (seen.fingerprint !== input.fingerprint) return refused(t("onboarding.error.changed"));

  const { release } = input;
  if (release) {
    const held = seen.items.find((i) => i.row.key === release.key);
    if (held?.before.state !== "held") return refused(t("onboarding.error.notHeld"));
    const reason = release.reason.trim();
    if (release.seen !== true || !(PROOFS as readonly string[]).includes(release.proof) || reason.length < 5 || reason.length > 300 || reason.includes("\u0000")) {
      return refused(t("onboarding.error.releaseIncomplete"));
    }
    if (await personal(deps.db, reason, held.row)) return refused(t("onboarding.error.reasonPersonal"));
  }

  const rows: RowReport[] = release ? [] : seen.refused.map((r) => line(r, "error", r.why.join(" ")));
  // One row at a time: each new login is an Auth call made while its row's transaction is open.
  for (const item of seen.items) {
    const { row, before } = item;
    if (release && row.key !== release.key) continue;
    const go = release || before.state === "new" || before.state === "unchanged" || ((before.state === "existing" || before.state === "paper") && input.confirmed?.includes(row.key));
    if (go) rows.push(await applyRow(deps, actor, seen.cohort, item, release ?? null, t));
    else rows.push(line(row, before.state === "refused" ? "error" : "waiting", say(t, before.why).join(" ")));
  }
  rows.sort((a, b) => a.line - b.line);
  const counts = tally(rows);

  const wrote = await recordAudit({
    action: "ascend_onboarding.bulk_import",
    entityType: "cohort",
    entityId: seen.cohort.id,
    userId: actor.id,
    metadata: { fingerprint: seen.fingerprint, rows: rows.length, ...counts },
  });
  if (!wrote) noteAuditDegraded("lib/programmes/onboarding");
  return { ok: counts.error === 0, error: null, rows, counts };
}
