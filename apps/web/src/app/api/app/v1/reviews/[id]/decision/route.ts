// A decision on an attempt, taken by decideApproval as the website's buttons
// are: the role or scope, never her own, a comment unless approved, once.

import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { approvals } from "@gml/db/schema";
import { decisionRequest } from "@gml/shared/api-contracts/app/ascend";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { readJsonBody } from "@/lib/api-json";
import { decideApproval, type ApprovalResult } from "@/lib/approvals";
import { isUuid } from "@/lib/ids";
import { answered } from "../../../shown";
import { notReviewer } from "../../queue";

export const dynamic = "force-dynamic";

/** not_pending and already_pending are a 409. */
const STATUS: Partial<Record<Extract<ApprovalResult, { ok: false }>["error"], number>> = {
  not_allowed: 403, own_request: 403, decision_not_allowed: 403, comment_required: 400, not_found: 404,
};

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-review-decision", userId, 30, 60_000);
  if (limited) return limited;
  const { id } = await params;
  const read = await readJsonBody(request, { maxBytes: 64 * 1024 });
  if (read.response) return read.response;

  return answered("reviews/decision", async () => {
    const actor = { id: userId, role };
    const refused = await notReviewer(actor);
    if (refused) return refused;
    const asked = decisionRequest.safeParse(read.body);
    if (!asked.success) return appError("invalid_request", 400);
    const [row] = isUuid(id) ? await db.select({ type: approvals.itemType }).from(approvals).where(eq(approvals.id, id)).limit(1) : [];
    if (row?.type !== "assignment_submission") return appError("not_found", 404);
    const r = await decideApproval(db, { approvalId: id, actor, ...asked.data });
    if (!r.ok) return appError(r.error, STATUS[r.error] ?? 409);
    return NextResponse.json({ decision: asked.data.decision }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
