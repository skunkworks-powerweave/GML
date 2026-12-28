// Programme progress for tracking programmes (spec 172, R5: AS-09). Workbook
// progress is separate: lib/workbook (BD-3b, spec 174).
//
// What an enrolment shows, and what a cohort adds up to: sessions, attendance,
// per-phase status and the consent state. Pure reads that take the database as
// a parameter (as lib/visibility.ts does), so the behaviour suite calls them
// directly.
//
// ── THE RULES ────────────────────────────────────────────────────────────────
//
//   held        a cohort session whose status is 'held', or 'scheduled' with a
//               date in the past (nobody has to flip the status for it to have
//               happened). 'scheduled' counts the rest, dateless ones included.
//               A cancelled session is neither held nor missed: it is counted
//               on its own and a mark on it never reaches a figure here.
//   attended    present or late, on a held session. absent and excused likewise.
//   unmarked    held sessions with no mark for this enrolment: held - the three above.
//   minutes     minutes_attended summed over the attended marks only.
//   phases      every phase of the programme, with "not_started" where the
//               enrolment has no enrolment_phases row.
//   consent     none | received | verified | rejected: the programme's own
//               consent, else the general one (programme NULL). A valid one
//               (received, verified) beats a rejected one; a withdrawn, erased
//               or superseded form is no consent.
//   withdrawn   listed with their status and their own numbers, but never added
//               into totals (`counted` is false) and not in `possible`.
//
// Constant queries however many enrolments: the enrolments with their
// attendance (one grouped query), then session counts, phases and consents
// for all of them at once. `now` is read once so every figure agrees on what
// "past" means.

import { sql, type SQL } from "drizzle-orm";
import { ASCEND_PROGRAMME_ID, type ENROLMENT_PHASE_STATUSES, type ENROLMENT_STATUSES } from "@gml/db/schema";
import { notWithdrawnSince } from "../mel/consent-rule";
import type { Db } from "../visibility";

export type EnrolmentStatus = (typeof ENROLMENT_STATUSES)[number];
export type PhaseStatus = (typeof ENROLMENT_PHASE_STATUSES)[number] | "not_started";
export type ConsentState = "none" | "received" | "verified" | "rejected";

export type SessionCounts = { held: number; scheduled: number; cancelled: number };
/** `fileId` is the stored form of an uploaded consent; a digital consent (source "digital") has none, and is read through `consentId`. */
export type Consent = { state: ConsentState; fileId: string | null; reviewNote: string | null; consentId: string | null; source: "upload" | "digital" | null };
export type PhaseProgress = { phaseId: string; label: string; sequence: number; status: PhaseStatus; completedOn: string | null };
export type Attendance = { attended: number; absent: number; excused: number; unmarked: number; minutesAttended: number };

export type EnrolmentProgress = Attendance & {
  enrolmentId: string;
  programmeId: string;
  programmeName: string;
  cohortId: string;
  cohortLabel: string;
  participantId: string | null;
  name: string;
  status: EnrolmentStatus;
  /** False for a withdrawn enrolment: shown, but outside every total. */
  counted: boolean;
  sessions: SessionCounts;
  phases: PhaseProgress[];
  consent: Consent;
};

export type CohortProgress = {
  cohortId: string;
  enrolments: EnrolmentProgress[];
  totals: Attendance & {
    /** Enrolments added in, and the withdrawn ones left out. */
    enrolments: number;
    withdrawn: number;
    sessions: SessionCounts;
    /** The denominator of an attendance rate: held sessions x counted enrolments. */
    possible: number;
    phases: Array<{ phaseId: string; label: string; sequence: number } & Record<PhaseStatus, number>>;
    consent: Record<ConsentState, number>;
  };
};

const NO_CONSENT: Consent = { state: "none", fileId: null, reviewNote: null, consentId: null, source: null };
const NO_SESSIONS: SessionCounts = { held: 0, scheduled: 0, cancelled: 0 };
const HELD = (now: Date) => sql`(s.status = 'held' OR (s.status = 'scheduled' AND s.scheduled_at < ${now}::timestamptz))`;
/** HELD for a session already read: the same rule, for the screens that list sessions one by one. */
export const isHeld = (status: string, scheduledAt: Date | null, now: Date) =>
  status === "held" || (status === "scheduled" && scheduledAt !== null && scheduledAt < now);

type Row = Record<string, unknown>;
const rows = async (db: Db, q: SQL): Promise<Row[]> => (await db.execute(q)).rows as Row[];

