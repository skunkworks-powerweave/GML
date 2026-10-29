// Bulk onboarding of ASCEND participants (spec 172, AP-I): one CSV of people
// for one cohort of a tracking programme. Each row finds or makes her profile
// and enrols her; a row with an e-mail also finds or makes her login and links
// it to the profile. The page is /admin/programmes/onboarding.
//
//   matching   by e-mail (her login), else by folded name and phone (her
//              profile). A name alone never matches: a row without a phone,
//              whose name an unlinked profile already has, is refused
//              (ambiguousName). A conflict -- the login and the name and phone
//              point at different profiles, a profile linked to another login
//              -- is refused, never guessed. One function folds both sides:
//              Postgres folds the row's name and the stored ones alike with
//              admin/references.ts nameKeySql (matchKey), so a name pasted
//              with a no-break space, or with a capital JavaScript and Postgres
//              lower-case differently (İ, a final Σ), matches her stored self
//              (a new name is also stored with plain spaces: the grid's schema).
//   never      overwrites a stored profile, changes an existing login's role,
//              or reactivates a profile, a login or an enrolment. A new login
//              is a `member`; programme roles stay in the Programme staff grid.
//   secrets    a new login gets a random password made inside the call that
//              creates it, and nowhere else: it is not stored, logged,
//              returned, audited or reported, so nobody can sign in with it.
//              The admin sets a first password on Users at handover and the
//              holder must change it at first sign-in (docs/operations.md). A
//              file with a column named like a password is refused whole
//              (tests/governance/test_190).
//   rows       checked first with the participants grid's own rules (its
//              schema, fill-in and entityRowProblems), writing nothing. Each
//              valid row is then applied in its own transaction, all or
//              nothing: advisory locks on her e-mail and her name as matched
//              serialise two uploads of one person, the lookups are made again
//              under them, and a failure after her login was made removes the
//              login again (lib/accounts.ts). One bad row never stops the
//              others: a cell holding a NUL (U+0000), which a Postgres text
//              cannot hold, refuses its line before any query (nulColumn).
//   audit      `ascend_onboarding.row` in each row's transaction, with
//              `admin.user.create` for a new login; one
//              `ascend_onboarding.bulk_import` with the counts at the end
//              (docs/audit-actions.md).
//
// db and the Supabase admin client are parameters so the behaviour suite runs
// this directly (tests/behaviour/ascend-onboarding.test.ts).

import "server-only";
import { randomBytes } from "node:crypto";
import Papa from "papaparse";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ascendParticipants, cohorts, programmeEnrolments, programmes, users } from "@gml/db/schema";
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
import { noteAuditDegraded, recordAudit, recordAuditTx } from "@/lib/audit";
import { getActiveGrant } from "@/lib/gates";
import { isUuid } from "@/lib/ids";
import type { Actor, Db } from "@/lib/visibility";

/** Rows in one file: each new login is a sequential Auth call. */
export const ONBOARDING_MAX_ROWS = 200;

/**
 * The columns a file may carry, in any order: the participants grid's field
 * names, its places by name or code (school, zone, district, state) and the
 * e-mail. Any other column refuses the file.
 */
