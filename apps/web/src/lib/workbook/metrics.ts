// The workbook's progress figures and the self-described style summary (spec 174;
// plan E7), for programme_admin and super_admin: the page and the export check
// the role. Pure reads; db is a parameter so the behaviour suite runs this.
//
// The unit is one enrolment x one activity released to its cohort. Withdrawn
// enrolments are beside the figures, never inside; an ended one counts what had
// opened by its last day. A stopped activity counts only for people who had
// done it or wait for a decision (D-10, D-16). Nothing here scores or ranks.

import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { ASCEND_PROGRAMME_ID } from "@gml/db/schema";
import { isQuestion, type Activity, type Answers, type Text } from "@gml/shared/workbook";
import { istDayRange, toIstDate } from "@/admin/dates";
import { isUuid } from "@/lib/ids";
import { notWithdrawnSince } from "@/lib/mel/consent-rule";
import { forReader } from "../programmes/submission";
import type { Db } from "../visibility";
import { definitionsOf } from "./access";
import { paperDone } from "./paper";
import { reviewSays } from "./review";
import { reportStateOf, type ReportState } from "./state";

export const REPORT_STATES: readonly ReportState[] = ["exempt", "completed", "pending_review", "changes_requested", "rejected", "started", "scheduled", "not_started"];

// ── filters ─────────────────────────────────────────────────────────────────

const FILTERS = { cohort: "cohortId", module: "moduleId", district: "districtId", zone: "zoneId" } as const;
export type ProgressFilter = Record<(typeof FILTERS)[keyof typeof FILTERS], string | null>;

/** `ok` is false for a value that is not an id or is repeated: the export refuses it, the page leaves it out. */
export function progressFilter(raw: Record<string, string | string[] | undefined>): { ok: boolean; filter: ProgressFilter } {
  let ok = true;
  const filter = { cohortId: null, moduleId: null, districtId: null, zoneId: null } as ProgressFilter;
  for (const [param, key] of Object.entries(FILTERS)) {
    const v = raw[param];
    if (v === undefined || v === "") continue;
    if (isUuid(v)) filter[key] = v.toLowerCase();
    else ok = false;
  }
  return { ok, filter };
}

export function filterQuery(f: ProgressFilter): URLSearchParams {
  const q = new URLSearchParams();
  for (const [param, key] of Object.entries(FILTERS)) if (f[key]) q.set(param, f[key]!);
  return q;
}

/** The enrolments a filter picks: ASCEND's, with the participant's own district and zone. */
function who(f: ProgressFilter): SQL {
  const where: SQL[] = [sql`e.programme_id = ${ASCEND_PROGRAMME_ID}`];
  if (f.cohortId) where.push(sql`e.cohort_id = ${f.cohortId}`);
  if (f.districtId) where.push(sql`p.district_id = ${f.districtId}`);
  if (f.zoneId) where.push(sql`p.zone_id = ${f.zoneId}`);
  return sql.join(where, sql` AND `);
}

// ── one row for each enrolment and activity ─────────────────────────────────

export type ProgressRow = {
  enrolmentId: string;
  participantId: string;
  name: string;
  cohortId: string;
  cohort: string;
  district: string | null;
  zone: string | null;
  enrolmentStatus: string;
  moduleId: string;
  moduleCode: string;
  moduleTitle: Text;
  activityId: string;
  activityCode: string;
  title: Text;
  reviewed?: string[];
  /** The version of her own work where she has any, else the release's. */
  versionNo: number;
  required: boolean;
  policy: string;
  dueOn: string | null;
  state: ReportState;
  /** The release has opened. */
  opened: boolean;
  /** When the finished work was confirmed on paper, while that is the way it is done; a day in India. */
  paperOn: string | null;
  /** What a trainer recorded about her latest sent work, or about a tick or paper completion. */
  review: "reviewed" | "acknowledged" | null;
  /** Opened, not stopped, and her enrolment active or paused. */
  available: boolean;
  /** Something was handed in. */
  sent: boolean;
  approved: boolean;
  /** Past its due date in India, for an active enrolment that has not handed in. */
  overdue: boolean;
  submittedOn: string | null;
  /** The latest attempt handed in: its page shows the answers. Null too when her consent no longer stands (`noConsent`). */
  submissionId: string | null;
  noConsent: boolean;
  exemptReason: string | null;
};