/** Session counts per cohort. `since`: `held` counts only the held sessions dated from then on (the dashboard's "last 30 days"). */
export async function sessionCounts(db: Db, cohortIds: string[], now: Date, since?: Date): Promise<Map<string, SessionCounts>> {
  const out = new Map<string, SessionCounts>();
  if (!cohortIds.length) return out;
  for (const r of await rows(
    db,
    sql`SELECT s.cohort_id,
          count(*) FILTER (WHERE ${HELD(now)}${since ? sql` AND s.scheduled_at >= ${since}::timestamptz` : sql``})::int AS held,
          count(*) FILTER (WHERE s.status = 'scheduled' AND (s.scheduled_at IS NULL OR s.scheduled_at >= ${now}::timestamptz))::int AS scheduled,
          count(*) FILTER (WHERE s.status = 'cancelled')::int AS cancelled
        FROM rtt_sessions s WHERE s.cohort_id IN ${cohortIds} GROUP BY s.cohort_id`,
  )) {
    out.set(r.cohort_id as string, { held: r.held as number, scheduled: r.scheduled as number, cancelled: r.cancelled as number });
  }
  return out;
}

/** The consent of each (participant, programme) pair asked for, keyed `participant:programme`. */
export async function consents(db: Db, participantIds: string[], programmeIds: string[]): Promise<Map<string, Consent>> {
  const out = new Map<string, Consent>();
  if (!participantIds.length || !programmeIds.length) return out;
  for (const r of await rows(
    db,
    sql`SELECT DISTINCT ON (c.participant_id, p.id) c.participant_id, p.id AS programme_id, c.status, c.file_id, c.review_note, c.id AS consent_id, c.source
        FROM consent_documents c
        JOIN programmes p ON p.id = c.programme_id OR c.programme_id IS NULL
        WHERE c.participant_id IN ${participantIds} AND p.id IN ${programmeIds}
          AND (c.status = 'rejected' OR (c.status IN ('received', 'verified') AND (p.id <> ${ASCEND_PROGRAMME_ID}::uuid OR ${notWithdrawnSince("c")})))
        ORDER BY c.participant_id, p.id, (c.status = 'rejected'), (c.programme_id IS NULL), c.created_at DESC`,
  )) {
    out.set(`${r.participant_id}:${r.programme_id}`, {
      state: r.status as ConsentState,
      fileId: (r.file_id as string | null) ?? null,
      reviewNote: (r.review_note as string | null) ?? null,
      consentId: r.consent_id as string,
      source: r.source as "upload" | "digital",
    });
  }
  return out;
}

/** What `participantId` has given for `programmeId` (or the general consent). */
export async function consentFor(db: Db, participantId: string, programmeId: string): Promise<Consent> {
  return (await consents(db, [participantId], [programmeId])).get(`${participantId}:${programmeId}`) ?? NO_CONSENT;
}