export const ONBOARDING_COLUMNS = [
  "fullName",
  "email",
  "phone",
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
export const ONBOARDING_SAMPLE = `fullName,email,phone,hindiName,institutionKind,school,institutionName,zone,district,state,designation,designationDetail,roleJoinedYear,expectedRetirementYear,leadershipYears,preferredTrainingLanguage
Dolma Angmo,dolma.angmo@example.org,9876543210,डोल्मा आंगमो,institution,,DIET Leh,,,,DIET Coordinator,Teacher education,2018,2045,6,en
Stanzin Padma,,+919812345678,,na,,,,,,Headmaster,,2015,2038,9,hi
`;

export type RowOutcome = "created_login" | "created_profile" | "linked" | "enrolled" | "unchanged" | "error";
/**
 * One line of the report. It has no password field because no password exists outside one call.
 * `enrolled`: this row enrolled her in the cohort, whatever its outcome (a new login can be enrolled too).
 */
export type RowReport = { line: number; fullName: string; email: string | null; outcome: RowOutcome; enrolled: boolean; message: string | null };
export type OnboardingResult = {
  ok: boolean;
  /** Why the whole file was refused (nothing was written); null when its rows were applied. */
  error: string | null;
  rows: RowReport[];
  counts: Record<RowOutcome, number>;
};

type Deps = { db: Db; admin: SupabaseClient };
type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];
type Line = { line: number; cells: Record<string, string> };
/** `name` is her name as matched (matchKey). */
type ValidRow = { line: number; fullName: string; email: string | null; name: string; phone: string | null; data: Record<string, unknown> };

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
  const counts: Record<RowOutcome, number> = { created_login: 0, created_profile: 0, linked: 0, enrolled: 0, unchanged: 0, error: 0 };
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
function readFile(t: Translate, tData: Translate, csv: string): { lines: Line[] } | { error: string | null; rows: RowReport[] } {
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
        line: e.row != null ? e.row + 2 : 1,
        fullName: "",
        email: null,
        outcome: "error" as const,
        enrolled: false,
        message: parseErrorText(tData, e),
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

/**
 * Each line checked with the grid's own rules, writing nothing: the rows to
 * apply, and the lines refused, each with its sentence.
 */
async function checkLines(deps: Deps, actor: Actor, t: Translate, tData: Translate, lines: Line[]): Promise<{ valid: ValidRow[]; errors: RowReport[] }> {
  const entity = ascendParticipantsEntity;
  const shape = unwrapShape(entity.formSchema);
  // The login comes from the e-mail, and a new profile is active.
  const fields = entity.formFields.filter((f) => f !== "userId" && f !== "active");
  const cell = (cells: Record<string, string>, column: string) =>
    typeof cells[column] === "string" ? unescapeFormulaCell(cells[column]).trim() : "";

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
  const errors: RowReport[] = [];
  for (const { line, cells } of lines) {
    const fullName = cell(cells, "fullName");
    const email = cell(cells, "email").toLowerCase() || null;
    const refuse = (message: string) => void errors.push({ line, fullName, email, outcome: "error", enrolled: false, message });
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
      if (column === "email" || !(column in cells)) continue;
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
    const earlier = valid.find((r) => (email && r.email === email) || (phone && r.phone === phone && r.name === name));
    if (earlier) {
      // A string, not a number: line 1234, not 1,234.
      refuse(t("onboarding.error.repeatsLine", { line: String(earlier.line) }));
      continue;
    }
    valid.push({ line, fullName: String(data.fullName), email, name, phone, data });
  }
  return { valid, errors };
}

/** Her open enrolment in another cohort of the programme: that cohort's label, or null. */
async function openElsewhere(conn: DbOrTx, cohort: { id: string; programmeId: string }, profileId: string): Promise<string | null> {
  const [other] = await conn
    .select({ cohort: cohorts.label })
    .from(programmeEnrolments)
    .innerJoin(cohorts, eq(cohorts.id, programmeEnrolments.cohortId))
    .where(
      and(
        eq(programmeEnrolments.programmeId, cohort.programmeId),
        eq(programmeEnrolments.ascendParticipantId, profileId),
        inArray(programmeEnrolments.status, ["active", "paused"]),
        ne(programmeEnrolments.cohortId, cohort.id),
      ),
    )
    .limit(1);
  return other?.cohort ?? null;
}

/** The unique index a failed write broke, or null when it failed for another reason. */
function brokenUnique(err: unknown): string | null {
  const e = err as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const pg = e.code ? e : e.cause;
  return pg?.code === "23505" ? (pg.constraint ?? null) : null;
}

/** One valid row, applied in its own transaction: all of it, or nothing. */
async function applyRow(deps: Deps, actor: Actor, cohort: { id: string; programmeId: string }, row: ValidRow, t: Translate): Promise<RowReport> {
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
  /** Her stored profile, once found: another write can still open an enrolment of hers elsewhere. */
  let foundId: string | null = null;
  try {
    return await deps.db.transaction(async (tx) => {
      // Two uploads of one person wait for each other: the name is her name as
      // matched (matchKey), so two spellings the match takes for one name share
      // a lock. Sorted, so two rows that share a lock take theirs in one order
      // and never wait in a cycle.
      const keys = [`onboard:name:${row.name}`, ...(row.email ? [`onboard:email:${row.email}`] : [])].sort();
      for (const key of keys) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);

      // Looked up again under the locks: this is the read that decides.
      const [login] = row.email
        ? await tx
            .select({ id: users.id, role: users.role, active: users.active, deletedAt: users.deletedAt })
            .from(users)
            .where(sql`lower(${users.email}) = ${row.email}`)
            // FOR SHARE: a role change or deactivation waits for this commit, so what is checked here holds.
            .for("share")
        : [];
      if (login && !ASCEND_LOGIN_ROLES.includes(login.role as RoleName)) throw new RowRefused("loginOtherKind");
      if (login && (!login.active || login.deletedAt)) throw new RowRefused("loginInactive");
      const profileColumns = { id: ascendParticipants.id, userId: ascendParticipants.userId, active: ascendParticipants.active };
      const [byLogin] = login
        ? await tx.select(profileColumns).from(ascendParticipants).where(eq(ascendParticipants.userId, login.id)).for("update")
        : [];
      const byKey = row.phone
        ? await tx
            .select(profileColumns)
            .from(ascendParticipants)
            .where(and(eq(nameKeySql(ascendParticipants.fullName), row.name), eq(ascendParticipants.phone, row.phone)))
            .for("update")
        : [];
      if (byKey.length > 1) throw new RowRefused("twoProfiles");
      const keyed = byKey[0];
      if (byLogin && keyed && byLogin.id !== keyed.id) throw new RowRefused("emailBelongsToOther");
      if (keyed?.userId && row.email && keyed.userId !== login?.id) throw new RowRefused("profileHasOtherLogin");
      const found = byLogin ?? keyed;
      if (found && !found.active) throw new RowRefused("profileInactive");
      if (!found && !row.phone && !login) {
        const [near] = await tx
          .select({ id: ascendParticipants.id })
          .from(ascendParticipants)
          .where(and(eq(nameKeySql(ascendParticipants.fullName), row.name), isNull(ascendParticipants.userId)))
          .limit(1);
        if (near) throw new RowRefused("ambiguousName");
      }
      if (found) {
        foundId = found.id;
        // Said before any login is made for her; the unique index is the backstop (see the catch).
        const other = await openElsewhere(tx, cohort, found.id);
        if (other) throw new RowRefused("otherOpenEnrolment", { cohort: other });
      }

      // Her profile: the one found, never changed, or a new one from the row.
      const profile = found ?? (await tx.insert(ascendParticipants).values(row.data as never).returning(profileColumns))[0]!;

      // Her login: the one found, or a new member login nobody can sign in with yet.
      let loginId = login?.id ?? null;
      let loginOutcome: "created" | "linked" | "existing" | "none" = loginId ? "existing" : "none";
      if (row.email && !login) {
        const made = await createAuthLogin(deps.admin, { email: row.email, name: row.fullName, password: randomBytes(32).toString("base64url") });
        // Registered with GoTrue, with no row in the user list: an orphan only IT can remove.
        if (!made.ok) throw new RowRefused(made.code === "email_exists" ? "authOrphan" : "authFailed", undefined, made.error);
        newLogin = made.id;
        await upsertProfile(tx, { id: made.id, email: row.email, name: row.fullName, role: "member" });
        loginId = made.id;
        loginOutcome = "created";
      }
      if (loginId && profile.userId !== loginId) {
        // Compare-and-set; ascend_participants_user_uq is the backstop.
        const linked = await tx
          .update(ascendParticipants)
          .set({ userId: loginId, updatedAt: new Date() })
          .where(and(eq(ascendParticipants.id, profile.id), isNull(ascendParticipants.userId)))
          .returning({ id: ascendParticipants.id });
        if (linked.length === 0) throw new RowRefused("profileHasOtherLogin");
        if (loginOutcome === "existing") loginOutcome = "linked";
      }

      // Her enrolment in this cohort. One she already has, in any status, is left as it is.
      const { rows: enrolled } = await tx.execute<{ id: string }>(sql`
        INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id, status, source, status_changed_at, status_changed_by_user_id)
        VALUES (${cohort.programmeId}::uuid, ${cohort.id}::uuid, ${profile.id}::uuid, 'active', 'import', now(), ${actor.id}::uuid)
        ON CONFLICT (cohort_id, ascend_participant_id) WHERE ascend_participant_id IS NOT NULL DO NOTHING
        RETURNING id
      `);
      const [existing] = enrolled.length
        ? []
        : await tx
            .select({ status: programmeEnrolments.status })
            .from(programmeEnrolments)
            .where(and(eq(programmeEnrolments.cohortId, cohort.id), eq(programmeEnrolments.ascendParticipantId, profile.id)))
            .limit(1);

      if (loginOutcome === "created") {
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
        entityId: profile.id,
        userId: actor.id,
        metadata: {
          line: row.line,
          cohortId: cohort.id,
          profile: found ? "matched" : "created",
          login: loginOutcome,
          enrolment: enrolled.length ? "created" : "existing",
        },
      });

      const outcome: RowOutcome =
        loginOutcome === "created"
          ? "created_login"
          : loginOutcome === "linked"
            ? "linked"
            : !found
              ? "created_profile"
              : enrolled.length
                ? "enrolled"
                : "unchanged";
      // The message says what became of her enrolment here, beside the outcome.
      const enrolment = enrolled.length
        ? t("onboarding.enrolledInCohort")
        : existing
          ? t("onboarding.error.alreadyInCohort", { status: t(`cohort.status.${existing.status}`) })
          : null;
      return report(outcome, enrolment, enrolled.length > 0);
    });
  } catch (caught) {
    const left = newLogin ? await rollbackNewAccount(deps.admin, deps.db, newLogin) : "ok";
    let err = caught;
    if (foundId && brokenUnique(caught) === "programme_enrolments_open_participant_uq") {
      // Someone opened an enrolment of hers in another cohort after the check above
      // (the enrolments grid reopening one, say): said as that check says it.
      const other = await openElsewhere(deps.db, cohort, foundId).catch(() => null);
      if (other) err = new RowRefused("otherOpenEnrolment", { cohort: other });
    }
    const email = row.email ?? "";
    const leftText =
      left === "profile_left"
        ? t("onboarding.error.profileLeftBehind", { email })
        : left === "login_left"
          ? t("users.actions.loginLeftBehind", { email })
          : null;
    if (err instanceof RowRefused) {
      const message = [t(`onboarding.error.${err.key}`, err.values), err.detail, leftText].filter(Boolean).join(" ");
      return report("error", message);
    }
    console.error(`[onboarding] line ${row.line} of an upload to cohort ${cohort.id} failed:`, err);
    return report("error", t("onboarding.error.rowFailed", { outcome: leftText ?? t("users.actions.nothingCreated") }));
  }
}