type Raw = Record<string, unknown>;
const toDate = (v: unknown): Date | null => (v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v)));

export async function progressRows(db: Db, f: ProgressFilter, now = new Date(), only: { enrolmentId?: string; keepStopped?: boolean } = {}): Promise<ProgressRow[]> {
  const found = (await db.transaction(async (tx) => {
    // Postgres would compile this query first: 5 of its 12 seconds with 5,000 people.
    await tx.execute(sql`SET LOCAL jit = off`);
    return tx.execute(sql`
      SELECT e.id AS enrolment_id, p.id AS participant_id, p.full_name AS name, c.id AS cohort_id, c.label AS cohort,
             d.name AS district, z.name AS zone, e.status AS enrolment_status,
             m.id AS module_id, m.code AS module_code, m.content AS module_content, a.id AS activity_id, a.code AS activity_code,
             r.required, r.done_policy, r.opens_at, r.due_on::text AS due_on, r.stopped_at, r.version_id,
             v.version_no, g.started_at, g.done_at, g.exempt_at, g.exempt_reason,
             s.id AS sent_id, s.status AS sent_status, s.submitted_at, s.decided_at,
             EXISTS (SELECT 1 FROM assignment_submissions x WHERE x.assignment_id = r.assignment_id AND x.enrolment_id = e.id) AS has_attempt,
             ok.participant_id IS NOT NULL AS consents,
             -- A review without words is an acknowledgement when nothing of the attempt can be read: only then are the answers needed.
             w.kind AS review_kind, w.comment AS review_comment, s.activity_version_id AS sent_version_id,
             CASE WHEN w.kind = 'reviewed' AND w.comment IS NULL THEN s.answers END AS reviewed_answers
        FROM programme_enrolments e
        JOIN ascend_participants p ON p.id = e.ascend_participant_id
        JOIN cohorts c ON c.id = e.cohort_id
        LEFT JOIN districts d ON d.id = p.district_id
        LEFT JOIN zones z ON z.id = p.zone_id
        -- Once for all: asked for every row, it reads the table of consents again for each activity of each person.
        LEFT JOIN (SELECT DISTINCT k.participant_id FROM consent_documents k
                    WHERE (k.programme_id = ${ASCEND_PROGRAMME_ID} OR k.programme_id IS NULL)
                      AND k.status IN ('received', 'verified') AND ${notWithdrawnSince("k")}) ok ON ok.participant_id = p.id
        JOIN workbook_releases r ON r.cohort_id = e.cohort_id
        JOIN workbook_activities a ON a.id = r.activity_id
        JOIN workbook_modules m ON m.id = a.module_id
        LEFT JOIN workbook_progress g ON g.enrolment_id = e.id AND g.activity_id = a.id
        LEFT JOIN LATERAL (SELECT id, status, submitted_at, decided_at, activity_version_id, answers FROM assignment_submissions
                            WHERE assignment_id = r.assignment_id AND enrolment_id = e.id AND status <> 'draft'
                            ORDER BY attempt DESC LIMIT 1) s ON true
        JOIN workbook_activity_versions v ON v.id = coalesce(g.version_id, s.activity_version_id, r.version_id)
        LEFT JOIN workbook_reviews w ON w.enrolment_id = e.id AND w.activity_id = a.id AND w.submission_id IS NOT DISTINCT FROM s.id
       WHERE ${who(f)} AND e.status <> 'withdrawn'
         ${f.moduleId ? sql`AND m.id = ${f.moduleId}` : sql``}
         ${only.enrolmentId ? sql`AND e.id = ${only.enrolmentId}` : sql``}
         AND (e.status IN ('active', 'paused') OR e.ended_on IS NULL OR (r.opens_at AT TIME ZONE 'Asia/Kolkata')::date <= e.ended_on)
       ORDER BY c.label, p.full_name, e.id, m.position, m.code, r.position, a.code`);
  })).rows as Raw[];
  const silent = (r: Raw) => r.reviewed_answers !== null && r.reviewed_answers !== undefined;
  const definitions = await definitionsOf(db, found.flatMap((r) => [r.version_id as string, ...(silent(r) ? [r.sent_version_id as string] : [])]), { skipUnreadable: true });
  const today = toIstDate(now);
  return found.flatMap((r): ProgressRow[] => {
    const policy = r.done_policy as string;
    const opensAt = toDate(r.opens_at)!;
    const opened = opensAt <= now;
    const sentStatus = (r.sent_status as string | null) ?? null;
    const paperAt = paperDone({ exemptAt: toDate(r.exempt_at), exemptReason: r.exempt_reason as string | null });
    const state = reportStateOf({
      policy,
      exemptAt: paperAt ? null : toDate(r.exempt_at),
      paperAt,
      opened,
      started: Boolean(r.started_at) || Boolean(r.has_attempt),
      confirmedAt: toDate(r.done_at),
      sent: sentStatus ? { status: sentStatus, submittedAt: toDate(r.submitted_at), decidedAt: toDate(r.decided_at) } : null,
    });
    const stopped = Boolean(r.stopped_at);
    if (stopped && state !== "completed" && state !== "pending_review" && !only.keepStopped) return [];
    const digital = policy === "confirm" ? Boolean(r.done_at) : policy === "submit" ? Boolean(sentStatus) : sentStatus === "approved";
    const status = r.enrolment_status as string;
    const available = opened && !stopped && (status === "active" || status === "paused");
    const dueOn = (r.due_on as string | null) ?? null;
    const def = definitions.get(r.version_id as string);
    const answered = silent(r) ? definitions.get(r.sent_version_id as string) : undefined;
    const readable = !silent(r) || Boolean(answered && def && forReader(answered, def, r.reviewed_answers as Answers).readable);
    // An acknowledgement of a paper completion that was taken back says nothing any more.
    const review = r.review_kind && (r.sent_id || state === "completed") ? reviewSays({ kind: r.review_kind as string, comment: r.review_comment as string | null }, readable) : null;
    const submittedAt = toDate(r.submitted_at);
    return [
      {
        enrolmentId: r.enrolment_id as string,
        participantId: r.participant_id as string,
        name: r.name as string,
        cohortId: r.cohort_id as string,
        cohort: r.cohort as string,
        district: (r.district as string | null) ?? null,
        zone: (r.zone as string | null) ?? null,
        enrolmentStatus: status,
        moduleId: r.module_id as string,
        moduleCode: r.module_code as string,
        moduleTitle: (r.module_content as { title: Text }).title,
        activityId: r.activity_id as string,
        activityCode: r.activity_code as string,
        title: def?.title ?? { en: r.activity_code as string },
        reviewed: def?.reviewed,
        versionNo: Number(r.version_no),
        required: r.required as boolean,
        policy,
        dueOn,
        state,
        opened,
        paperOn: paperAt && !digital ? toIstDate(paperAt) : null,
        review,
        available,
        sent: Boolean(sentStatus),
        approved: sentStatus === "approved",
        overdue: available && status === "active" && dueOn !== null && dueOn < today && (state === "not_started" || state === "started"),
        submittedOn: submittedAt ? toIstDate(submittedAt) : null,
        submissionId: r.consents ? ((r.sent_id as string | null) ?? null) : null,
        noConsent: Boolean(r.sent_id) && !r.consents,
        exemptReason: paperAt ? null : ((r.exempt_reason as string | null) ?? null),
      },
    ];
  });
}

