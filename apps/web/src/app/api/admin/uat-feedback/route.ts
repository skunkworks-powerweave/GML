// GET /api/admin/uat-feedback -- every tester's feedback as CSV. Super admin
// only, and no tester account is one (the project owner is): one tester never
// reads another's. 404 when UAT feedback is off.

import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/api-guards";
import { recordAudit } from "@/lib/audit";
import { csvDownload } from "@/lib/teaching/csv";
import { feedbackOn, readFeedback } from "@/lib/uat/feedback";

export async function GET() {
  const gate = await requireApiRole(["super_admin"]);
  if (gate.response) return gate.response;
  if (!feedbackOn()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const rows = await readFeedback();
  const audited = await recordAudit({ action: "uat_feedback.export", entityType: "uat_feedback", entityId: "all", metadata: { rows: rows.length } });
  if (audited === false) return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  const fields = ["at", "version", "account", "role", "screen", "testId", "kind", "comment", "device"];
  return csvDownload("uat-feedback.csv", fields, rows as unknown as Array<Record<string, string>>);
}
