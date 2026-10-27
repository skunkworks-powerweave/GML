// The Programmes panel on an administrator's dashboard (spec 172, R7: AR-02's
// dashboard filter): one programme, or all, in seven figures. Each is read the
// way the page it links to reads it, so the two always agree:
//
//   active enrolments, completions   reports.ts, summed over the cohorts: the
//                                    /admin/programmes/reports columns "Active" and "Completed"
//   cohorts running                  cohorts.status = 'running' (/admin/programmes)
//   sessions held, last 30 days      progress.ts sessionCounts (the one definition of "held")
//   attendance                       reports.ts: attended of possible, all held sessions
//   consent waiting                  consent_documents.status = 'received' (/admin/programmes/consent):
//                                    the programme's own forms, and the general forms of its participants
//   attempts waiting                 pending approvals of assignment_submission (/approvals)
//
// RTT has no sessions per cohort, so its sessions and attendance are null, as
// the reports page shows "—" for them. With all programmes chosen they add up
// the tracking programmes' alone, like the column of that page.
//
// Takes the database as a parameter so the behaviour suite can run it.

import { asc, eq, sql, type SQL } from "drizzle-orm";
import { programmes } from "@gml/db/schema";
import { isUuid } from "../ids";
import type { Db } from "../visibility";
import { sessionCounts } from "./progress";
import { programmeReport, shown } from "./reports";

const DAY_MS = 24 * 60 * 60 * 1000;

export type PanelProgramme = { id: string; name: string; workflow: string };

export type ProgrammePanel = {
  /** The active programmes, to choose from. */
  options: PanelProgramme[];
  /** The programme shown; null for all of them. */
  selectedId: string | null;
  activeEnrolments: number;
  cohortsRunning: number;
  /** Null while the choice is RTT: not kept per cohort. */
  sessionsHeld: number | null;
  attended: number | null;
  possible: number | null;
  consentWaiting: number;
  attemptsWaiting: number;
  completions: number;
};

/**
 * The panel for `requested` (a programme id, "all", or anything else for the
 * default: the first active programme that is not RTT, else all).
 */
export async function programmePanel(db: Db, requested: string | undefined, now = new Date()): Promise<ProgrammePanel> {
  const options = await db
    .select({ id: programmes.id, name: programmes.name, workflow: programmes.workflow })
    .from(programmes)
    .where(eq(programmes.active, true))
    .orderBy(asc(programmes.name));
  const asked = isUuid(requested) ? options.find((p) => p.id === requested.toLowerCase()) : undefined;
  const chosen = requested === "all" ? undefined : (asked ?? options.find((p) => p.workflow !== "rtt"));
  const programmeId = chosen?.id ?? null;
  const rtt = chosen?.workflow === "rtt";

  const rows = shown(await programmeReport(db, { programmeId, cohortId: null, districtId: null, zoneId: null }, now));
  const cohortRows = rows.filter((r) => r.cohort).map((r) => r.row);
  const trackedRows = rows.filter((r) => r.sessions).map((r) => r.row);
  const sum = (list: typeof cohortRows, pick: (r: (typeof cohortRows)[number]) => number) => list.reduce((n, r) => n + pick(r), 0);

  const scoped = (column: string) => (programmeId ? sql` AND ${sql.raw(column)} = ${programmeId}` : sql``);
  const count = async (q: SQL) => Number(((await db.execute(q)).rows[0] as { n: number | string }).n);
  // A general consent (no programme) covers every programme its participant is
  // enrolled in, as progress.ts consents() counts it (area 3 section 6.2).
  const consentScope = programmeId
    ? sql` AND (c.programme_id = ${programmeId} OR (c.programme_id IS NULL AND EXISTS (
          SELECT 1 FROM programme_enrolments e WHERE e.ascend_participant_id = c.participant_id AND e.programme_id = ${programmeId})))`
    : sql``;
  const [cohortsRunning, consentWaiting, attemptsWaiting, held] = await Promise.all([
    count(sql`SELECT count(*)::int AS n FROM cohorts WHERE status = 'running'${scoped("programme_id")}`),
    count(sql`SELECT count(*)::int AS n FROM consent_documents c WHERE c.status = 'received'${consentScope}`),
    count(sql`SELECT count(*)::int AS n FROM approvals a JOIN assignment_submissions s ON s.id = a.item_id
              WHERE a.item_type = 'assignment_submission' AND a.status = 'pending'${scoped("s.programme_id")}`),
    sessionCounts(db, [...new Set(trackedRows.map((r) => r.cohortId))], now, new Date(now.getTime() - 30 * DAY_MS)),
  ]);

  return {
    options,
    selectedId: programmeId,
    activeEnrolments: sum(cohortRows, (r) => r.enrolments.active),
    cohortsRunning,
    sessionsHeld: rtt ? null : [...held.values()].reduce((n, c) => n + c.held, 0),
    attended: rtt ? null : sum(trackedRows, (r) => r.attended),
    possible: rtt ? null : sum(trackedRows, (r) => r.possible),
    consentWaiting,
    attemptsWaiting,
    completions: sum(cohortRows, (r) => r.enrolments.completed),
  };
}
