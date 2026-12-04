// Trainer and assistant allocation for one cohort (spec 172, TA-09).
//
// Every session of the cohort with each duty on it, live or removed (a duty is
// removed by a reason, never deleted: session_staff keeps the history), and each
// person's total of live duties. The cohort page and the CSV read the same query,
// so the two agree. Names are users.name, else the email: the report is
// admin-only, which is the only reason an email may stand in for a name.
//
// A session with nobody staffed on it is listed too, with no duties: an
// allocation report that hid the gaps would hide the thing an admin looks for.
// A cancelled session keeps its duties as history (_post/019), listed under it,
// but they are not live: that session will never run (as lib/programmes/progress.ts
// keeps cancelled sessions out of every figure).
//
// A session's state is the one the cohort page's header counts by (progress.ts
// isHeld: held, or scheduled with a date in the past), not the stored status,
// which nobody has to flip once a session has happened.

import { asc, eq, sql } from "drizzle-orm";
import { programmeStaff, rttSessions, sessionStaff, users } from "@gml/db/schema";
import type { Db } from "../visibility";
import { isHeld } from "./progress";

export type Duty = {
  id: string;
  userId: string;
  person: string;
  responsibility: string;
  staffRole: string;
  engagement: string;
  assignedAt: Date;
  removedAt: Date | null;
  removalReason: string | null;
};

export type AllocatedSession = {
  id: string;
  sequence: number;
  title: string;
  scheduledAt: Date | null;
  state: "scheduled" | "held" | "cancelled";
  duties: Duty[];
};

export type PersonTotal = { userId: string; person: string; live: number };

export type CohortAllocation = { sessions: AllocatedSession[]; people: PersonTotal[] };

export async function cohortAllocation(db: Db, cohortId: string, now = new Date()): Promise<CohortAllocation> {
  const person = sql<string | null>`coalesce(nullif(btrim(${users.name}), ''), ${users.email})`;
  const rows = await db
    .select({
      sessionId: rttSessions.id,
      sequence: rttSessions.sequence,
      title: rttSessions.title,
      scheduledAt: rttSessions.scheduledAt,
      status: rttSessions.status,
      dutyId: sessionStaff.id,
      userId: sessionStaff.userId,
      person,
      responsibility: sessionStaff.responsibility,
      staffRole: programmeStaff.staffRole,
      engagement: programmeStaff.engagement,
      assignedAt: sessionStaff.assignedAt,
      removedAt: sessionStaff.removedAt,
      removalReason: sessionStaff.removalReason,
    })
    .from(rttSessions)
    .leftJoin(sessionStaff, eq(sessionStaff.rttSessionId, rttSessions.id))
    .leftJoin(programmeStaff, eq(programmeStaff.id, sessionStaff.programmeStaffId))
    .leftJoin(users, eq(users.id, sessionStaff.userId))
    .where(eq(rttSessions.cohortId, cohortId))
    .orderBy(
      asc(rttSessions.sequence),
      sql`${rttSessions.scheduledAt} NULLS LAST`,
      asc(rttSessions.id),
      sql`(${sessionStaff.removedAt} IS NOT NULL)`,
      asc(person),
      asc(sessionStaff.assignedAt),
      asc(sessionStaff.id),
    );
  const sessions = new Map<string, AllocatedSession>();
  const people = new Map<string, PersonTotal>();
  for (const r of rows) {
    const session = sessions.get(r.sessionId) ?? {
      id: r.sessionId,
      sequence: r.sequence,
      title: r.title,
      scheduledAt: r.scheduledAt,
      state: r.status === "cancelled" ? "cancelled" : isHeld(r.status, r.scheduledAt, now) ? "held" : "scheduled",
      duties: [],
    };
    sessions.set(session.id, session);
    if (!r.dutyId) continue;
    // The joins are inner in effect (a duty's person, role and name always exist: FKs), so these are set.
    const duty: Duty = {
      id: r.dutyId,
      userId: r.userId!,
      person: r.person!,
      responsibility: r.responsibility!,
      staffRole: r.staffRole!,
      engagement: r.engagement!,
      assignedAt: r.assignedAt!,
      removedAt: r.removedAt,
      removalReason: r.removalReason,
    };
    session.duties.push(duty);
    const total = people.get(duty.userId) ?? { userId: duty.userId, person: duty.person, live: 0 };
    if (!duty.removedAt && session.state !== "cancelled") total.live += 1;
    people.set(duty.userId, total);
  }
  return {
    sessions: [...sessions.values()],
    people: [...people.values()].sort((a, b) => a.person.localeCompare(b.person) || a.userId.localeCompare(b.userId)),
  };
}
