// Foreign keys in the admin grid, shown and picked by NAME rather than by UUID.
//
// ── WHY ──────────────────────────────────────────────────────────────────────
//
// "Admin-editable no-code tables" is a hard requirement, and 18 of the grid's
// entities link to another row by UUID. Every one of those links was a free
// text box: to pair a mentor with a teacher, put a school in a zone or a term
// in a phase, an administrator had to find a UUID somewhere and paste it --
// and the grid then showed that UUID back instead of a name, so a mistyped id
// could not be spotted either. (The teachers form even said "copy the id from
// /admin/data/phases", a page that did not exist.)
//
// ── HOW ──────────────────────────────────────────────────────────────────────
//
// Nothing is declared per entity. The Drizzle table already knows which of its
// columns are foreign keys and what they point at (getTableConfig), so every
// FK field is found here; LABELS says how a row of each referenced table is
// named. The form gets a <select> of the referenced rows and still SUBMITS THE
// UUID, so validation, CSV import and export are unchanged. The grid replaces
// each FK cell with the referenced row's label.
//
// Only the FK fields the page shows or edits are looked up, and a table whose
// rows a section password guards (observation cycles) is named only for a
// viewer holding that password -- see RefContext.
//
// Takes the database as a parameter so tests/behaviour can run it on a
// rolled-back transaction. The few words added to a name -- "Grade" in a
// class's label, "(deleted account)" after a link -- are in the viewer's
// language (adminData.references).

