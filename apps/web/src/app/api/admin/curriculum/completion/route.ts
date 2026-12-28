// GET /api/admin/curriculum/completion -- the module completion report as a CSV
// (the rows of /admin/curriculum/completion). Programme admins and super admins;
// counts only, no names; audited; a byte order mark so Excel reads Hindi and
// Bhoti titles as UTF-8. Fails closed: a download whose audit row could not be
// written is refused (503), as the MEL export does.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { apiRateLimit, requireApiRole } from "@/lib/api-guards";
import { recordAudit } from "@/lib/audit";
import { moduleReport } from "@/lib/curriculum/tree";
import { csvDownload } from "@/lib/teaching/csv";

export const dynamic = "force-dynamic";

const FIELDS = ["phase", "term", "subject", "subject_active", "module_sequence", "module", "lessons", "teachers_started", "teachers_completed"];

export async function GET() {
  const gate = await requireApiRole(["programme_admin", "super_admin"]);
  if (gate.response) return gate.response;
  const limited = await apiRateLimit("curriculum-completion", gate.session.user.id, 30, 10 * 60_000);
  if (limited) return limited;

  const rows = await moduleReport(db);
  const audited = await recordAudit({
    action: "curriculum_report.exported",
    entityType: "curriculum_report",
    userId: gate.session.user.id,
    metadata: { rowCount: rows.length },
  });
  if (!audited) return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });

  return csvDownload(
    "module-completion.csv",
    FIELDS,
    rows.map((r) => ({
      phase: r.phase,
      term: r.term,
      subject: r.subject,
      subject_active: r.subjectActive ? "yes" : "no",
      module_sequence: String(r.moduleSequence),
      module: r.module,
      lessons: String(r.lessons),
      teachers_started: String(r.started),
      teachers_completed: r.lessons === 0 ? "" : String(r.completed),
    })),
  );
}
