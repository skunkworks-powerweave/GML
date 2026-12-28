// A participant's MEL tasks (MEL M4): her consent form, the baseline and the
// endline questionnaire, each with where it stands for HER. Read-only; the
// states come from the same functions the pages and actions use (consent from
// lib/programmes/progress, availability from lib/mel/survey), so a task shown
// as open is one she can in fact open, and one shown as closed is closed.

import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { ASCEND_PROGRAMME_ID, programmeEnrolments } from "@gml/db/schema";
import { SURVEY_KINDS, type SurveyKind } from "@gml/shared/mel/questionnaire";
import { surveyView } from "@/lib/mel/survey";
import { myParticipant } from "@/lib/programmes/participant";
import { consentFor } from "@/lib/programmes/progress";
import type { Db } from "@/lib/visibility";

export type TaskKey = "consent" | SurveyKind;
export type TaskState =
  | "not_started"
  | "in_progress"
  | "submitted"
  | "awaiting_verification"
  | "verified"
  | "rejected"
  | "not_yet_available"
  | "closed"
  | "consent_needed";
export type TaskAction = "open" | "start" | "continue" | "view" | null;
export type ParticipantTask = { key: TaskKey; state: TaskState; action: TaskAction; href: string };

/** Her tasks, or null when she has no active profile or no ASCEND enrolment at all (nothing is asked of her). */
export async function participantTasks(db: Db, userId: string): Promise<ParticipantTask[] | null> {
  const me = await myParticipant(db, userId);
  if (!me) return null;
  const [enrolled] = await db
    .select({ id: programmeEnrolments.id })
    .from(programmeEnrolments)
    .where(and(eq(programmeEnrolments.ascendParticipantId, me.id), eq(programmeEnrolments.programmeId, ASCEND_PROGRAMME_ID), inArray(programmeEnrolments.status, ["active", "paused", "completed", "not_completed"])))
    .limit(1);
  if (!enrolled) return null;

  const consent = await consentFor(db, me.id, ASCEND_PROGRAMME_ID);
  const tasks: ParticipantTask[] = [
    {
      key: "consent",
      state: consent.state === "none" ? "not_started" : consent.state === "received" ? "awaiting_verification" : consent.state === "verified" ? "verified" : "rejected",
      action: consent.state === "none" || consent.state === "rejected" ? "open" : consent.source === "digital" ? "view" : null,
      href: "/programmes/consent",
    },
  ];
  for (const kind of SURVEY_KINDS) {
    const v = await surveyView(db, userId, kind);
    const href = `/programmes/survey/${kind}`;
    if (v.state === "submitted") tasks.push({ key: kind, state: "submitted", action: "view", href });
    else if (v.state === "open") {
      const started = v.response !== null && Object.keys(v.response.answers).length > 0;
      tasks.push({ key: kind, state: started ? "in_progress" : "not_started", action: started ? "continue" : "start", href });
    } else if (v.state === "blocked") {
      // Not enrolled now but enrolled once (a completed cohort): the endline is hers to see only if she has it; skip the rest.
      if (v.reason === "not_enrolled") continue;
      tasks.push({ key: kind, state: v.reason, action: v.reason === "consent_needed" ? "open" : null, href: v.reason === "consent_needed" ? "/programmes/consent" : href });
    }
  }
  return tasks;
}
