// GET /api/admin/quizzes/[id]/results/export?cohort= -- the named results of a
// programme quiz as a CSV (spec 174, D9), as the page lists them. No answers,
// phone or email.
//
// Programme admins and super admins only; any other parameter is a 400; audited,
// and refused (503) when the audit row cannot be written.

import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@gml/db";
import { quizzes } from "@gml/db/schema";
import { apiRateLimit, requireApiRole } from "@/lib/api-guards";
import { recordAudit } from "@/lib/audit";
import { isUuid } from "@/lib/ids";
import { stampIst } from "@/lib/ist";
import { cohortResult } from "@/lib/quizzes/report";
import { csvDownload } from "@/lib/teaching/csv";

export const dynamic = "force-dynamic";

const FIELDS = ["participant_name", "cohort", "attempts", "best_score", "passed", "last_taken"];

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiRole(["programme_admin", "super_admin"]);
  if (gate.response) return gate.response;
  const limited = await apiRateLimit("quiz-results-export", gate.session.user.id, 30, 10 * 60_000);
  if (limited) return limited;
  const q = new URL(req.url).searchParams;
  const cohortId = q.get("cohort");
  // A mistyped name would be ignored and export everyone: refuse it.
  if ([...q.keys()].some((k) => k !== "cohort") || q.getAll("cohort").length > 1 || (cohortId !== null && !isUuid(cohortId))) {
    return NextResponse.json({ error: "invalid_filter" }, { status: 400 });
  }
  const { id } = await params;
  const [quiz] = isUuid(id) ? await db.select({ id: quizzes.id, programmeId: quizzes.programmeId }).from(quizzes).where(eq(quizzes.id, id)).limit(1) : [];
  if (!quiz?.programmeId) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const data = (await cohortResult(db, { id: quiz.id, programmeId: quiz.programmeId }, cohortId)).map((r) => ({
    participant_name: r.name,
    cohort: r.cohort,
    attempts: String(r.attempts),
    best_score: String(r.bestScore),
    passed: r.passed ? "yes" : "no",
    last_taken: stampIst(r.lastAt),
  }));
  // FAIL CLOSED: a file with names leaves only if it was recorded.
  const audited = await recordAudit({ action: "quiz.results_export", entityType: "quizzes", entityId: quiz.id, userId: gate.session.user.id, metadata: { rows: data.length, cohortId } });
  if (!audited) return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  return csvDownload("quiz-results.csv", FIELDS, data);
}