// ── figures ─────────────────────────────────────────────────────────────────

export type Fraction = { n: number; of: number };
export type Figures = {
  assigned: number;
  states: Record<ReportState, number>;
  availableNow: number;
  submitted: Fraction;
  approved: Fraction;
  completed: Fraction;
  overdue: Fraction;
};

/** Assigned: a required task that has opened to her, without exemptions. The one rule, for every table and file. */
const isReleased = (r: ProgressRow) => r.required && r.opened;
const isAssigned = (r: ProgressRow) => isReleased(r) && r.state !== "exempt";

export function figures(rows: ProgressRow[]): Figures {
  const count = (list: ProgressRow[], test: (r: ProgressRow) => unknown): Fraction => ({ n: list.filter(test).length, of: list.length });
  const states = Object.fromEntries(REPORT_STATES.map((s) => [s, rows.filter((r) => r.state === s).length])) as Record<ReportState, number>;
  const expected = rows.filter(isAssigned);
  const handIn = expected.filter((r) => r.policy !== "confirm");
  return {
    assigned: expected.length,
    states,
    availableNow: rows.filter((r) => r.available).length,
    submitted: count(handIn, (r) => r.sent),
    approved: count(handIn.filter((r) => r.policy === "approve" && r.sent), (r) => r.approved),
    completed: count(expected, (r) => r.state === "completed"),
    overdue: count(rows.filter((r) => r.available && r.dueOn), (r) => r.overdue),
  };
}

