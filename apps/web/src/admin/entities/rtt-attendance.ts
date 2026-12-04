import { z } from "zod";
import { attendanceStatusEnum, rttAttendance } from "@gml/db/schema";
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
export const rttAttendanceEntity: AdminEntity = {
  slug: "rtt-attendance",
  table: rttAttendance,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  auditInTransaction: true,
  displayColumns: [
    { key: "rttSessionId" },
    { key: "teacherId" },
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
  describeRow: (r) => `rtt-attendance:${r.rttSessionId}/${r.teacherId}`,
};