/** Progress of every enrolment matching `where` (a condition on `e`, programme_enrolments). */
async function load(db: Db, where: SQL, now: Date): Promise<EnrolmentProgress[]> {
  const list = await rows(
    db,
    sql`WITH e AS (SELECT * FROM programme_enrolments WHERE ${where}),
        mine AS (
          SELECT a.enrolment_id,
            count(*) FILTER (WHERE a.status IN ('present', 'late'))::int AS attended,
            count(*) FILTER (WHERE a.status = 'absent')::int AS absent,
            count(*) FILTER (WHERE a.status = 'excused')::int AS excused,
            coalesce(sum(a.minutes_attended) FILTER (WHERE a.status IN ('present', 'late')), 0)::int AS minutes
          FROM e
          JOIN rtt_attendance a ON a.enrolment_id = e.id
          JOIN rtt_sessions s ON s.id = a.rtt_session_id AND s.cohort_id = e.cohort_id
          WHERE ${HELD(now)}
          GROUP BY a.enrolment_id
        )
        SELECT e.id, e.programme_id, pr.name AS programme_name, e.cohort_id, c.label AS cohort_label,
          e.ascend_participant_id, coalesce(ap.full_name, t.full_name) AS name, e.status,
          coalesce(mine.attended, 0) AS attended, coalesce(mine.absent, 0) AS absent,
          coalesce(mine.excused, 0) AS excused, coalesce(mine.minutes, 0) AS minutes
        FROM e
        JOIN programmes pr ON pr.id = e.programme_id
        JOIN cohorts c ON c.id = e.cohort_id
        LEFT JOIN ascend_participants ap ON ap.id = e.ascend_participant_id
        LEFT JOIN teachers t ON t.id = e.teacher_id
        LEFT JOIN mine ON mine.enrolment_id = e.id
        ORDER BY name, e.enrolled_on DESC, e.id`,
  );
  if (!list.length) return [];

  const ids = list.map((r) => r.id as string);
  const cohortIds = [...new Set(list.map((r) => r.cohort_id as string))];
  const participantIds = [...new Set(list.flatMap((r) => (r.ascend_participant_id ? [r.ascend_participant_id as string] : [])))];
  const programmeIds = [...new Set(list.map((r) => r.programme_id as string))];
  const [counts, consent, phaseRows] = await Promise.all([
    sessionCounts(db, cohortIds, now),
    consents(db, participantIds, programmeIds),
    rows(
      db,
      sql`SELECT e.id AS enrolment_id, p.id AS phase_id, p.label, p.sequence, ep.status, ep.completed_on::text AS completed_on
          FROM programme_enrolments e
          JOIN phases p ON p.programme_id = e.programme_id
          LEFT JOIN enrolment_phases ep ON ep.enrolment_id = e.id AND ep.phase_id = p.id
          WHERE e.id IN ${ids} ORDER BY p.sequence`,
    ),
  ]);
  const phases = new Map<string, PhaseProgress[]>();
  for (const r of phaseRows) {
    const mine = phases.get(r.enrolment_id as string) ?? [];
    mine.push({
      phaseId: r.phase_id as string,
      label: r.label as string,
      sequence: r.sequence as number,
      status: (r.status as PhaseStatus | null) ?? "not_started",
      completedOn: (r.completed_on as string | null) ?? null,
    });
    phases.set(r.enrolment_id as string, mine);
  }

  return list.map((r) => {
    const sessions = counts.get(r.cohort_id as string) ?? NO_SESSIONS;
    const attended = r.attended as number;
    const absent = r.absent as number;
    const excused = r.excused as number;
    const status = r.status as EnrolmentStatus;
    return {
      enrolmentId: r.id as string,
      programmeId: r.programme_id as string,
      programmeName: r.programme_name as string,
      cohortId: r.cohort_id as string,
      cohortLabel: r.cohort_label as string,
      participantId: (r.ascend_participant_id as string | null) ?? null,
      name: r.name as string,
      status,
      counted: status !== "withdrawn",
      sessions,
      attended,
      absent,
      excused,
      unmarked: sessions.held - attended - absent - excused,
      minutesAttended: r.minutes as number,
      phases: phases.get(r.id as string) ?? [],
      consent: r.ascend_participant_id ? (consent.get(`${r.ascend_participant_id}:${r.programme_id}`) ?? NO_CONSENT) : NO_CONSENT,
    };
  });
}

/** Progress of every enrolment matching `where` (a condition on programme_enrolments): the reports filter by programme, cohort and place. */
export const progressWhere = load;

/** One enrolment's progress, or null if there is none with that id. */
export async function enrolmentProgress(db: Db, enrolmentId: string, now = new Date()): Promise<EnrolmentProgress | null> {
  return (await load(db, sql`id = ${enrolmentId}`, now))[0] ?? null;
}

/** Every enrolment of one ASCEND participant, newest first. */
export async function participantProgress(db: Db, participantId: string, now = new Date()): Promise<EnrolmentProgress[]> {
  return load(db, sql`ascend_participant_id = ${participantId}`, now);
}

/** Every enrolment in a cohort, and the totals over those not withdrawn. */
export async function cohortProgress(db: Db, cohortId: string, now = new Date()): Promise<CohortProgress> {
  const enrolments = await load(db, sql`cohort_id = ${cohortId}`, now);
  const sessions = (await sessionCounts(db, [cohortId], now)).get(cohortId) ?? NO_SESSIONS;
  const counted = enrolments.filter((e) => e.counted);
  const sum = (pick: (e: EnrolmentProgress) => number) => counted.reduce((n, e) => n + pick(e), 0);
  const consent: Record<ConsentState, number> = { none: 0, received: 0, verified: 0, rejected: 0 };
  for (const e of counted) consent[e.consent.state] += 1;
  const phases = new Map<string, CohortProgress["totals"]["phases"][number]>();
  for (const e of counted) {
    for (const p of e.phases) {
      const row = phases.get(p.phaseId) ?? {
        phaseId: p.phaseId,
        label: p.label,
        sequence: p.sequence,
        not_started: 0,
        in_progress: 0,
        completed: 0,
        incomplete: 0,
        exempt: 0,
      };
      row[p.status] += 1;
      phases.set(p.phaseId, row);
    }
  }
  return {
    cohortId,
    enrolments,
    totals: {
      enrolments: counted.length,
      withdrawn: enrolments.length - counted.length,
      sessions,
      possible: sessions.held * counted.length,
      attended: sum((e) => e.attended),
      absent: sum((e) => e.absent),
      excused: sum((e) => e.excused),
      unmarked: sum((e) => e.unmarked),
      minutesAttended: sum((e) => e.minutesAttended),
      phases: [...phases.values()].sort((a, b) => a.sequence - b.sequence),
      consent,
    },
  };
}