/** The cohort a file may go to: a planned or running cohort of an active tracking programme. */
async function onboardingCohort(db: Db, cohortId: string): Promise<{ id: string; programmeId: string } | null> {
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

/**
 * Check a file as onboarding would, writing nothing: why the whole file is
 * refused, or how many rows would be applied and which lines are refused.
 */
export async function checkOnboardingFile(deps: Deps, actor: Actor, csv: string): Promise<{ error: string | null; valid: number; errors: RowReport[] }> {
  const { t, tData } = await translators();
  const file = readFile(t, tData, csv);
  if (!("lines" in file)) return { error: file.error, valid: 0, errors: file.rows };
  const { valid, errors } = await checkLines(deps, actor, t, tData, file.lines);
  return { error: null, valid: valid.length, errors };
}

/** Onboard the people in `csv` into one cohort (see the header). The actor is a programme admin or super admin. */
export async function onboardParticipants(deps: Deps, actor: Actor, input: { cohortId: string; csv: string }): Promise<OnboardingResult> {
  const { t, tData } = await translators();
  const refused = (error: string | null, rows: RowReport[] = []): OnboardingResult => ({ ok: false, error, rows, counts: tally(rows) });
  if (!hasAnyRole(actor.role, ADMIN_ROLES)) return refused(t("onboarding.error.forbidden"));
  const cohort = await onboardingCohort(deps.db, input.cohortId);
  if (!cohort) return refused(t("onboarding.error.cohortNotTracking"));
  const file = readFile(t, tData, input.csv);
  if (!("lines" in file)) return refused(file.error, file.rows);

  const { valid, errors } = await checkLines(deps, actor, t, tData, file.lines);
  // One row at a time: each new login is an Auth call made while its row's transaction is open.
  const applied: RowReport[] = [];
  for (const row of valid) applied.push(await applyRow(deps, actor, cohort, row, t));
  const rows = [...errors, ...applied].sort((a, b) => a.line - b.line);
  const counts = tally(rows);

  const wrote = await recordAudit({
    action: "ascend_onboarding.bulk_import",
    entityType: "cohort",
    entityId: cohort.id,
    userId: actor.id,
    metadata: { rows: rows.length, ...counts },
  });
  if (!wrote) noteAuditDegraded("lib/programmes/onboarding");
  return { ok: counts.error === 0, error: null, rows, counts };
}
