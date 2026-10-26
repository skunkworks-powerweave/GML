import { z } from "zod";
import { eq } from "drizzle-orm";
import { cohorts, phases, programmes, RTT_PROGRAMME_ID, rttSessions } from "@gml/db/schema";
// Relative, not @/: the registry is imported by tests with no path alias.
import { webLink } from "../../lib/rtt/links";
import { isBlank } from "../../lib/learner-placement";
import { touches } from "../rules";
import type { AdminDb, AdminEntity, AdminMessage } from "../types";
import { cohortHeldByOnRule } from "./completion-rule-items";

// RTT sessions — the webinars, live quizzes and asynchronous units that make up
// a training subject, and (spec 172, migration 0047) the training sessions of
// every other programme.
//
// WHY THIS ENTITY EXISTS. /rtt/online/synchronous renders this table as a
// three-week calendar, and both its empty state and its footer told the
// administrator to "schedule via /admin/data/sessions". That grid manages the
// CLASSROOM `sessions` table, which is a different table entirely: nothing
// typed into it has ever appeared on the webinar calendar. No admin surface
// managed rtt_sessions at all, so the only way to schedule a webinar was to
// edit a seed script and re-run it -- which the IT team taking this over cannot
// do, and should not have to.
//
// ONE SESSION TABLE FOR EVERY PROGRAMME (ADR-12). A blank programme is RTT
// (fillIn), so every existing way of adding an RTT session is unchanged. The
// shape is the database's rtt_sessions_programme_shape, said in words
// (validate): an RTT session names its subject; a session of any other
// programme has no subject and belongs to a cohort of that programme, and its
// phase, if any, is that programme's. While an ON completion rule lists a
// session, its cohort is fixed (completion-rule-items.ts).
//
// A session is CANCELLED, not deleted: set the status to cancelled, with a
// reason, on an existing session. The server stamps when and by whom
// (writeStamp: cancelled_at, cancelled_by_user_id), as the database requires
// (rtt_sessions_cancel_check); setting the status back clears all three. Its
// duties stay as history. Test: tests/behaviour/admin-rtt-sessions.test.ts.

async function sessionRules(
  db: AdminDb,
  row: Record<string, unknown>,
  before?: Record<string, unknown>,
): Promise<Record<string, AdminMessage> | null> {
  const programmeId = String(row.programmeId ?? RTT_PROGRAMME_ID).toLowerCase();
  const rtt = programmeId === RTT_PROGRAMME_ID;
  const problems: Record<string, AdminMessage> = {};

  if (rtt && isBlank(row.rttSubjectId)) problems.rttSubjectId = { key: "validation.sessionRttNeedsSubject" };
  if (!rtt && !isBlank(row.rttSubjectId)) problems.rttSubjectId = { key: "validation.sessionOtherNoSubject" };
  if (!rtt && isBlank(row.cohortId)) problems.cohortId = { key: "validation.sessionOtherNeedsCohort" };
  // The online calendar shows four types; an in-person session is for the other programmes' venues.
  if (rtt && row.type === "in_person") problems.type = { key: "validation.sessionRttNotInPerson" };
  // Cancelling is an event on a session that exists, and it needs its reason.
  if (row.status === "cancelled") {
    if (!before) problems.status = { key: "validation.sessionNotNewCancelled" };
    else if (isBlank(row.cancelReason)) problems.cancelReason = { key: "validation.sessionCancelNeedsReason" };
  }

  if (typeof row.cohortId === "string" && touches(["programmeId", "cohortId"], row, before)) {
    const [cohort] = await db
      .select({ programmeId: cohorts.programmeId, programme: programmes.code })
      .from(cohorts)
      .innerJoin(programmes, eq(programmes.id, cohorts.programmeId))
      .where(eq(cohorts.id, row.cohortId))
      .limit(1);
    // A cohort that is not there is the foreign key's to report.
    if (cohort && cohort.programmeId !== programmeId) {
      problems.cohortId = { key: "validation.cohortOfOtherProgramme", values: { cohortProgramme: cohort.programme } };
    }
  }
  if (typeof row.phaseId === "string" && touches(["programmeId", "phaseId"], row, before)) {
    const [phase] = await db.select({ programmeId: phases.programmeId }).from(phases).where(eq(phases.id, row.phaseId)).limit(1);
    if (phase && phase.programmeId !== programmeId) {
      const [own] = await db.select({ code: programmes.code }).from(programmes).where(eq(programmes.id, programmeId)).limit(1);
      problems.phaseId = { key: "validation.sessionPhaseOfOtherProgramme", values: { programme: own?.code ?? "" } };
    }
  }
  return Object.keys(problems).length ? problems : null;
}

