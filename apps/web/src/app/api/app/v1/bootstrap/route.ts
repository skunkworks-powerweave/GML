// Everything small the phone app needs (spec 174, F3): who she is, her
// enrolments with their activities and her own work, her notes, sessions and
// tasks. The same functions as the website's pages, for the login behind the
// token; no id is taken from the request.
//
// Not here: saved copies (they come with the first sync), consent, the
// questionnaire, and RTT learning (its own routes).

import { NextResponse } from "next/server";
import type { BootstrapResponse } from "@gml/shared/api-contracts/app/bootstrap";
import { apiRateLimit, requireApiSession } from "@/lib/api-guards";
import { decidableTypes } from "@/lib/approvals";
import { myRecord, type RecordQuiz } from "@/lib/learning/record";
import { myTasks } from "@/lib/programmes/assignments";
import { ordinaryTasks } from "@/lib/programmes/ordinary-tasks";
import { myParticipant, participantSessions } from "@/lib/programmes/participant";
import { myAssessments } from "@/lib/quizzes/programme";
import { answered, iso, learningOf, notesOf, offlineUntil, snapshot } from "../shown";

export const dynamic = "force-dynamic";

const taken = (list: RecordQuiz[]) => list.map((q) => ({ title: q.title, passed: q.passed, attempts: q.attempts, lastAt: q.lastAt.toISOString() }));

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
      const rec = await myRecord(tx, { id: userId, role });
      const tasks = await myTasks(tx, userId);

      return {
        serverTime: now.toISOString(),
        offlineUntil: offlineUntil(now),
        user: { id: userId, name, email, role },
        participant: me && { fullName: me.fullName, hindiName: me.hindiName },
        record: {
          programmes: rec.programmes.map((r) => ({
            enrolmentId: r.enrolmentId,
            programmeName: r.programmeName,
            cohortLabel: r.cohortLabel,
            status: r.status,
            attended: r.attended,
            held: r.sessions.held,
            phases: r.phases.map((ph) => ({ label: ph.label, status: ph.status })),
          })),
          workbook: rec.workbook.map((w) => ({ title: w.title, reviewed: w.reviewed, versionNo: w.versionNo, date: w.date.toISOString() })),
          assignments: rec.assignments.map((a) => ({ id: a.id, title: a.title, status: a.status, at: a.at.toISOString() })),
          ...(rec.learning && {
            learning: {
              lessonsDone: rec.learning.roll.lessonsDone,
              lessonsTotal: rec.learning.roll.lessonsTotal,
              subjects: rec.learning.subjects.map(({ subjectId, subjectName, termName, phaseLabel, ...counts }) => ({ id: subjectId, name: subjectName, term: termName, phase: phaseLabel, ...counts })),
            },
          }),
          ...(rec.quizzes.length > 0 && { quizzes: taken(rec.quizzes) }),
          ...(rec.assessments.length > 0 && { assessments: taken(rec.assessments) }),
        },
        reviewer: (await decidableTypes(tx, { id: userId, role })).includes("assignment_submission"),
        enrolments,
        myTasks: await ordinaryTasks(tx, userId, tasks),
        assessments: await myAssessments(tx, userId),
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
        tasks: tasks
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
