// Programme reports (spec 172, R7: AR-02): one row per programme x cohort x
// phase, filtered by programme, cohort and place. Pure reads that take the
// database as a parameter, so the behaviour suite calls them directly.
//
// Every figure is lib/programmes/progress.ts's and completion.ts's, added up
// per cohort, so the report and the cohort page always agree:
//
//   enrolments     the cohort's enrolments by status, withdrawn ones included
//   held           the cohort's held sessions (progress.ts: HELD; cancelled ones never count)
//   attended       present or late on a held session, over the enrolments not
//                  withdrawn; `possible` is held x those enrolments
//   tasks          required tasks done of required, over the enrolments not withdrawn
//   phase          the status counts of THIS phase from enrolment_phases, over the
//                  enrolments not withdrawn, "not_started" where she has no row
//
// A phase row carries its cohort's enrolment, session, attendance and task
// figures (they belong to the cohort, not to a phase); `shown` puts them on the
// cohort's first row only, so a column of the page or the CSV adds up.
//
// RTT's rows show no sessions, attendance or phase status: RTT sessions have no
// cohort and RTT marks are keyed by teacher, and an RTT teacher's phase is her
// record's (teachers.current_phase_id), not enrolment_phases. Zeros there would
// read as real figures.
//
// A participant's place is her ASCEND profile's district and zone or, for an
// RTT teacher, her current school's zone and its district. With a place chosen
// a cohort nobody in that place is enrolled in is left out; a programme with
// no phases still gets its one row, with no phase.

import { sql, type SQL } from "drizzle-orm";
import { ENROLMENT_PHASE_STATUSES, ENROLMENT_STATUSES } from "@gml/db/schema";
import { isUuid } from "../ids";
import type { Db } from "../visibility";
import { requiredTasks } from "./completion";
import { progressWhere, sessionCounts, type EnrolmentProgress, type EnrolmentStatus, type PhaseStatus } from "./progress";

export type ReportFilter = { programmeId: string | null; cohortId: string | null; districtId: string | null; zoneId: string | null };

export type ReportRow = {
  programmeId: string;
  programme: string;
  /** programmes.workflow: 'rtt' or 'tracking'. */
  workflow: string;
  cohortId: string;
  cohort: string;
  /** Null for a programme that has no phases. */
  phaseId: string | null;
  phase: string | null;
  enrolments: Record<EnrolmentStatus, number>;
  sessionsHeld: number;
  attended: number;
  possible: number;
  tasksDone: number;
  tasksRequired: number;
  phaseStatus: Record<PhaseStatus, number>;
};

export const PHASE_STATUSES = ["not_started", ...ENROLMENT_PHASE_STATUSES] as const;

/** The filter a request asks for: an id that is not a uuid is no filter, one that matches nothing shows nothing. */
export function reportFilter(raw: { programme?: string; cohort?: string; district?: string; zone?: string }): ReportFilter {
  // Lower case: the structure rows are compared in JS with the text Postgres returns.
  const id = (v: string | undefined) => (isUuid(v) ? v.toLowerCase() : null);
  return { programmeId: id(raw.programme), cohortId: id(raw.cohort), districtId: id(raw.district), zoneId: id(raw.zone) };
}

type Row = Record<string, unknown>;
const zeroed = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

/** The condition on programme_enrolments (unaliased, as progress.ts's `where` is). */
function enrolmentWhere(f: ReportFilter): SQL {
  const parts: SQL[] = [sql`true`];
  if (f.programmeId) parts.push(sql`programme_id = ${f.programmeId}`);
  if (f.cohortId) parts.push(sql`cohort_id = ${f.cohortId}`);
  if (f.districtId || f.zoneId) {
    parts.push(sql`id IN (
      SELECT pe.id FROM programme_enrolments pe
      LEFT JOIN ascend_participants ap ON ap.id = pe.ascend_participant_id
      LEFT JOIN teachers t ON t.id = pe.teacher_id
      LEFT JOIN schools s ON s.id = t.school_id
      LEFT JOIN zones z ON z.id = s.zone_id
      WHERE true
        ${f.districtId ? sql`AND coalesce(ap.district_id, z.district_id) = ${f.districtId}` : sql``}
        ${f.zoneId ? sql`AND coalesce(ap.zone_id, s.zone_id) = ${f.zoneId}` : sql``})`);
  }
  return sql.join(parts, sql` AND `);
}