/**
 * A session an ON completion rule lists keeps its cohort, judged here in the write's transaction,
 * so a CSV line meets a rule turned on since the file was read. A delete is not this guard's: a
 * session a rule lists is kept by the database (completion_rule_items_session_fk).
 */
async function heldSession(
  op: "update" | "delete",
  before: Record<string, unknown>,
  next: Record<string, unknown> | undefined,
  db: AdminDb,
): Promise<AdminMessage | null> {
  return op === "update" ? cohortHeldByOnRule(db, "rttSessionId", before, next!) : null;
}

export const rttSessionsEntity: AdminEntity = {
  slug: "rtt-sessions",
  table: rttSessions,
  readRoles: ["programme_admin", "super_admin", "mentor", "observer"],
  mutateRoles: ["programme_admin", "super_admin"],
  displayColumns: [
    { key: "title" },
    { key: "programmeId" },
    { key: "cohortId" },
    { key: "type" },
    { key: "scheduledAt" },
    { key: "durationMin" },
    { key: "platform" },
    { key: "venue" },
    { key: "status" },
    { key: "sequence" },
  ],
  formSchema: z.object({
    // Empty: RTT (fillIn), so a session added the way it always was stays RTT's.
    programmeId: z.string().uuid().optional(),
    // Required for RTT's sessions, empty for every other programme's (validate).
    rttSubjectId: z.string().uuid().optional().nullable(),
    // Required for a programme other than RTT; one of that programme's cohorts.
    cohortId: z.string().uuid().optional().nullable(),
    phaseId: z.string().uuid().optional().nullable(),
    sequence: z.coerce.number().int().min(1).max(999),
    title: z.string().min(2).max(240),
    // The calendar filters on the first four values; anything else would be stored
    // and then never rendered there. An in-person session (venue) belongs to the
    // other programmes (validate).
    type: z.enum(["synchronous", "asynchronous", "webinar", "quiz", "in_person"]),
    scheduledAt: z.coerce.date().optional().nullable(),
    durationMin: z.coerce.number().int().min(1).max(600).optional().nullable(),
    platform: z.string().max(80).optional().nullable(),
    venue: z.string().trim().max(240).optional().nullable(),
    // http(s) only, as rtt-readings: it becomes the Join/Watch href on every
    // teacher's subject page and calendar. It was any string, so a Meet link
    // pasted as Meet displays it ("meet.google.com/...", no scheme) became a
    // relative link that 404'd inside the app at session time. A bare host is
    // stored with https:// (lib/rtt/links.ts); anything else is refused.
    linkOrRecording: z
      .preprocess(
        (v) => (typeof v === "string" && v.trim() !== "" ? (webLink(v) ?? v) : v),
        z
          .string()
          .max(2000)
          .regex(/^https?:\/\//i, "validation.webLink")
          .url(),
      )
      .optional()
      .nullable(),
    notes: z.string().max(5000).optional().nullable(),
    status: z.enum(["scheduled", "held", "cancelled"]).default("scheduled"),
    // Required once the status is cancelled; cleared when it is not.
    cancelReason: z.string().trim().max(240).optional().nullable(),
  }),
  formFields: [
    "programmeId",
    "rttSubjectId",
    "cohortId",
    "phaseId",
    "sequence",
    "title",
    "type",
    "scheduledAt",
    "durationMin",
    "platform",
    "venue",
    "linkOrRecording",
    "notes",
    "status",
    "cancelReason",
  ],
  fillIn: async (_db, row) => (isBlank(row.programmeId) ? { programmeId: RTT_PROGRAMME_ID } : {}),
  validate: sessionRules,
  guardMutation: heldSession,
  // The cancellation, as the database wants it (cancelled_at exactly when cancelled): stamped on the
  // update that cancels, cleared on the update that does not. A new session is never cancelled (validate).
  writeStamp: ({ userId, op, before, after }) => {
    if (op === "create" || !after) return {};
    if (after.status === "cancelled") return before?.status === "cancelled" ? {} : { cancelledAt: new Date(), cancelledByUserId: userId };
    return { cancelledAt: null, cancelledByUserId: null, cancelReason: null };
  },
  // A training subject's sessions re-uploaded after a partial import (csv.ts): the same title at the same
  // position under the same parent is the same row. The title leads because it is
  // what tells the rows of one parent apart, so a file of thousands is not
  // compared against itself in one lump. A cohort's sessions have no subject: the cohort tells them apart.
  duplicateKey: ["title", "rttSubjectId", "sequence", "cohortId"],
  // The way to a cohort session's attendance: /attendance lists sessions by RTT subject only.
  rowLinks: [{ key: "attendance", href: (r) => `/attendance/${String(r.id)}`, show: (r) => r.status !== "cancelled" }],
  describeRow: (r) => `rtt-session:${r.title ?? r.id}`,
};
