// One request as /approvals/{id} shows it: openApproval decides whether she may
// see it, submissionForReview what of the attempt is shown.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import type { ReviewResponse } from "@gml/shared/api-contracts/app/ascend";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { openApproval } from "@/app/(authenticated)/approvals/data";
import { decisionsFor } from "@/lib/approvals";
import { isUuid } from "@/lib/ids";
import { recordAnswersRead, submissionForReview } from "@/lib/programmes/submission";
import { answered } from "../../shown";
import { notReviewer } from "../queue";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-reviews", userId, 60, 60_000);
  if (limited) return limited;
  const { id } = await params;

  return answered("reviews", async () => {
    const actor = { id: userId, role };
    const refused = await notReviewer(actor);
    if (refused) return refused;
    const opened = isUuid(id) ? await openApproval(db, actor, id) : null;
    if (opened?.approval.itemType !== "assignment_submission") return appError("not_found", 404);
    const attempt = await submissionForReview(db, opened.approval.itemId);
    if (!attempt) return appError("not_found", 404);
    await recordAnswersRead(attempt, userId);
    const { approval, grant } = opened;
    const body: ReviewResponse = {
      id: approval.id,
      status: approval.status,
      own: approval.submittedByUserId === userId,
      decisions: [...decisionsFor(approval.itemType, grant)],
      note: approval.note,
      comment: approval.comment,
      submittedAt: approval.submittedAt.toISOString(),
      attempt: {
        title: attempt.title,
        instructions: attempt.instructions,
        who: attempt.who,
        number: attempt.attempt,
        status: attempt.status,
        body: attempt.body,
        linkUrl: attempt.linkUrl,
        withheld: attempt.withheld,
        version: attempt.version,
        answers: attempt.answers,
        files: attempt.evidence.map((e) => ({ id: e.id, name: e.name, type: e.type })),
        earlier: attempt.earlier.map((e) => ({ number: e.attempt, status: e.status, feedback: e.feedback })),
      },
    };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
