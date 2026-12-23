// One RTT subject (spec 174, F16 R2), read as the website's subject page reads
// it (lib/rtt/subject-view.ts). A subject she is not shown answers as one that
// does not exist. Teach-backs stay on the website.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { LEGACY_ROLES } from "@gml/shared/auth/roles";
import type { RttSubjectResponse } from "@gml/shared/api-contracts/app/rtt";
import { apiRateLimit, appError, requireApiRole } from "@/lib/api-guards";
import { isUuid } from "@/lib/ids";
import { subjectLessons } from "@/lib/learning/progress";
import { listSubjectAssessments } from "@/lib/rtt/assessments";
import { lessonHash } from "@/lib/rtt/lesson-view";
import { webLink } from "@/lib/rtt/links";
import { isReadingFileKey } from "@/lib/rtt/reading-file";
import { subjectOwn, subjectView } from "@/lib/rtt/subject-view";
import { subjectPackages } from "@/lib/scorm/store";
import { answered } from "../../../shown";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiRole(LEGACY_ROLES, request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-rtt-subject", userId, 120, 60_000);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return appError("not_found", 404);

  return answered("rtt subject", async () => {
    const viewer = { id: userId, role };
    const view = await subjectView(db, viewer, id);
    if (!view) return appError("not_found", 404);
    const { subject, term, phase, taughtIn, modules, sessions, readings } = view;
    const lessons = (await subjectLessons(db, id)).map((l) => ({ ...l, rttModuleId: l.moduleId }));
    const { lessonsByModule, done, attendance, resume } = await subjectOwn(db, userId, view, lessons);
    const assessments = await listSubjectAssessments(db, id, userId);
    const scorm = await subjectPackages(db, viewer, id);

    const body: RttSubjectResponse = {
      id: subject.id,
      name: subject.name,
      code: subject.code,
      active: subject.active,
      phase: phase?.label ?? null,
      term: term?.name ?? null,
      taughtIn: taughtIn?.name ?? null,
      resumeModuleId: resume?.id ?? null,
      modules: modules.map((m) => ({
        id: m.id,
        sequence: m.sequence,
        title: m.title,
        description: m.description,
        lessons: (lessonsByModule.get(m.id) ?? []).map((l) => ({ id: l.id, title: l.title, hash: lessonHash(l), done: done.lessons.has(l.id) })),
      })),
      readings: readings.map((r) => {
        // As the page: an uploaded PDF comes before the link; only a web link is one.
        const pdf = isReadingFileKey(r.fileKey);
        const url = pdf ? null : webLink(r.externalUrl);
        return { id: r.id, title: r.title, kind: pdf ? "pdf" : url ? "link" : "none", url, done: done.readings.has(r.id) };
      }),
      // Field by field: the row's `href` is the website's.
      assessments: assessments.map((q) => ({
        id: q.id,
        slug: q.slug,
        title: q.title,
        passThreshold: q.passThreshold,
        maxAttempts: q.maxAttempts,
        timeLimitSeconds: q.timeLimitSeconds,
        attempts: q.attempts,
        bestScore: q.bestScore,
        passed: q.passed,
        spent: q.spent,
      })),
      scorm: scorm.map((s) => ({ id: s.id, title: s.title, kind: "scorm", active: s.active, status: s.lessonStatus, scoreRaw: s.scoreRaw })),
      sessions: sessions.map((s) => ({
        id: s.id,
        title: s.title,
        type: s.type,
        scheduledAt: s.scheduledAt?.toISOString() ?? null,
        durationMin: s.durationMin,
        upcoming: s.isUpcoming,
        link: webLink(s.linkOrRecording),
        attendance: attendance.get(s.id) ?? null,
      })),
    };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