function groups<T>(list: T[], key: (x: T) => string): T[][] {
  const out = new Map<string, T[]>();
  for (const x of list) {
    const k = key(x);
    const group = out.get(k);
    if (group) group.push(x);
    else out.set(k, [x]);
  }
  return [...out.values()];
}

const byCode = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

export function summarise(rows: ProgressRow[]) {
  return {
    total: figures(rows),
    enrolments: new Set(rows.map((r) => r.enrolmentId)).size,
    people: new Set(rows.map((r) => r.participantId)).size,
    activities: groups(rows, (r) => r.activityId)
      .map((list) => ({ ...list[0]!, figures: figures(list) }))
      .sort((a, b) => byCode(a.moduleCode, b.moduleCode) || byCode(a.activityCode, b.activityCode)),
    // Completed: every required, non-exempt activity of hers is Completed. An enrolment with none is not counted.
    modules: groups(rows, (r) => r.moduleId)
      .map((list) => {
        const mine = groups(list.filter((r) => r.required && r.state !== "exempt"), (r) => r.enrolmentId);
        return { moduleId: list[0]!.moduleId, code: list[0]!.moduleCode, title: list[0]!.moduleTitle, of: mine.length, completed: mine.filter((e) => e.every((r) => r.state === "completed")).length };
      })
      .sort((a, b) => byCode(a.code, b.code)),
  };
}

/** Enrolments beside the table: withdrawn (never inside it) and completed (inside it). */
export async function enrolmentCounts(db: Db, f: ProgressFilter): Promise<{ withdrawn: number; completed: number }> {
  const { rows } = await db.execute(sql`
    SELECT count(*) FILTER (WHERE e.status = 'withdrawn')::int AS withdrawn, count(*) FILTER (WHERE e.status = 'completed')::int AS completed
      FROM programme_enrolments e JOIN ascend_participants p ON p.id = e.ascend_participant_id
     WHERE ${who(f)}`);
  return rows[0] as { withdrawn: number; completed: number };
}

// ── one set of numbers: per person, cohort, module and in total ─────────────

export const COUNTS = ["planned", "released", "assigned", "doneDigital", "donePaper", "exempt", "outstanding", "reviewed", "acknowledged", "reviewable"] as const;
export type Counted = Record<(typeof COUNTS)[number], number>;

/** One person and one task of the programme that is planned for her cohort, released or not. */
type Unit = { enrolmentId: string; name: string; cohortId: string; cohort: string; moduleId: string; moduleCode: string; moduleTitle: Text; row?: ProgressRow; reviewable: boolean };

/** Something a reviewer may read: a question or an upload. A task of ticks and private notes can only be acknowledged. */
const canBeReviewed = (def: Activity | undefined) => Boolean(def?.parts.some((p) => p.blocks.some((b) => b.type === "upload" || isQuestion(b))));

