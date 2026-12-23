// GET /api/admin/quizzes/[id]/report/export?version=n -- the question report of
// one version as a CSV (spec 174, D9): the same figures as the page, so nothing
// about fewer than 5 people, and no names.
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
import { questionReport } from "@/lib/quizzes/report";
import { csvDownload } from "@/lib/teaching/csv";

export const dynamic = "force-dynamic";

const FIELDS = ["version_no", "question_no", "question", "people", "percent_right", "most_chosen_wrong_option"];

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiRole(["programme_admin", "super_admin"]);
  if (gate.response) return gate.response;
  const limited = await apiRateLimit("quiz-report-export", gate.session.user.id, 30, 10 * 60_000);
  if (limited) return limited;
  const q = new URL(req.url).searchParams;
  const asked = q.get("version");
  if ([...q.keys()].some((k) => k !== "version") || q.getAll("version").length > 1 || (asked !== null && !/^\d{1,6}$/.test(asked))) {
    return NextResponse.json({ error: "invalid_filter" }, { status: 400 });
  }
  const { id } = await params;
  const [quiz] = isUuid(id) ? await db.select({ id: quizzes.id }).from(quizzes).where(eq(quizzes.id, id)).limit(1) : [];
  const report = quiz ? await questionReport(db, quiz.id, asked === null ? undefined : Number(asked)) : null;
  if (!quiz || !report?.version) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const { versionNo } = report.version;
  const data = report.rows.map((r) => ({
    version_no: String(versionNo),
    question_no: String(r.number),
    question: r.prompt,
    people: String(report.people),
    percent_right: r.right.kind === "percent" ? String(r.right.percent) : r.right.kind === "few_right" ? "fewer than 5 right" : "fewer than 5 wrong",
    most_chosen_wrong_option: r.wrong.kind === "option" ? r.options[r.wrong.index]! : r.wrong.kind === "few" ? "fewer than 5" : "none",
  }));
  const audited = await recordAudit({ action: "quiz.report_export", entityType: "quizzes", entityId: quiz.id, userId: gate.session.user.id, metadata: { versionNo, rows: data.length } });
  if (!audited) return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  return csvDownload(`quiz-question-report-version-${versionNo}.csv`, FIELDS, data);
}