export async function programmeReport(db: Db, filter: ReportFilter, now = new Date()): Promise<ReportRow[]> {
  const placed = !!(filter.districtId || filter.zoneId);
  const structure = ((await db.execute(
    sql`SELECT pr.id AS programme_id, pr.name AS programme, pr.workflow, c.id AS cohort_id, c.label AS cohort, p.id AS phase_id, p.label AS phase
        FROM programmes pr
        JOIN cohorts c ON c.programme_id = pr.id
        LEFT JOIN phases p ON p.programme_id = pr.id
        ORDER BY pr.name, pr.id, c.label, c.id, p.sequence`,
  )).rows as Row[]).filter(
    (r) => (!filter.programmeId || r.programme_id === filter.programmeId) && (!filter.cohortId || r.cohort_id === filter.cohortId),
  );
  if (!structure.length) return [];

  // shortcut: progress.ts binds every enrolment id as a parameter, so one report fails past Postgres's 65,535; aggregate in SQL if enrolments ever near that.
  const enrolments = await progressWhere(db, enrolmentWhere(filter), now);
  const byCohort = new Map<string, EnrolmentProgress[]>();
  for (const e of enrolments) byCohort.set(e.cohortId, [...(byCohort.get(e.cohortId) ?? []), e]);
  const [tasks, sessions] = await Promise.all([
    requiredTasks(db, enrolments.filter((e) => e.counted).map((e) => e.enrolmentId)),
    sessionCounts(db, [...new Set(structure.map((r) => r.cohort_id as string))], now),
  ]);

  const out: ReportRow[] = [];
  for (const s of structure) {
    const mine = byCohort.get(s.cohort_id as string) ?? [];
    if (placed && !mine.length) continue;
    const counted = mine.filter((e) => e.counted);
    const held = sessions.get(s.cohort_id as string)?.held ?? 0;
    const status = zeroed(ENROLMENT_STATUSES);
    for (const e of mine) status[e.status] += 1;
    const phaseStatus = zeroed(PHASE_STATUSES);
    if (s.phase_id) for (const e of counted) phaseStatus[e.phases.find((p) => p.phaseId === s.phase_id)?.status ?? "not_started"] += 1;
    out.push({
      programmeId: s.programme_id as string,
      programme: s.programme as string,
      workflow: s.workflow as string,
      cohortId: s.cohort_id as string,
      cohort: s.cohort as string,
      phaseId: (s.phase_id as string | null) ?? null,
      phase: (s.phase as string | null) ?? null,
      enrolments: status,
      sessionsHeld: held,
      attended: counted.reduce((n, e) => n + e.attended, 0),
      possible: held * counted.length,
      tasksDone: counted.reduce((n, e) => n + (tasks.get(e.enrolmentId)?.done ?? 0), 0),
      tasksRequired: counted.reduce((n, e) => n + (tasks.get(e.enrolmentId)?.required ?? 0), 0),
      phaseStatus,
    });
  }
  return out;
}

/** Which figures a row shows on the page and in the CSV (see the header): the rest are "—" or blank. */
export function shown(rows: readonly ReportRow[]) {
  return rows.map((row, i) => {
    const cohort = i === 0 || rows[i - 1]!.cohortId !== row.cohortId;
    const tracked = row.workflow !== "rtt";
    return { row, cohort, sessions: cohort && tracked, phase: !!row.phase && tracked };
  });
}
