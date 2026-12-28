import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { ASCEND_PROGRAMME_ID, attendanceStatusEnum, rttAttendance, rttSessions } from "@gml/db/schema";
import type { AdminEntity } from "../types";

// RTT-content attendance (training cohort attendance per RTT session × teacher).
// v2 rename of v1's `attendance` → `rtt_attendance` (spec 013).
// Distinct from classroom-session attendance (session_attendance, one row per
// learner per classroom session, migration 0043).
//
// GML administrators record and correct this attendance, and nobody else
// (spec 172, AP-D): on /attendance (lib/rtt/attendance.ts) or here, by hand or
// by CSV. Trainers and assistants read their own sessions' sheets on
// /attendance/[id]; this table is admins' only. /attendance never lists or
// marks the admin's own row (no self-marking); this table is the escape hatch
// that can. Every grid or CSV write commits with its audit row
// (auditInTransaction). The status choices are the enum's own, "late" included
// (migration 0043), so a stored value is never missing from the form.
//
// Except at an ASCEND session (Cycle 1, plan 13.2): there a mark is changed only
// on its sheet, which keeps the reason, so this table neither changes nor
// deletes one, nor moves another mark onto such a session.
export const rttAttendanceEntity: AdminEntity = {
  slug: "rtt-attendance",
  table: rttAttendance,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  auditInTransaction: true,
  displayColumns: [
    { key: "rttSessionId" },
    { key: "teacherId" },
    // An ASCEND mark is kept for an enrolment, not a teacher: without this column nobody saw whose it was.
    { key: "enrolmentId" },
    { key: "status" },
    { key: "markedAt" },
  ],
  formSchema: z.object({
    rttSessionId: z.string().uuid(),
    teacherId: z.string().uuid(),
    status: z.enum(attendanceStatusEnum.enumValues).default("absent"),
  }),
  formFields: ["rttSessionId", "teacherId", "status"],
  // A mark typed into the grid says who took it and when, as one taken on
  // /attendance does.
  writeStamp: ({ userId }) => ({ markedByUserId: userId, markedAt: new Date() }),
  describeRow: (r) => `rtt-attendance:${r.rttSessionId}/${r.teacherId ?? r.enrolmentId}`,
  // The way to the sheet, the only place where an ASCEND mark is changed (guardMutation).
  rowLinks: [{ key: "sheet", href: (r) => `/attendance/${String(r.rttSessionId)}`, show: (r) => r.enrolmentId != null }],
  guardMutation: async (_op, before, next, db) => {
    const sessions = [before, next].flatMap((r) => (typeof r?.rttSessionId === "string" ? [r.rttSessionId] : []));
    const [ascend] = await db
      .select({ id: rttSessions.id })
      .from(rttSessions)
      .where(and(inArray(rttSessions.id, sessions), eq(rttSessions.programmeId, ASCEND_PROGRAMME_ID)))
      .limit(1);
    return ascend ? { key: "guard.ascendAttendanceOnSheet" } : null;
  },
};
