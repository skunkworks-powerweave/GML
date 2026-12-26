// What a login's programme work puts on Home (spec 172): the sessions she is
// staffed on, and what an ASCEND participant owes -- her consent form and her
// tasks. A member's whole dashboard is these; a teacher with such work sees
// them after her own, and a teacher with neither gets none (no rows, so her
// Home is what it was).
//
// Nothing here is a new rule: the staff duties are lib/training/access.ts's,
// the participant's rows are lib/programmes' (participant, progress,
// assignments), and each row links to the page that settles it. No duty marks
// attendance (AP-D: GML administrators record it), so no row asks for marks.

import { and, inArray, ne } from "drizzle-orm";
import { db } from "@gml/db";
import { ASCEND_PROGRAMME_ID, rttSessions } from "@gml/db/schema";
import { getTranslations } from "next-intl/server";
import { actorIsParticipant, actorTrainingContext } from "@/lib/guards";
import { participantTasks } from "@/lib/mel/tasks";
import { myTasks } from "@/lib/programmes/assignments";
import { myParticipant } from "@/lib/programmes/participant";
import { consentFor } from "@/lib/programmes/progress";
import type { LiveDuty } from "@/lib/training/access";

type Translate = Awaited<ReturnType<typeof getTranslations>>;
/** `id` is the row's React key: text and link repeat (two tasks of one title, one link), what a row is about does not. */
export type ProgrammeTodo = { id: string; text: string; href: string };

async function staffTodos(t: Translate, userId: string, when: (d: Date) => string): Promise<ProgrammeTodo[]> {
  const { duties } = await actorTrainingContext(userId).catch(() => ({ duties: [] as LiveDuty[] }));
  if (!duties.length) return [];
  const todos: ProgrammeTodo[] = [{ id: "sessions", text: t("todos.trainingSessions", { count: duties.length }), href: "/training" }];

  // A cancelled session is not coming up.
  const dated = (
    await db
      .select({ id: rttSessions.id, title: rttSessions.title, scheduledAt: rttSessions.scheduledAt })
      .from(rttSessions)
      .where(and(inArray(rttSessions.id, duties.map((d) => d.sessionId)), ne(rttSessions.status, "cancelled")))
  ).flatMap((s) => (s.scheduledAt ? [{ ...s, scheduledAt: s.scheduledAt }] : []));
  dated.sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
  const now = new Date();

  const next = dated.find((s) => s.scheduledAt >= now);
  if (next) todos.push({ id: `next:${next.id}`, text: t("todos.nextSession", { title: next.title, date: when(next.scheduledAt) }), href: "/training" });
  return todos;
}

async function participantTodos(t: Translate, userId: string): Promise<ProgrammeTodo[]> {
  if (!(await actorIsParticipant(userId).catch(() => false))) return [];
  const me = await myParticipant(db, userId);
  if (!me) return [];
  const consent = await consentFor(db, me.id, ASCEND_PROGRAMME_ID);

  const todos: ProgrammeTodo[] = [];
  const mel = await getTranslations("mel");
  // Her questionnaires, only while she can answer them (lib/mel/tasks.ts: the same availability the pages enforce).
  for (const k of (await participantTasks(db, userId)) ?? []) {
    if (k.key === "consent" || (k.action !== "start" && k.action !== "continue")) continue;
    todos.push({ id: `mel:${k.key}`, text: mel(`tasks.todo.${k.key}_${k.action}`), href: k.href });
  }
  // Her consent form is her own page's to send (/programmes); a pending or verified one asks nothing.
  if (consent.state === "none" || consent.state === "rejected") {
    todos.push({ id: "consent", text: t(consent.state === "none" ? "todos.consentNone" : "todos.consentRejected"), href: "/programmes" });
  }
  return todos;
}

/**
 * What her assignments ask of her, for ANY login with an enrolment: an RTT teacher's
 * (programme-wide or her cohort's) as well as an ASCEND participant's. These were once
 * built only for a participant, so a teacher's tasks never reached her Home (and
 * /programmes/assignments, which already serves her, had no link).
 */
async function assignmentTodos(t: Translate, userId: string): Promise<ProgrammeTodo[]> {
  const enrolments = await myTasks(db, userId);
  const todos: ProgrammeTodo[] = [];
  for (const e of enrolments) {
    const open = e.status === "active" || e.status === "paused";
    for (const k of e.tasks) {
      const last = k.latest;
      // Seen finished on paper, or exempt: nothing left to ask, unless a trainer has sent the digital work back.
      if (k.settled && last?.status !== "changes_requested") continue;
      // The same task can sit in two of her enrolments (a programme-wide one).
      const id = `task:${e.enrolmentId}:${k.assignmentId}`;
      // A workbook task is done on its activity's page (`k.href`); an optional one says so.
      const push = (text: string, href: string) => todos.push({ id, text: k.optional ? t("todos.optional", { text }) : text, href: k.href ?? href });
      // Sent back, or begun and not sent: its attempt page. Never begun: the list, where it is started.
      if (last?.status === "changes_requested" && k.canStart) {
        push(t("todos.taskChanges", { title: k.title }), `/programmes/assignments/${last.id}`);
      } else if (last?.status === "draft" && open) {
        push(t("todos.taskDraft", { title: k.title }), `/programmes/assignments/${last.id}`);
      } else if (!last && k.canStart) {
        push(t("todos.taskStart", { title: k.title }), "/programmes/assignments");
      }
    }
  }
  return todos;
}

/** The rows for this login's staff duties, participant record and assignments; none for a login with none of them. */
export async function programmeTodos(t: Translate, userId: string, when: (d: Date) => string): Promise<ProgrammeTodo[]> {
  return [...(await staffTodos(t, userId, when)), ...(await participantTodos(t, userId)), ...(await assignmentTodos(t, userId))];
}
