// The RTT subjects she is shown, with her counts and what is next (spec 174,
// F16 R2), as the website's /rtt page: lib/rtt/scope.ts decides. For the roles
// that page admits (proxy.ts).

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { rttSubjects } from "@gml/db/schema";
import { LEGACY_ROLES } from "@gml/shared/auth/roles";
import type { RttHomeResponse } from "@gml/shared/api-contracts/app/rtt";
import { apiRateLimit, requireApiRole } from "@/lib/api-guards";
import { nextActivity } from "@/lib/learning/progress";
import { progressBySubject } from "@/lib/rtt/progress";
import { keptRttSubjects, rttScope } from "@/lib/rtt/scope";
import { answered } from "../shown";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const gate = await requireApiRole(LEGACY_ROLES, request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-rtt", userId, 60, 60_000);
  if (limited) return limited;

  return answered("rtt", async () => {
    const viewer = { id: userId, role };
    const scope = await rttScope(db, viewer);
    const rows = await progressBySubject(db, userId, scope.subjectWhere);
    const flags = new Map(
      (await db.select({ id: rttSubjects.id, code: rttSubjects.code, active: rttSubjects.active }).from(rttSubjects).where(scope.subjectWhere)).map((s) => [s.id, s]),
    );
    const kept = new Set(scope.teacherId ? (await keptRttSubjects(db, scope.teacherId)).map((s) => s.id) : []);
    const next = await nextActivity(db, viewer);
    const body: RttHomeResponse = {
      subjects: rows.map(({ subjectId, subjectName, termName, phaseLabel, ...progress }) => ({
        id: subjectId,
        name: subjectName,
        code: flags.get(subjectId)?.code ?? null,
        active: flags.get(subjectId)?.active ?? true,
        phase: phaseLabel,
        term: termName,
        kept: kept.has(subjectId),
        progress: scope.isStaff ? null : progress,
      })),
      next:
        next === null || next === "done"
          ? next
          : {
              kind: next.kind,
              subjectId: next.subjectId,
              subjectName: next.subjectName,
              title: next.title,
              // The website's address of it ends in what the phone needs: lesson id, quiz slug or SCORM id.
              ref: next.kind === "reading" ? null : next.href.split("/").pop()!,
            },
    };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