function tally(units: Unit[]): Counted {
  const n = (test: (u: Unit) => unknown) => units.filter(test).length;
  const assigned = (test: (r: ProgressRow) => unknown) => n((u) => u.row && isAssigned(u.row) && test(u.row));
  return {
    planned: units.length,
    released: n((u) => u.row && isReleased(u.row)),
    assigned: assigned(() => true),
    doneDigital: assigned((r) => r.state === "completed" && !r.paperOn),
    donePaper: assigned((r) => r.state === "completed" && r.paperOn),
    exempt: n((u) => u.row && isReleased(u.row) && u.row.state === "exempt"),
    outstanding: assigned((r) => r.state !== "completed"),
    reviewed: assigned((r) => r.review === "reviewed"),
    acknowledged: assigned((r) => r.review === "acknowledged"),
    reviewable: n((u) => u.reviewable),
  };
}

/**
 * The numbers of the progress page, its file and the trainers' table. Planned: every required task of the programme's
 * modules that is released to her cohort, or published and not archived while it is not. Films are optional and never
 * count. Attendance is not read here: it never makes anything done.
 */
export async function progressCounts(db: Db, f: ProgressFilter, rows?: ProgressRow[]) {
  const [listed, planned] = await Promise.all([
    rows ?? progressRows(db, f),
    db.execute(sql`
      SELECT e.id AS enrolment_id, p.full_name AS name, c.id AS cohort_id, c.label AS cohort, m.id AS module_id, m.code AS module_code,
             m.content AS module_content, a.id AS activity_id, coalesce(r.version_id, latest.id) AS version_id
        FROM programme_enrolments e
        JOIN ascend_participants p ON p.id = e.ascend_participant_id
        JOIN cohorts c ON c.id = e.cohort_id
        CROSS JOIN workbook_activities a
        JOIN workbook_modules m ON m.id = a.module_id
        LEFT JOIN workbook_releases r ON r.cohort_id = e.cohort_id AND r.activity_id = a.id
        LEFT JOIN LATERAL (SELECT id FROM workbook_activity_versions WHERE activity_id = a.id AND published_at IS NOT NULL
                            ORDER BY version_no DESC LIMIT 1) latest ON r.id IS NULL
       WHERE ${who(f)} AND e.status <> 'withdrawn' AND a.programme_id = ${ASCEND_PROGRAMME_ID}
         ${f.moduleId ? sql`AND m.id = ${f.moduleId}` : sql``}
         AND CASE WHEN r.id IS NULL THEN a.required AND a.archived_at IS NULL AND m.archived_at IS NULL AND latest.id IS NOT NULL ELSE r.required END
       ORDER BY c.label, p.full_name, e.id, m.position, m.code`),
  ]);
  const found = planned.rows as Raw[];
  const definitions = await definitionsOf(db, found.map((r) => r.version_id as string), { skipUnreadable: true });
  const mine = new Map(listed.map((r) => [`${r.enrolmentId}:${r.activityId}`, r]));
  const units: Unit[] = found.map((r) => ({
    enrolmentId: r.enrolment_id as string,
    name: r.name as string,
    cohortId: r.cohort_id as string,
    cohort: r.cohort as string,
    moduleId: r.module_id as string,
    moduleCode: r.module_code as string,
    moduleTitle: (r.module_content as { title: Text }).title,
    row: mine.get(`${r.enrolment_id}:${r.activity_id}`),
    reviewable: canBeReviewed(definitions.get(r.version_id as string)),
  }));
  return {
    people: groups(units, (u) => u.enrolmentId).map((l) => ({ enrolmentId: l[0]!.enrolmentId, name: l[0]!.name, cohortId: l[0]!.cohortId, cohort: l[0]!.cohort, figures: tally(l) })),
    cohorts: groups(units, (u) => u.cohortId).map((l) => ({ cohortId: l[0]!.cohortId, cohort: l[0]!.cohort, figures: tally(l) })),
    modules: groups(units, (u) => u.moduleId)
      .map((l) => ({ moduleId: l[0]!.moduleId, code: l[0]!.moduleCode, title: l[0]!.moduleTitle, figures: tally(l) }))
      .sort((a, b) => byCode(a.code, b.code)),
    total: tally(units),
  };
}

// ── what people said about themselves ───────────────────────────────────────

