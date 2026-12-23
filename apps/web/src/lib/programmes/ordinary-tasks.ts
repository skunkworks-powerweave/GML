// Her ordinary tasks, RTT and ASCEND, with what she has written, for the phone's
// bootstrap (WP 7.3). Which tasks are hers: myTasks. Workbook tasks are done on
// their activity and are not here.

import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { assignmentSubmissionFiles, assignmentSubmissions, assignments, files, programmeEnrolments, programmes } from "@gml/db/schema";
import type { MyTask } from "@gml/shared/api-contracts/app/bootstrap";
import { draftMark } from "../assignments";
import type { Db } from "../visibility";
import type { EnrolmentTasks } from "./assignments";

const ASCEND = "ASCEND";

export async function ordinaryTasks(db: Db, userId: string, mine: EnrolmentTasks[]): Promise<MyTask[]> {
  const listed = mine.flatMap((e) => e.tasks.filter((t) => t.href === null).map((t) => ({ ...t, enrolmentId: e.enrolmentId, programmeName: e.programmeName, status: e.status })));
  if (!listed.length) return [];
  const enrolmentIds = [...new Set(listed.map((t) => t.enrolmentId))];
  const [tasks, enrolled, attempts] = await Promise.all([
    db.select({ id: assignments.id, instructions: assignments.instructions, active: assignments.active }).from(assignments).where(inArray(assignments.id, listed.map((t) => t.assignmentId))),
    db.select({ id: programmeEnrolments.id, code: programmes.code }).from(programmeEnrolments).innerJoin(programmes, eq(programmes.id, programmeEnrolments.programmeId)).where(inArray(programmeEnrolments.id, enrolmentIds)),
    db.select().from(assignmentSubmissions).where(inArray(assignmentSubmissions.enrolmentId, enrolmentIds)).orderBy(asc(assignmentSubmissions.attempt)),
  ]);
  const ofTask = (t: (typeof listed)[number]) => attempts.filter((a) => a.enrolmentId === t.enrolmentId && a.assignmentId === t.assignmentId);
  const latest = listed.flatMap((t) => ofTask(t).at(-1)?.id ?? []);
  const held = latest.length
    ? await db
        .select({ submissionId: assignmentSubmissionFiles.submissionId, id: files.id, name: files.originalFilename, type: files.mimeType, size: files.sizeBytes })
        .from(assignmentSubmissionFiles)
        .innerJoin(files, eq(files.id, assignmentSubmissionFiles.fileId))
        .where(and(inArray(assignmentSubmissionFiles.submissionId, latest), isNull(files.deletedAt)))
        .orderBy(asc(assignmentSubmissionFiles.createdAt), asc(files.id))
    : [];

  return listed.map((t) => {
    const all = ofTask(t);
    const a = all.at(-1);
    const task = tasks.find((x) => x.id === t.assignmentId)!;
    const draft = a?.status === "draft" ? a : null;
    return {
      enrolmentId: t.enrolmentId,
      id: t.assignmentId,
      programmeName: t.programmeName,
      ascend: enrolled.find((e) => e.id === t.enrolmentId)?.code === ASCEND,
      kind: t.kind,
      title: t.title,
      instructions: task.instructions,
      dueOn: t.dueOn,
      requiresReview: t.requiresReview,
      canStart: t.canStart,
      // A draft she has open is hers to finish after the task was switched off, as on the website.
      open: (task.active || draft !== null) && (t.status === "active" || t.status === "paused"),
      seen: draftMark(draft?.attempt ?? (a?.attempt ?? 0) + 1, draft?.body, draft?.linkUrl),
      feedback: all.findLast((x) => x.feedback)?.feedback ?? null,
      latest: a
        ? { attempt: a.attempt, status: a.status, feedback: a.feedback, body: a.body, linkUrl: a.linkUrl, files: held.filter((f) => f.submissionId === a.id).map(({ submissionId: _, ...f }) => f) }
        : null,
    };
  });
}