import "server-only";
import { and, asc, eq, getTableColumns, getTableName, inArray, isNull, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { getTableConfig, type AnyPgTable, type PgColumn } from "drizzle-orm/pg-core";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { getLocale, getTranslations } from "next-intl/server";
import * as s from "@gml/db/schema";
import { INTL_LOCALE, normalizeLocale } from "@/i18n/config";
import type { GateSlug } from "@/lib/gates";
import type { Translate } from "./labels";
import { ADMIN_ENTITIES } from "./registry";
import { sharedLessons } from "./entities/outline-lessons";
import { touches } from "./rules";
import type { AdminEntity } from "./types";

type Db = NodePgDatabase<Record<string, unknown>>;

export type RefOption = { id: string; label: string };

/** What the viewer may see named. */
export type RefContext = {
  /** Whether the viewer holds an active grant for `gate` (lib/gates.ts getActiveGrant). */
  gateOpen: (gate: GateSlug) => Promise<boolean>;
};

/**
 * A select stays usable up to about this many options on a phone on a slow
 * link; past it the field falls back to a UUID box, rather than shipping an
 * unbounded list with every page. The box takes the row's id, which the grid
 * shows at the top of that row's Edit panel (and the CSV export first); it
 * does not show the current value's name.
 */
export const REF_OPTION_LIMIT = 1000;

type Join = { table: AnyPgTable; on: SQL };

type LabelSource = {
  table: AnyPgTable;
  id: PgColumn;
  /** The name, or one built from a translated message (a class: "School · Grade 3"). */
  label: SQL<string> | ((t: Translate) => SQL<string>);
  /** Other tables the label needs (a term is named by its phase too; an enrolment by teacher, programme and cohort). */
  join?: Join | Join[];
  /** Rows the picker leaves out (soft-deleted accounts). */
  hide?: SQL;
  /**
   * The rows that may be named at all; any other row is secret (a teacher's
   * unsent plan and its lessons, spec 172 AP-M): never offered, never matched
   * by a CSV cell, never named in a cell or as the edit form's current value,
   * which then shows the id. Unlike `hide`, also for a link already stored. A
   * write never sets or changes a link to one (secretLinks).
   */
  secret?: SQL;
  /**
   * Other spellings that name a row in a CSV cell, besides its label: a school's name or
   * code alone, an account's address. Used only by resolveReferenceNames.
   */
  keys?: SQL<string>[];
};

/** How a row of each referenceable table is named, keyed by SQL table name. */
const LABELS: Record<string, LabelSource> = {
  districts: { table: s.districts, id: s.districts.id, label: sql<string>`${s.districts.name}` },
  zones: { table: s.zones, id: s.zones.id, label: sql<string>`${s.zones.name}` },
  schools: {
    table: s.schools,
    id: s.schools.id,
    label: sql<string>`${s.schools.name} || ' (' || ${s.schools.code} || ')'`,
    keys: [sql<string>`${s.schools.name}`, sql<string>`${s.schools.code}`],
  },
  teachers: { table: s.teachers, id: s.teachers.id, label: sql<string>`${s.teachers.fullName}` },
  mentors: { table: s.mentors, id: s.mentors.id, label: sql<string>`${s.mentors.name}` },
  // Accounts are named by person AND address: two staff can share a name, and
  // the address is what the person signs in with.
  users: {
    table: s.users,
    id: s.users.id,
    label: sql<string>`CASE WHEN coalesce(${s.users.name}, '') = '' THEN ${s.users.email}
      ELSE ${s.users.name} || ' <' || ${s.users.email} || '>' END`,
    hide: isNull(s.users.deletedAt),
    keys: [sql<string>`${s.users.email}`],
  },
  phases: { table: s.phases, id: s.phases.id, label: sql<string>`${s.phases.label}` },
  // "Term 1" exists in every phase, so a term alone is ambiguous.
  terms: {
    table: s.terms,
    id: s.terms.id,
    label: sql<string>`${s.phases.label} || ' · ' || ${s.terms.name}`,
    join: { table: s.phases, on: eq(s.phases.id, s.terms.phaseId) },
  },
  rtt_subjects: { table: s.rttSubjects, id: s.rttSubjects.id, label: sql<string>`${s.rttSubjects.name}` },
  rtt_modules: { table: s.rttModules, id: s.rttModules.id, label: sql<string>`${s.rttModules.title}` },
  // "Webinar 1" recurs in every subject and programme: named with its date and programme (spec 172).
  rtt_sessions: {
    table: s.rttSessions,
    id: s.rttSessions.id,
    label: sql<string>`${s.rttSessions.title}
      || coalesce(' · ' || to_char(${s.rttSessions.scheduledAt} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD'), '')
      || ' · ' || ${s.programmes.code}`,
    join: { table: s.programmes, on: eq(s.programmes.id, s.rttSessions.programmeId) },
    // Its title alone still names it in a CSV (an attendance file written before the label grew).
    keys: [sql<string>`${s.rttSessions.title}`],
  },
  subjects: { table: s.subjects, id: s.subjects.id, label: sql<string>`${s.subjects.name}` },
  // Likewise "Grade 3" exists in every school. The word is the viewer's.
  classes: {
    table: s.classes,
    id: s.classes.id,
    label: (t) =>
      sqlMessage(t, "references.classLabel", { school: sql`${s.schools.name}`, grade: sql`${s.classes.grade}` }),
    join: { table: s.schools, on: eq(s.schools.id, s.classes.schoolId) },
    // The English wording as well, whatever the viewer's language: CSV templates are written in it.
    keys: [sql<string>`${s.schools.name} || ' · Grade ' || ${s.classes.grade}`],
  },
  // The rows the course-outlines and outline-lessons grids show (their rowScope).
  course_outlines: {
    table: s.courseOutlines,
    id: s.courseOutlines.id,
    label: sql<string>`${s.courseOutlines.name}`,
    secret: s.sharedOutline,
  },
  outline_lessons: {
    table: s.outlineLessons,
    id: s.outlineLessons.id,
    label: sql<string>`'#' || ${s.outlineLessons.sequence} || ' ' || ${s.outlineLessons.title}`,
    secret: sharedLessons,
  },
  resources: { table: s.resources, id: s.resources.id, label: sql<string>`${s.resources.name}` },
  observation_cycles: {
    table: s.observationCycles,
    id: s.observationCycles.id,
    label: sql<string>`${s.observationCycles.code}`,
  },
  // Teaching records (migration 0043).
  grading_scales: { table: s.gradingScales, id: s.gradingScales.id, label: sql<string>`${s.gradingScales.name}` },
  observation_rubrics: {
    table: s.observationRubrics,
    id: s.observationRubrics.id,
    label: sql<string>`${s.observationRubrics.name}`,
  },
  rubric_criteria: {
    table: s.rubricCriteria,
    id: s.rubricCriteria.id,
    label: sql<string>`${s.observationRubrics.name} || ' #' || ${s.rubricCriteria.sequence} || ' ' || ${s.rubricCriteria.title}`,
    join: { table: s.observationRubrics, on: eq(s.observationRubrics.id, s.rubricCriteria.rubricId) },
  },
  // A test is named with its date: "Unit test 1" recurs every term.
  assessments: {
    table: s.assessments,
    id: s.assessments.id,
    label: sql<string>`${s.assessments.title} || coalesce(' (' || ${s.assessments.assessedOn}::text || ')', '')`,
  },
  // A child is named with her roll number, which tells two of one name apart.
  // Only the attendance and marks grids link to one, and both are audited as
  // learner reads (SM-9).
  learners: {
    table: s.learners,
    id: s.learners.id,
    label: sql<string>`${s.learners.name} || coalesce(' #' || ${s.learners.rollNumber}, '')`,
    hide: isNull(s.learners.deletedAt),
    keys: [sql<string>`${s.learners.name}`],
  },
  // A session has no name: its date and topic.
  sessions: {
    table: s.sessions,
    id: s.sessions.id,
    label: sql<string>`${s.sessions.scheduledDate}::text || coalesce(' · ' || ${s.sessions.topic}, '')`,
  },
  // The programme spine (migration 0045). A CSV may name a programme by its code.
  programmes: {
    table: s.programmes,
    id: s.programmes.id,
    label: sql<string>`${s.programmes.name}`,
    keys: [sql<string>`${s.programmes.code}`],
  },
  // "RTT-ALL" exists once, but every programme may have an "Intake 1": named with its programme.
  cohorts: {
    table: s.cohorts,
    id: s.cohorts.id,
    label: sql<string>`${s.programmes.code} || ' · ' || ${s.cohorts.label}`,
    join: { table: s.programmes, on: eq(s.programmes.id, s.cohorts.programmeId) },
    keys: [sql<string>`${s.programmes.code} || ' · ' || ${s.cohorts.code}`],
  },
  // A person can be enrolled in several programmes and cohorts. The person is a
  // teacher or an ASCEND participant (exactly one), so neither is an inner join.
  programme_enrolments: {
    table: s.programmeEnrolments,
    id: s.programmeEnrolments.id,
    label: sql<string>`coalesce(
      (SELECT ${s.teachers.fullName} FROM ${s.teachers} WHERE ${s.teachers.id} = ${s.programmeEnrolments.teacherId}),
      (SELECT ${s.ascendParticipants.fullName} FROM ${s.ascendParticipants} WHERE ${s.ascendParticipants.id} = ${s.programmeEnrolments.ascendParticipantId})
    ) || ' · ' || ${s.programmes.code} || ' · ' || ${s.cohorts.code}`,
    join: [
      { table: s.programmes, on: eq(s.programmes.id, s.programmeEnrolments.programmeId) },
      { table: s.cohorts, on: eq(s.cohorts.id, s.programmeEnrolments.cohortId) },
    ],
  },
  // A task is named with its programme: "School improvement plan" is set in more than one. A CSV may still use the title alone.
  assignments: {
    table: s.assignments,
    id: s.assignments.id,
    label: sql<string>`${s.assignments.title} || ' · ' || ${s.programmes.code}`,
    join: { table: s.programmes, on: eq(s.programmes.id, s.assignments.programmeId) },
    keys: [sql<string>`${s.assignments.title}`],
  },
  // A rule is named with its programme: "Completion" is a likely name in every one.
  completion_rules: {
    table: s.completionRules,
    id: s.completionRules.id,
    label: sql<string>`${s.programmes.name} || ' · ' || ${s.completionRules.label}`,
    join: { table: s.programmes, on: eq(s.programmes.id, s.completionRules.programmeId) },
  },
  // Training delivery (migration 0047): a person is named with the role and
  // programme, since one person holds several, and a certification with its kind
  // and date. Revoked certifications and roles are not offered for new links.
  certifications: {
    table: s.certifications,
    id: s.certifications.id,
    label: (t) =>
      sql<string>`${personName} || ' · ' || ${named(s.certifications.kind, t, "references.certificationKind", s.CERTIFICATION_KINDS)} || ' · ' || ${s.certifications.certifiedOn}::text`,
    join: { table: s.users, on: eq(s.users.id, s.certifications.userId) },
    hide: isNull(s.certifications.revokedAt),
  },
  programme_staff: {
    table: s.programmeStaff,
    id: s.programmeStaff.id,
    label: (t) =>
      sql<string>`${personName} || ' · ' || ${named(s.programmeStaff.staffRole, t, "references.staffRole", s.STAFF_ROLES_IN_PROGRAMME)} || ' · ' || ${s.programmes.code}`,
    join: [
      { table: s.users, on: eq(s.users.id, s.programmeStaff.userId) },
      { table: s.programmes, on: eq(s.programmes.id, s.programmeStaff.programmeId) },
    ],
    hide: isNull(s.programmeStaff.revokedAt),
  },
  session_staff: {
    table: s.sessionStaff,
    id: s.sessionStaff.id,
    label: (t) =>
      sql<string>`${personName} || ' · ' || ${named(s.sessionStaff.responsibility, t, "references.staffRole", s.STAFF_ROLES_IN_PROGRAMME)} || ' · ' || ${s.rttSessions.title}`,
    join: [
      { table: s.users, on: eq(s.users.id, s.sessionStaff.userId) },
      { table: s.rttSessions, on: eq(s.rttSessions.id, s.sessionStaff.rttSessionId) },
    ],
  },
  // ASCEND (migration 0048).
  states: {
    table: s.states,
    id: s.states.id,
    label: sql<string>`${s.states.name}`,
    keys: [sql<string>`${s.states.code}`],
  },
  designations: {
    table: s.designations,
    id: s.designations.id,
    label: sql<string>`${s.designations.label}`,
    hide: eq(s.designations.active, true),
  },
  ascend_participants: {
    table: s.ascendParticipants,
    id: s.ascendParticipants.id,
    label: sql<string>`${s.ascendParticipants.fullName}`,
    hide: eq(s.ascendParticipants.active, true),
  },
};

/** A person as the account pickers name them, for a label that joins `users`. */
const personName = sql<string>`CASE WHEN coalesce(${s.users.name}, '') = '' THEN ${s.users.email} ELSE ${s.users.name} END`;

/**
 * A coded column as its name in the viewer's language, in SQL: CASE col WHEN
 * 'trainer' THEN <t(prefix.trainer)> ... ELSE col END. Roles in a picker would
 * otherwise read as codes in Hindi and Bhoti.
 */
function named(column: PgColumn, t: Translate, prefix: string, values: readonly string[]): SQL<string> {
  const whens = values.map((v) => sql`WHEN ${v} THEN ${t(`${prefix}.${v}`)}::text`);
  return sql<string>`CASE ${column} ${sql.join(whens, sql` `)} ELSE ${column}::text END`;
}

/**
 * Links Drizzle cannot show as a single-column foreign key: the composite ones
 * that keep a child inside its parent's programme (enrolments.cohort_id +
 * programme_id -> cohorts). SQL table -> form field -> SQL table it names.
 */
const COMPOSITE_LINKS: Record<string, Record<string, string>> = {
  programme_enrolments: { programmeId: "programmes", cohortId: "cohorts" },
  enrolment_phases: { enrolmentId: "programme_enrolments", programmeId: "programmes", phaseId: "phases" },
  // Training delivery: each key is half of a composite foreign key, so Drizzle sees no single-column link.
  rtt_sessions: { cohortId: "cohorts", phaseId: "phases" },
  assignments: { cohortId: "cohorts", phaseId: "phases" },
  // A rule's cohort is half of a composite key with its programme; an item's links are halves of keys with its programme.
  completion_rules: { cohortId: "cohorts" },
  completion_rule_items: {
    ruleId: "completion_rules",
    phaseId: "phases",
    assignmentId: "assignments",
    rttSessionId: "rtt_sessions",
  },
  programme_staff: { cohortId: "cohorts", certificationId: "certifications" },
  session_staff: { programmeStaffId: "programme_staff", userId: "users" },
  training_observations: {
    rttSessionId: "rtt_sessions",
    observerSessionStaffId: "session_staff",
    observedSessionStaffId: "session_staff",
  },
  // A leader's place: the school, zone and district keep one another consistent (ascend_participants_*_fk).
  ascend_participants: { schoolId: "schools", zoneId: "zones", districtId: "districts" },
};

/**
 * Every field of `entity` that is a single-column foreign key to a table this
 * module can name, mapped to that table's SQL name.
 */
export function referenceFields(entity: AdminEntity): Record<string, string> {
  const columns = Object.entries(getTableColumns(entity.table) as Record<string, unknown>);
  const out: Record<string, string> = {};
  for (const fk of getTableConfig(entity.table as never).foreignKeys) {
    const ref = fk.reference();
    if (ref.columns.length !== 1) continue;
    const key = columns.find(([, col]) => col === ref.columns[0])?.[0];
    const target = getTableName(ref.foreignTable);
    if (key && LABELS[target]) out[key] = target;
  }
  return { ...out, ...COMPOSITE_LINKS[getTableName(entity.table)] };
}

/**
 * A translated message whose arguments are SQL expressions, as one SQL string
 * concatenation: the message is formatted with a marker around each argument's
 * name and cut at the markers, so each language keeps its own word order.
 */
function sqlMessage(t: Translate, key: string, args: Record<string, SQL>): SQL<string> {
  const MARK = "\u0001";
  const marked = t(key, Object.fromEntries(Object.keys(args).map((name) => [name, `${MARK}${name}${MARK}`])));
  // Odd pieces are argument names, even pieces the message's own text.
  const pieces = marked
    .split(MARK)
    .map((piece, i) => (i % 2 ? sql`(${args[piece]!})::text` : piece ? sql`${piece}::text` : null))
    .filter((p): p is SQL => p !== null);
  return sql.join(pieces, sql` || `) as SQL<string>;
}

/** The SQL naming a row of `src`, in the viewer's language where it has words. */
function labelOf(src: LabelSource, t: Translate): SQL<string> {
  return typeof src.label === "function" ? src.label(t) : src.label;
}

/** `q` with the tables the label needs joined in. */
function joined<Q>(q: Q, src: LabelSource): Q {
  type Joinable = { innerJoin: (table: never, on: SQL) => Joinable };
  return [src.join ?? []].flat().reduce((acc, j) => acc.innerJoin(j.table as never, j.on), q as unknown as Joinable) as unknown as Q;
}

/**
 * Fields whose change judges a stored secret link again, as if it were set
 * anew: SQL table -> link field -> those fields. A session's lesson is read by
 * the session's teacher (teaching/sessions/[id]), so a session on a lesson of
 * a teacher's unsent plan is not given to another teacher (spec 172, security
 * review gate 9, rowscope#1). The refusal is the link's own: to the writer the
 * lesson does not exist, which the grid's cell, showing its id and no name,
 * already says. Cleared in the same write, the link no longer stands in the way.
 */
const SECRET_LINK_FOLLOWS: Record<string, Record<string, string[]>> = {
  sessions: { outlineLessonId: ["teacherId"] },
};

/**
 * The link fields a write sets or changes to a secret row (LabelSource.secret):
 * for the writer it does not exist, so the link is refused as one to a missing
 * row, before anything is written into a teacher's unsent plan or learnt from
 * it (a duplicate lesson number would say which lessons it has). A link stored
 * earlier is not judged, so an unrelated edit still saves -- unless the write
 * changes a field the link follows (SECRET_LINK_FOLLOWS). `memo` as for
 * AdminEntity.validate.
 */
export async function secretLinks(
  db: Db,
  entity: AdminEntity,
  row: Record<string, unknown>,
  before: Record<string, unknown> | undefined,
  memo?: Map<string, unknown>,
): Promise<string[]> {
  const out: string[] = [];
  const follows = SECRET_LINK_FOLLOWS[getTableName(entity.table)] ?? {};
  for (const [field, target] of Object.entries(referenceFields(entity))) {
    const src = LABELS[target]!;
    // A write that leaves the link out keeps the stored one.
    const id = field in row ? row[field] : before?.[field];
    if (!src.secret || typeof id !== "string" || !id || !touches([field, ...(follows[field] ?? [])], row, before)) continue;
    const key = `named-row:${target}:${id.toLowerCase()}`;
    if (!memo?.has(key)) {
      const [found] = await db.select({ id: src.id }).from(src.table as never).where(and(eq(src.id, id), src.secret)).limit(1);
      memo?.set(key, Boolean(found));
      if (!found) out.push(field);
    } else if (!memo.get(key)) {
      out.push(field);
    }
  }
  return out;
}

/** The rows of `src` matching `where`, named; never a secret one (LabelSource.secret). */
function labelQuery(db: Db, src: LabelSource, t: Translate, where?: SQL) {
  return joined(db.select({ id: src.id, label: labelOf(src, t) }).from(src.table as never).$dynamic(), src).where(
    and(where, src.secret),
  );
}

/**
 * The rows a field's picker (and a CSV cell's name) leaves out: hidden ones,
 * accounts of other roles than the link is for, other programmes' phases for a
 * field that is RTT's alone.
 */
function pickFilters(entity: AdminEntity, field: string, target: string, src: LabelSource): SQL[] {
  const meta = entity.fields?.[field];
  const roles = target === "users" ? meta?.userRoles : undefined;
  return [
    src.hide,
    roles?.length ? inArray(s.users.role, roles) : undefined,
    target === "phases" && meta?.rttOnly ? eq(s.phases.programmeId, s.RTT_PROGRAMME_ID) : undefined,
  ].filter((f): f is SQL => Boolean(f));
}

/** getTranslations("adminData"), as the helpers here take it. */
async function translator(): Promise<Translate> {
  return (await getTranslations("adminData")) as unknown as Translate;
}

/** The section gate guarding a table's rows: the gate of the entity that administers it. */
function gateOfTable(target: string): GateSlug | undefined {
  return Object.values(ADMIN_ENTITIES).find((e) => e.gate && getTableName(e.table) === target)?.gate;
}

/**
 * The FK fields this page may name: those it shows or edits, and among them
 * only links into a gated table the viewer holds the password for.
 *
 * Every FK was looked up. rtt-attendance.markedByUserId is neither a column
 * nor a form field, and its picker -- up to 1,000 accounts' names and
 * addresses -- was queried and handed to the client form on every page load
 * for nothing. And observation cycles are named by code, so the UNgated
 * sessions grid listed every cycle's code, in its picker and its cells, to a
 * programme_admin who had never unlocked Observation. Such a field keeps its
 * id box and its cells their ids.
 */
async function visibleReferenceFields(entity: AdminEntity, ctx: RefContext): Promise<Record<string, string>> {
  const shown = new Set([...entity.formFields, ...entity.displayColumns.map((c) => c.key)]);
  const open = new Map<GateSlug, boolean>();
  const out: Record<string, string> = {};
  for (const [field, target] of Object.entries(referenceFields(entity))) {
    if (!shown.has(field)) continue;
    const gate = gateOfTable(target);
    // A grid behind the same gate has already required it (page.tsx).
    if (gate && gate !== entity.gate) {
      if (!open.has(gate)) open.set(gate, await ctx.gateOpen(gate));
      if (!open.get(gate)) continue;
    }
    out[field] = target;
  }
  return out;
}

/**
 * The picker options for each FK field of `entity` the page may name: every
 * referenceable row, named, in name order. A field whose target has more than
 * REF_OPTION_LIMIT rows maps to null, and the form keeps a UUID box for it.
 */
export async function referenceOptions(
  db: Db,
  entity: AdminEntity,
  ctx: RefContext,
): Promise<Record<string, RefOption[] | null>> {
  const out: Record<string, RefOption[] | null> = {};
  const fields = Object.entries(await visibleReferenceFields(entity, ctx));
  const t = fields.length ? await translator() : null;
  for (const [field, target] of fields) {
    const src = LABELS[target]!;
    // An account picker can be narrowed to the roles that make sense for the
    // link (an observation cycle's observer is an observer account).
    const filters = pickFilters(entity, field, target, src);
    const rows = (await labelQuery(db, src, t!, and(...filters))
      .orderBy(asc(labelOf(src, t!)))
      .limit(REF_OPTION_LIMIT + 1)) as Array<{ id: unknown; label: unknown }>;
    out[field] =
      rows.length > REF_OPTION_LIMIT
        ? null
        : rows.map((r) => ({ id: String(r.id), label: String(r.label ?? r.id) }));
  }
  return out;
}

/**
 * The edit form's pickers, with each field's CURRENT value among the options.
 *
 * An account picker lists only the roles the link is for and hides deleted
 * accounts, so a teacher record whose login had since been made a mentor (or
 * deleted) rendered its select with nothing selected. A browser then submits
 * the first option, "— none —", and the edit turned it into NULL: correcting
 * the teacher's phone number silently unlinked her login, and her cycles and
 * pairings with it. The current value is always offered, and says why it
 * would not otherwise be (adminData.references, in the viewer's language).
 */
export async function withCurrentValues(
  db: Db,
  entity: AdminEntity,
  options: Record<string, RefOption[] | null>,
  row: Record<string, unknown>,
): Promise<Record<string, RefOption[] | null>> {
  const fields = referenceFields(entity);
  const out = { ...options };
  let t: Translate | null = null;
  for (const [field, list] of Object.entries(options)) {
    const id = row[field];
    if (!Array.isArray(list) || typeof id !== "string" || !id || list.some((o) => o.id === id)) continue;
    t ??= await translator();
    const src = LABELS[fields[field]!]!;
    const [named] = (await labelQuery(db, src, t, eq(src.id, id)).limit(1)) as Array<{ label: unknown }>;
    const label = String(named?.label ?? id);
    let shown = t("references.currentValue", { label });
    if (fields[field] === "users") {
      const [account] = await db
        .select({ role: s.users.role, deletedAt: s.users.deletedAt })
        .from(s.users)
        .where(eq(s.users.id, id))
        .limit(1);
      const roles = entity.fields?.[field]?.userRoles;
      if (account?.deletedAt) shown = t("references.deletedAccount", { label });
      else if (account && roles?.length && !roles.includes(account.role as never)) {
        // "a mentor or teacher account": the roles listed as the language lists alternatives.
        const alternatives = new Intl.ListFormat(INTL_LOCALE[normalizeLocale(await getLocale())], { type: "disjunction" });
        const nouns = roles.map((r) => t!(`references.roleNoun.${r}`));
        shown = t("references.wrongRole", { label, roles: alternatives.format(nouns) });
      }
    }
    out[field] = [{ id, label: shown }, ...list];
  }
  return out;
}

/**
 * The label of every FK value in `rows` the page may name, per field:
 * `{ schoolId: { <uuid>: "GPS Chuchot (GPS-CHU)" } }`. One query per
 * referenced table, for the ids on this page only.
 */
export async function referenceLabels(
  db: Db,
  entity: AdminEntity,
  rows: Array<Record<string, unknown>>,
  ctx: RefContext,
): Promise<Record<string, Record<string, string>>> {
  const fields = await visibleReferenceFields(entity, ctx);
  const out: Record<string, Record<string, string>> = {};
  const idsByTarget = new Map<string, Set<string>>();
  for (const [field, target] of Object.entries(fields)) {
    for (const r of rows) {
      const v = r[field];
      if (typeof v === "string" && v) {
        if (!idsByTarget.has(target)) idsByTarget.set(target, new Set());
        idsByTarget.get(target)!.add(v);
      }
    }
  }
  const labelsByTarget = new Map<string, Map<string, string>>();
  const t = idsByTarget.size ? await translator() : null;
  for (const [target, ids] of idsByTarget) {
    const src = LABELS[target]!;
    const found = (await labelQuery(db, src, t!, inArray(src.id, [...ids]))) as Array<{
      id: unknown;
      label: unknown;
    }>;
    labelsByTarget.set(target, new Map(found.map((r) => [String(r.id), String(r.label ?? r.id)])));
  }
  for (const [field, target] of Object.entries(fields)) {
    out[field] = Object.fromEntries(labelsByTarget.get(target) ?? []);
  }
  return out;
}


// ── Naming a record in a CSV cell ──────────────────────────────────────────

/**
 * A name as compared in JavaScript: trimmed, each run of whitespace
 * (JavaScript's \s) one space, case-folded by toLowerCase. nameKeySql takes
 * the same whitespace in SQL, but its case-folding is Postgres' lower(), which
 * differs on a few capitals (İ, a word-final Σ; in a C-locale database every
 * capital outside ASCII). A match decided in SQL therefore folds both of its
 * sides with nameKeySql, never this on one side and that on the other. Where
 * rows read with nameKeySql are then compared with this (resolveReferenceNames,
 * the grid CSV's duplicate check), both folds have to agree, so such a capital
 * can make a name be missed, never matched by one fold alone.
 */
export function nameKey(v: string): string {
  return v.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * What nameKey takes as whitespace, spelled out for Postgres: exactly
 * JavaScript's \s, the set trim() strips. Postgres' own \s and [[:space:]]
 * follow the database's locale and differ by platform (glibc and musl leave
 * out the no-break spaces U+00A0, U+2007, U+202F and U+FEFF, musl U+1680 too
 * and adds U+0085, the C locale has ASCII alone), so a name pasted with a
 * no-break space never matched its stored self (spec 172 security review,
 * onboarding#0).
 * tests/behaviour/ascend-onboarding.test.ts compares every code point.
 */
const NAME_SPACES = String.raw`[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+`;

/**
 * A name as compared in SQL: each run of NAME_SPACES one space, the ends
 * trimmed after that (so a leading or trailing no-break space goes too),
 * case-folded by lower(). Onboarding (lib/programmes/onboarding.ts) and the
 * roster match of an account request (lib/approvals/account-requests.ts) fold
 * both the stored name and the one asked about with it, so the same text
 * always matches itself. No index is built on this expression.
 */
export const nameKeySql = (e: SQLWrapper): SQL<string> => sql<string>`lower(btrim(regexp_replace((${e})::text, ${NAME_SPACES}, ' ', 'g'), ' '))`;
/** resolveReferenceNames' name for it. */
const folded = nameKeySql;

/** Names looked up per query: a bind parameter each, well under Postgres' 65,535. */
const NAME_LOOKUP_CHUNK = 10_000;

/** How many candidates an "ambiguous" message lists. */
const NAME_CANDIDATES_SHOWN = 4;

export type NameMatch =
  | { kind: "found"; id: string }
  | { kind: "none" }
  | { kind: "many"; total: number; candidates: Array<{ id: string; label: string }> };

export type NameResolution = {
  /** The link fields of this entity the viewer may name (a gated target is left out), mapped to the SQL table they point at. */
  fields: Record<string, string>;
  /** What `value` names in `field`: one record, none, or several. */
  match: (field: string, value: string) => NameMatch;
};

/**
 * Resolve the names in an import file to ids.
 *
 * A link in a CSV (a zone's districtId, a student's classId) takes the name the
 * form's drop-down shows for the record (LABELS, and for a few tables a second
 * spelling such as a school's code), in any case and spacing, as well as the
 * id from an export. `wanted` maps each link field to the distinct cell values
 * that are not ids; one query per field looks up only those.
 *
 * Two rules keep this from widening what a viewer can learn. A field that
 * visibleReferenceFields leaves out (a link into a gated table the viewer has
 * not unlocked: an observation cycle's code) is not resolved at all, so its
 * cells stay ids. And an ambiguous name is never guessed: it is reported with
 * its candidates, so the operator picks by id.
 */
export async function resolveReferenceNames(
  db: Db,
  entity: AdminEntity,
  ctx: RefContext,
  wanted: Record<string, Iterable<string>>,
): Promise<NameResolution> {
  const fields = await visibleReferenceFields(entity, ctx);
  const t = Object.keys(wanted).length ? await translator() : null;
  const table = new Map<string, Map<string, Map<string, string>>>(); // field -> key -> id -> label

  for (const [field, values] of Object.entries(wanted)) {
    const target = fields[field];
    if (!target) continue;
    const keys = [...new Set([...values].map(nameKey).filter(Boolean))];
    if (!keys.length) continue;
    const src = LABELS[target]!;
    const exprs = [labelOf(src, t!), ...(src.keys ?? [])];
    const byKey = new Map<string, Map<string, string>>();
    for (let start = 0; start < keys.length; start += NAME_LOOKUP_CHUNK) {
      const chunk = keys.slice(start, start + NAME_LOOKUP_CHUNK);
      const columns = {
        id: src.id,
        ...Object.fromEntries(exprs.map((e, i) => [`k${i}`, e])),
      };
      const base = joined(db.select(columns as never).from(src.table as never).$dynamic(), src);
      const filters = [...pickFilters(entity, field, target, src), src.secret, or(...exprs.map((e) => inArray(folded(e), chunk)))].filter(
        (f): f is SQL => Boolean(f),
      );
      const rows = (await base.where(and(...filters))) as unknown as Array<Record<string, unknown>>;
      for (const r of rows) {
        const id = String(r.id);
        const label = String(r.k0 ?? id);
        for (let i = 0; i < exprs.length; i++) {
          const k = nameKey(String(r[`k${i}`] ?? ""));
          if (!k || !chunk.includes(k)) continue;
          if (!byKey.has(k)) byKey.set(k, new Map());
          byKey.get(k)!.set(id, label);
        }
      }
    }
    table.set(field, byKey);
  }

  return {
    fields,
    match(field, value) {
      const hits = [...(table.get(field)?.get(nameKey(value)) ?? new Map<string, string>()).entries()];
      if (hits.length === 0) return { kind: "none" };
      if (hits.length === 1) return { kind: "found", id: hits[0]![0] };
      return {
        kind: "many",
        total: hits.length,
        candidates: hits.slice(0, NAME_CANDIDATES_SHOWN).map(([id, label]) => ({ id, label })),
      };
    },
  };
}

/**
 * The link fields of an entity's import file that a viewer may write as a name
 * (the import panel lists them): the form's link fields, minus links into a
 * gated table the viewer has not unlocked.
 */
export async function importLinkFields(entity: AdminEntity, ctx: RefContext): Promise<string[]> {
  const visible = await visibleReferenceFields(entity, ctx);
  return entity.formFields.filter((f) => f in visible);
}
