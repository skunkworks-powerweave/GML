import { z } from "zod";
import { and, count, eq } from "drizzle-orm";
import { RECORD_APPROVAL_STATES, sessions, videoSubmissions } from "@gml/db/schema";
import type { AdminDb, AdminEntity, AdminMessage } from "../types";

/**
 * A session with videos attached is not deleted from the grid. A video points
 * at its session through context_id, which has no foreign key (it also points
 * at cycles, meetings and teach-backs), so the delete would succeed and leave
 * every such video attached to nothing: visible only to admins and the
 * uploader, and with no way to re-attach it. Move or remove the videos first,
 * the way a mentor meeting with a recording is not deletable.
 *
 * Read in the delete's own transaction (db is the tx), with the session row
 * already locked. Refusal text: adminData.guard.sessionHasVideos.
 * Test: tests/behaviour/admin-session-video-guard.test.ts.
 */
async function noAttachedVideos(
  op: "update" | "delete",
  before: Record<string, unknown>,
  _next: Record<string, unknown> | undefined,
  db: AdminDb,
): Promise<AdminMessage | null> {
  if (op !== "delete") return null;
  const [row] = await db
    .select({ n: count() })
    .from(videoSubmissions)
    .where(and(eq(videoSubmissions.contextType, "classroom_session"), eq(videoSubmissions.contextId, String(before.id))));
  const n = row?.n ?? 0;
  return n > 0 ? { key: "guard.sessionHasVideos", values: { count: n } } : null;
}

export const sessionsEntity: AdminEntity = {
  slug: "sessions",
  table: sessions,
  readRoles: ["teacher", "observer", "mentor", "programme_admin", "super_admin"],
  // "teacher" removed. PLAN.md's permission matrix has /admin/data/sessions as
  // admin-write only, and with rank-based role checks this list admitted EVERY
  // authenticated user (teacher was the lowest rank, so it set the floor) --
  // including via POST /api/admin/data/sessions/import, which bulk-inserts.
  mutateRoles: ["programme_admin", "super_admin"],
  displayColumns: [
    { key: "scheduledDate" },
    { key: "schoolId" },
    { key: "classId" },
    { key: "subjectId" },
    { key: "teacherId" },
    { key: "topic" },
    { key: "status" },
    { key: "attendedCount" },
    { key: "totalCount" },
    { key: "observed" },
    { key: "section" },
    { key: "approvalStatus", choices: RECORD_APPROVAL_STATES },
  ],
  formSchema: z.object({
    schoolId: z.string().uuid(),
    classId: z.string().uuid(),
    subjectId: z.string().uuid(),
    teacherId: z.string().uuid(),
    outlineLessonId: z.string().uuid().optional().nullable(),
    // A DATE column. z.string() alone passed a CSV cell like 05/10/2026
    // straight to Postgres, whose DateStyle (ISO, MDY) stored it as 10 May:
    // the DD/MM ambiguity admin/dates.ts refuses for every other date. The
    // grid's date picker submits exactly this form.
    scheduledDate: z.string().trim().date("validation.isoDate"),
    scheduledTime: z.string().optional().nullable(),
    durationMin: z.coerce.number().int().min(1).optional().nullable(),
    topic: z.string().max(240).optional().nullable(),
    status: z.enum(["planned", "in_progress", "complete", "cancelled"]).default("planned"),
    attendedCount: z.coerce.number().int().min(0).default(0),
    totalCount: z.coerce.number().int().min(0).default(0),
    observed: z.boolean().default(false),
    observationCycleId: z.string().uuid().optional().nullable(),
    // Migration 0043. What happened, in the teacher's words; and the section
    // of the class taught (empty = the whole grade). approval_status is shown
    // and never a form field: the approvals queue moves it (lib/approvals),
    // and a session entered here is approved as entered (the column default).
    notes: z.string().max(8000).optional().nullable(),
    section: z.string().trim().max(8).optional().nullable(),
  }).refine((v) => v.attendedCount <= v.totalCount, { message: "validation.attendedWithinTotal", path: ["attendedCount"] }),
  formFields: ["schoolId", "classId", "subjectId", "teacherId", "outlineLessonId", "scheduledDate", "scheduledTime", "durationMin", "topic", "status", "attendedCount", "totalCount", "observed", "observationCycleId", "section", "notes"],
  // A year's timetable re-uploaded after a partial import (csv.ts): the same
  // class, subject, teacher and day is the same lesson; a different topic (or a
  // different section) on that day is another one. The time is not part of it:
  // a typed "09:00" is stored as "09:00:00", so the two would never compare equal.
  duplicateKey: ["classId", "subjectId", "scheduledDate", "teacherId", "section", "topic"],
  guardMutation: noAttachedVideos,
  describeRow: (r) => `session:${r.scheduledDate}/${r.classId}`,
};
