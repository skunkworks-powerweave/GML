// Everything small the phone app needs (spec 174, F3): who she is, her
// enrolments with their activities and her own work, her notes, sessions and
// tasks. The same functions as the website's pages, for the login behind the
// token; no id is taken from the request.
//
// Not here: saved copies (they come with the sync, WP 3.2), consent, the
// questionnaire, and the RTT programme (Phase 7).

import { NextResponse } from "next/server";
import { asc, eq, inArray } from "drizzle-orm";
import { cohorts, programmeEnrolments, programmes } from "@gml/db/schema";
import type { BootstrapResponse } from "@gml/shared/api-contracts/app/bootstrap";
import { apiRateLimit, requireApiSession } from "@/lib/api-guards";
import { appOfflineDays } from "@/lib/env";
import { myTasks } from "@/lib/programmes/assignments";
import { myParticipant, participantSessions } from "@/lib/programmes/participant";
import { myEnrolmentIds } from "@/lib/workbook/access";
import { myNotes } from "@/lib/workbook/notes";
import { workbookHome } from "@/lib/workbook/state";
import { answered, shownWork, snapshot, versionFacts } from "../shown";

export const dynamic = "force-dynamic";

type Module = NonNullable<BootstrapResponse["enrolments"][number]["workbook"]>["modules"][number];
type Activity = Module["activities"][number];
type Shown = Awaited<ReturnType<typeof shownWork>>[number];

const DAY_MS = 86_400_000;
const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

function workOf({ work: { attempts, progress } }: Shown): Activity["work"] {
  const latest = attempts.at(-1);
  return {
    attempt: latest?.attempt ?? 0,
    status: latest?.status ?? null,
    revision: latest?.status === "draft" ? latest.revision : 0,
    answers: (latest?.answers ?? {}) as NonNullable<Activity["work"]>["answers"],
    submittedAt: iso(latest?.submittedAt),
    feedback: attempts.findLast((a) => a.feedback)?.feedback ?? null,
    progressRevision: progress?.revision ?? 0,
    parts: (progress?.parts ?? []) as string[],
    resume: (progress?.resume ?? {}) as NonNullable<Activity["work"]>["resume"],
    startedAt: iso(progress?.startedAt),
    doneAt: iso(progress?.doneAt),
  };
}

export async function GET(request: Request) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const { id: userId, name, email, role } = gate.session.user;
  const limited = await apiRateLimit("app-bootstrap", userId, 30, 60_000);
  if (limited) return limited;

  return answered("bootstrap", async () => {
    const body = await snapshot(async (tx): Promise<BootstrapResponse> => {
      const now = new Date();
      const me = await myParticipant(tx, userId);
      const enrolments = await tx
        .select({ id: programmeEnrolments.id, programmeName: programmes.name, cohortLabel: cohorts.label, status: programmeEnrolments.status })
        .from(programmeEnrolments)
        .innerJoin(programmes, eq(programmes.id, programmeEnrolments.programmeId))
        .innerJoin(cohorts, eq(cohorts.id, programmeEnrolments.cohortId))
        .where(inArray(programmeEnrolments.id, myEnrolmentIds(userId)))
        .orderBy(asc(programmeEnrolments.enrolledOn), asc(programmeEnrolments.id));
      const home = await workbookHome(tx, userId);
      const shown = await shownWork(tx, userId);
      const facts = await versionFacts(tx, shown.map((s) => s.work.versionId));

      const activityOf = (enrolmentId: string, a: (typeof home)["enrolments"][number]["modules"][number]["activities"][number]): Activity => {
        const { activityId, versionId, title, reviewed, ...rest } = a;
        const mine = shown.find((s) => s.work.enrolment.id === enrolmentId && s.work.activity.id === activityId);
        const version = facts.get(versionId);
        return {
          ...rest,
          id: activityId,
          title,
          reviewed,
          donePolicy: a.donePolicy as Activity["donePolicy"],
          sessionPhase: a.sessionPhase as Activity["sessionPhase"],
          opensAt: iso(a.opensAt),
          mode: mine?.mode ?? null,
          // Not open yet: its title and its day only, as on the website.
          version: mine && version ? { id: versionId, hash: version.hash(mine.mode), media: version.media.map((m) => m.id) } : null,
          work: mine ? workOf(mine) : null,
        };
      };

      const readable = new Set(shown.filter((s) => s.mode !== "own").map((s) => s.work.versionId));
      const media = new Map([...facts].flatMap(([versionId, v]) => (readable.has(versionId) ? v.media.map((m) => [m.id, m] as const) : [])));
      const own = new Set(enrolments.map((e) => e.id));

      return {
        serverTime: now.toISOString(),
        offlineUntil: new Date(now.getTime() + appOfflineDays() * DAY_MS).toISOString(),
        user: { id: userId, name, email, role },
        participant: me && { fullName: me.fullName, hindiName: me.hindiName },
        enrolments: enrolments.map((e) => {
          const workbook = home.enrolments.find((h) => h.enrolmentId === e.id);
          return {
            ...e,
            workbook: workbook
              ? {
                  current: workbook.current,
                  next: workbook.next,
                  added: workbook.added,
                  modules: workbook.modules.map(({ moduleId, activities, ...m }) => ({ ...m, id: moduleId, activities: activities.map((a) => activityOf(e.id, a)) })),
                }
              : null,
          };
        }),
        notes: (await myNotes(tx, userId)).map((n) => ({
          id: n.id,
          enrolmentId: n.enrolmentId,
          activityId: n.activityId,
          blockId: n.blockId,
          body: n.body,
          revision: n.revision,
          updatedAt: n.updatedAt.toISOString(),
        })),
        // `download` is filled by WP 3.4, which makes the file.
        media: [...media.values()].map((m) => ({ id: m.id, kind: m.kind, offlineAllowed: m.offlineAllowed, download: null })),
        sessions: me
          ? (await participantSessions(tx, me.id)).map((s) => ({
              id: s.id,
              title: s.title,
              scheduledAt: iso(s.scheduledAt),
              type: s.type,
              venue: s.venue,
              link: s.status === "cancelled" ? null : s.link,
              status: s.status,
              cohortLabel: s.cohort,
              mark: s.mark,
            }))
          : [],
        tasks: (await myTasks(tx, userId))
          .filter((e) => own.has(e.enrolmentId))
          .flatMap((e) =>
            e.tasks.map((k) => ({
              enrolmentId: e.enrolmentId,
              id: k.assignmentId,
              kind: k.kind,
              title: k.title,
              dueOn: k.dueOn,
              requiresReview: k.requiresReview,
              optional: k.optional,
              workbook: k.href !== null,
              canStart: k.canStart,
              latest: k.latest && { attempt: k.latest.attempt, status: k.latest.status, feedback: k.latest.feedback },
            })),
          ),
      };
    });
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