/** Nothing is shown about fewer people than this. */
export const MIN_GROUP = 5;

export type StyleQuestion = {
  versionNo: number;
  blockId: string;
  label: Text;
  reviewed?: string[];
  /** `count` null: not shown. */
  options: { id: string; label: Text; count: number | null }[];
  /** A count of 5 or more is hidden too, so the hidden ones cannot be called "fewer than 5". */
  withheld: boolean;
};
export type StyleSummary = {
  status: "no_release" | "no_due_date" | "not_yet" | "due_changed" | "withdrawal" | "ok";
  dueOn: string | null;
  questions: StyleQuestion[];
};

/** The counts to show. One small count alone would give itself away, so the next smallest goes with it. */
function suppressed(counts: number[]) {
  const hidden = new Set(counts.flatMap((n, i) => (n > 0 && n < MIN_GROUP ? [i] : [])));
  if (hidden.size === 1) {
    // There is always one: whoever answered named something, so were all the others empty, this one would not be small.
    const next = counts.map((n, i) => ({ n, i })).filter((x) => x.n >= MIN_GROUP).sort((a, b) => a.n - b.n)[0];
    if (next) hidden.add(next.i);
  }
  return { shown: counts.map((n, i) => (hidden.has(i) ? null : n)), withheld: [...hidden].some((i) => counts[i]! >= MIN_GROUP) };
}

/**
 * True when the due date was changed after it had passed: the summary may have
 * been seen, and a second one could be subtracted from it. Read from the audit
 * log, which keeps every due date a release has had.
 */
async function dueDateMoved(db: Db, releaseId: string): Promise<boolean> {
  const { rows } = await db.execute(sql`
    SELECT metadata, created_at FROM audit_log
     WHERE entity_type = 'workbook_release' AND entity_id = ${releaseId} AND action IN ('workbook.released', 'workbook.release_updated')
     ORDER BY created_at`);
  let due: string | null = null;
  for (const r of rows as Raw[]) {
    const meta = r.metadata as { dueOn?: string | null };
    if (!("dueOn" in meta)) continue;
    if (due && meta.dueOn !== due && toDate(r.created_at)! >= istDayRange(due)![1]) return true;
    due = meta.dueOn ?? null;
  }
  return false;
}

/**
 * The choice questions of one activity for one whole cohort, as answered by the
 * due date, shown only after it. No other filter, no total, no names.
 */
