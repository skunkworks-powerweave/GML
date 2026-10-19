// What a login's programme work puts on Home (spec 172): the sessions she is
// staffed on and the attendance still to mark there, and what an ASCEND
// participant owes -- her consent form and her tasks. A member's whole
// dashboard is these; a teacher with such work sees them after her own, and a
// teacher with neither gets none (no rows, so her Home is what it was).
//
// Nothing here is a new rule: the staff duties are lib/training/access.ts's,
// the sheet is the attendance page's own roster (so "N not marked" is the
// number the sheet shows), the participant's rows are lib/programmes'
// (participant, progress, assignments), and each row links to the page that
// settles it.

import { and, inArray, ne } from "drizzle-orm";
import { db } from "@gml/db";
import { ASCEND_PROGRAMME_ID, rttSessions } from "@gml/db/schema";
import type { getTranslations } from "next-intl/server";
import { actorIsParticipant, actorTrainingContext } from "@/lib/guards";
import { myTasks } from "@/lib/programmes/assignments";
import { myParticipant } from "@/lib/programmes/participant";
import { consentFor } from "@/lib/programmes/progress";
import { markingSession, sessionRoster } from "@/lib/rtt/attendance";
import { DUTY_CAPABILITIES, type LiveDuty } from "@/lib/training/access";
import { cohortRoster } from "@/lib/training/attendance";

type Translate = Awaited<ReturnType<typeof getTranslations>>;
/** `id` is the row's React key: text and link repeat (two tasks of one title, one link), what a row is about does not. */
export type ProgrammeTodo = { id: string; text: string; href: string };

/** shortcut: only this many of the latest past sessions are checked (a roster read each); older ones stay on /training. Raise it if trainers keep more outstanding. */
const PAST_SESSIONS_CHECKED = 5;

/** People on the sheet at `duty`'s session with no mark -- the count /attendance/<id> shows as "not marked". */
async function notMarked(userId: string, duty: LiveDuty): Promise<number> {
  // A cohort's session has a cohort roster; an RTT session's roster is its subject's place. Never the marker herself.
  const roster = duty.cohortId
    ? await cohortRoster(db, { id: duty.sessionId, cohortId: duty.cohortId }, "support", userId)
    : await markingSession(db, duty.sessionId).then((s) => (s ? sessionRoster(db, s, "support", userId) : []));
  return roster.filter((r) => r.status === null).length;
}

async function staffTodos(t: Translate, userId: string, when: (d: Date) => string): Promise<ProgrammeTodo[]> {
  const { duties } = await actorTrainingContext(userId).catch(() => ({ duties: [] as LiveDuty[] }));
  if (!duties.length) return [];
  const todos: ProgrammeTodo[] = [{ id: "sessions", text: t("todos.trainingSessions", { count: duties.length }), href: "/training" }];

  // A cancelled session takes no marks and is not coming up.
  const dated = (
    await db
      .select({ id: rttSessions.id, title: rttSessions.title, scheduledAt: rttSessions.scheduledAt })
      .from(rttSessions)
      .where(and(inArray(rttSessions.id, duties.map((d) => d.sessionId)), ne(rttSessions.status, "cancelled")))
  ).flatMap((s) => (s.scheduledAt ? [{ ...s, scheduledAt: s.scheduledAt }] : []));
  dated.sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
  const now = new Date();

  // Past sessions where she marks attendance (a trainer's duty) and someone is still unmarked, latest first.
  const markers = new Map(duties.filter((d) => DUTY_CAPABILITIES[d.duty].includes("attendance.mark")).map((d) => [d.sessionId, d]));
  const past = dated.filter((s) => s.scheduledAt < now && markers.has(s.id)).reverse().slice(0, PAST_SESSIONS_CHECKED);
  const counts = await Promise.all(past.map((s) => notMarked(userId, markers.get(s.id)!)));
  past.forEach((s, i) => {
    if (counts[i]) todos.push({ id: `mark:${s.id}`, text: t("todos.markAttendance", { title: s.title, date: when(s.scheduledAt), count: counts[i] }), href: `/attendance/${s.id}` });
  });

  const next = dated.find((s) => s.scheduledAt >= now);
  if (next) todos.push({ id: `next:${next.id}`, text: t("todos.nextSession", { title: next.title, date: when(next.scheduledAt) }), href: "/training" });
  return todos;
}

async function participantTodos(t: Translate, userId: string): Promise<ProgrammeTodo[]> {
  if (!(await actorIsParticipant(userId).catch(() => false))) return [];
  const me = await myParticipant(db, userId);
  if (!me) return [];
  const [consent, enrolments] = await Promise.all([consentFor(db, me.id, ASCEND_PROGRAMME_ID), myTasks(db, userId)]);

  const todos: ProgrammeTodo[] = [];
  // Her consent form is her own page's to send (/programmes); a pending or verified one asks nothing.
  if (consent.state === "none" || consent.state === "rejected") {
    todos.push({ id: "consent", text: t(consent.state === "none" ? "todos.consentNone" : "todos.consentRejected"), href: "/programmes" });
  }
  for (const e of enrolments) {
    const open = e.status === "active" || e.status === "paused";
    for (const k of e.tasks) {
      const last = k.latest;
      // The same task can sit in two of her enrolments (a programme-wide one).
      const id = `task:${e.enrolmentId}:${k.assignmentId}`;
      // Sent back, or begun and not sent: its attempt page. Never begun: the list, where it is started.
      if (last?.status === "changes_requested" && k.canStart) {
        todos.push({ id, text: t("todos.taskChanges", { title: k.title }), href: `/programmes/assignments/${last.id}` });
      } else if (last?.status === "draft" && open) {
        todos.push({ id, text: t("todos.taskDraft", { title: k.title }), href: `/programmes/assignments/${last.id}` });
      } else if (!last && k.canStart) {
        todos.push({ id, text: t("todos.taskStart", { title: k.title }), href: "/programmes/assignments" });
      }
    }
  }
  return todos;
}

/** The rows for this login's staff duties and participant record; none for a login with neither. */
export async function programmeTodos(t: Translate, userId: string, when: (d: Date) => string): Promise<ProgrammeTodo[]> {
  return [...(await staffTodos(t, userId, when)), ...(await participantTodos(t, userId))];
}
