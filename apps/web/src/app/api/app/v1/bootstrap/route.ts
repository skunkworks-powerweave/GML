// Everything small the phone app needs (spec 174, F3): who she is, her
// enrolments with their activities and her own work, her notes, sessions and
// tasks. The same functions as the website's pages, for the login behind the
// token; no id is taken from the request.
//
// Not here: saved copies (they come with the first sync), consent, the
// questionnaire, and the RTT programme (Phase 7).

import { NextResponse } from "next/server";
import type { BootstrapResponse } from "@gml/shared/api-contracts/app/bootstrap";
import { apiRateLimit, requireApiSession } from "@/lib/api-guards";
import { myTasks } from "@/lib/programmes/assignments";
import { myParticipant, participantSessions } from "@/lib/programmes/participant";
import { answered, iso, learningOf, notesOf, offlineUntil, snapshot } from "../shown";

export const dynamic = "force-dynamic";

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
      const { enrolments, media } = await learningOf(tx, userId);
      const own = new Set(enrolments.map((e) => e.id));

      return {
        serverTime: now.toISOString(),
        offlineUntil: offlineUntil(now),
        user: { id: userId, name, email, role },
        participant: me && { fullName: me.fullName, hindiName: me.hindiName },
        enrolments,
        notes: await notesOf(tx, userId),
        media,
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