export async function styleSummary(db: Db, input: { cohortId: string; activityId: string }): Promise<StyleSummary> {
  const none = (status: StyleSummary["status"], dueOn: string | null = null): StyleSummary => ({ status, dueOn, questions: [] });
  if (!isUuid(input.cohortId) || !isUuid(input.activityId)) return none("no_release");
  const [release] = (
    await db.execute(sql`SELECT id, assignment_id, due_on::text AS due_on FROM workbook_releases WHERE cohort_id = ${input.cohortId} AND activity_id = ${input.activityId}`)
  ).rows as Raw[];
  if (!release?.assignment_id) return none("no_release");
  const dueOn = release.due_on as string | null;
  if (!dueOn) return none("no_due_date");
  if (dueOn >= toIstDate(new Date())) return none("not_yet", dueOn);
  if (await dueDateMoved(db, release.id as string)) return none("due_changed", dueOn);
  const end = istDayRange(dueOn)![1].toISOString();

  // The withdrawal rule itself is consent-rule.ts's: asked of a form given at the end of the due date, and of one given at the beginning of time.
  const withdrawnSince = (from: SQL) =>
    sql`EXISTS (SELECT 1 FROM (SELECT e.ascend_participant_id AS participant_id, ${from} AS created_at) x WHERE NOT ${notWithdrawnSince("x")})`;
  // ASCEND consent of hers, or a general one.
  const consent = (alias: string) => sql`${sql.raw(alias)}.participant_id = e.ascend_participant_id AND (${sql.raw(alias)}.programme_id = ${ASCEND_PROGRAMME_ID} OR ${sql.raw(alias)}.programme_id IS NULL)`;
  const group = (
    await db.execute(sql`
      SELECT e.status, e.ended_on::text AS ended_on, coalesce(e.status_changed_at >= ${end}, false) AS changed_late, s.answers, s.activity_version_id AS version_id,
             EXISTS (SELECT 1 FROM consent_documents c WHERE ${consent("c")} AND c.status IN ('received', 'verified') AND ${notWithdrawnSince("c")}) AS live,
             ${withdrawnSince(sql`${end}::timestamptz`)} AS consent_ended_late, ${withdrawnSince(sql`'-infinity'::timestamptz`)} AS consent_ended,
             EXISTS (SELECT 1 FROM consent_documents n WHERE ${consent("n")} AND (n.created_at >= ${end} OR n.reviewed_at >= ${end})) AS newer,
             EXISTS (SELECT 1 FROM audit_log a
                      WHERE a.created_at >= ${end}
                        AND ((a.entity_type = 'programme-enrolments' AND a.entity_id = e.id::text AND a.metadata->'changes'->'status'->>'from' = 'withdrawn')
                          OR (a.entity_type = 'ascend_participant' AND a.entity_id = e.ascend_participant_id::text
                              AND a.metadata->>'enrolment' = 'reopened' AND a.metadata->>'cohortId' = e.cohort_id::text))) AS back_late
        FROM programme_enrolments e
        JOIN LATERAL (SELECT answers, activity_version_id FROM assignment_submissions
                       WHERE assignment_id = ${release.assignment_id} AND enrolment_id = e.id AND status <> 'draft' AND submitted_at < ${end}
                       ORDER BY attempt DESC LIMIT 1) s ON true
       WHERE e.cohort_id = ${input.cohortId}`)
  ).rows as Raw[];

  // A withdrawal by the due date leaves the person out, and nothing was shown before it. A later one hides the whole
  // summary: an updated figure would tell what that person had said. So does a departure recorded only after the date,
  // whatever day it names, a return after it, and a decision after it on the form given since the withdrawal.
  const counted: { versionId: string; answers: Answers }[] = [];
  for (const r of group) {
    const left = r.status === "withdrawn";
    if (r.consent_ended_late || (r.consent_ended && r.newer) || r.back_late) return none("withdrawal", dueOn);
    if (left && (r.changed_late || !(r.ended_on && (r.ended_on as string) <= dueOn))) return none("withdrawal", dueOn);
    if (!r.live && !r.consent_ended) return none("withdrawal", dueOn);
    if (r.live && !left) counted.push({ versionId: r.version_id as string, answers: r.answers as Answers });
  }

  const versions = groups(counted, (x) => x.versionId);
  if (!versions.length) return { status: "ok", dueOn, questions: [] };
  const definitions = await definitionsOf(db, versions.map((v) => v[0]!.versionId));
  const numbers = new Map(
    ((await db.execute(sql`SELECT id, version_no FROM workbook_activity_versions WHERE activity_id = ${input.activityId}`)).rows as Raw[]).map((r) => [r.id as string, Number(r.version_no)]),
  );
  const questions = versions.flatMap((list) => {
    const def = definitions.get(list[0]!.versionId)!;
    return def.parts.flatMap((p) => p.blocks).flatMap((b): StyleQuestion[] => {
      if (b.type !== "choice") return [];
      const chosen = list.map((x) => x.answers[b.id]).filter((v): v is string[] => Array.isArray(v) && v.length > 0);
      if (chosen.length < MIN_GROUP) return [];
      const named = b.options.map((o) => chosen.filter((v) => v.includes(o.id)).length);
      // Chosen by everybody: the figure would be each person's own answer.
      if (named.includes(chosen.length)) return [];
      const { shown, withheld } = suppressed(named);
      return [{ versionNo: numbers.get(list[0]!.versionId)!, blockId: b.id, label: b.label, reviewed: def.reviewed, options: b.options.map((o, i) => ({ id: o.id, label: o.label, count: shown[i]! })), withheld }];
    });
  });
  return { status: "ok", dueOn, questions: questions.sort((a, b) => a.versionNo - b.versionNo) };
}
