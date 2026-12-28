// One RTT lesson (spec 174, F16 R3), read as the website's lesson page reads it
// (lib/rtt/lesson-view.ts): its stored Markdown, previous and next, her tick.
// The video is only named. A lesson of a subject she is not shown answers as
// one that does not exist.

import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@gml/db";
import { rttLessons, rttModules } from "@gml/db/schema";
import { LEGACY_ROLES } from "@gml/shared/auth/roles";
import type { RttLessonResponse } from "@gml/shared/api-contracts/app/rtt";
import { apiRateLimit, appError, requireApiRole } from "@/lib/api-guards";
import { isUuid } from "@/lib/ids";
import { lessonHash, lessonView } from "@/lib/rtt/lesson-view";
import { answered } from "../../../shown";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiRole(LEGACY_ROLES, request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  // A phone catching up asks for each changed lesson of a subject in turn.
  const limited = await apiRateLimit("app-rtt-lesson", userId, 300, 60_000);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return appError("not_found", 404);

  return answered("rtt lesson", async () => {
    const [of] = await db
      .select({ subjectId: rttModules.rttSubjectId })
      .from(rttLessons)
      .innerJoin(rttModules, eq(rttModules.id, rttLessons.rttModuleId))
      .where(eq(rttLessons.id, id))
      .limit(1);
    const view = of && (await lessonView(db, { id: userId, role }, of.subjectId, id));
    if (!view) return appError("not_found", 404);
    const { subject, nav, lesson, done, video } = view;
    const body: RttLessonResponse = {
      id: lesson.id,
      subjectId: subject.id,
      subjectName: subject.name,
      moduleId: lesson.moduleId,
      moduleSequence: lesson.moduleSequence,
      moduleTitle: lesson.moduleTitle,
      title: lesson.title,
      body: lesson.bodyMd,
      hash: lessonHash(lesson),
      position: nav.index + 1,
      total: nav.total,
      previousId: nav.prev?.id ?? null,
      nextId: nav.next?.id ?? null,
      done: done.lessons.has(lesson.id),
      // A video has no title of its own: the lesson's.
      video: video ? { id: video.id, title: lesson.title, kind: "video" } : null,
    };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
