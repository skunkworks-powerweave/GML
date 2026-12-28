// The attempts that wait for this person's decision: listApprovals, as /approvals
// lists them. Her own are never among them.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import type { ReviewsResponse } from "@gml/shared/api-contracts/app/ascend";
import { apiRateLimit, requireApiSession } from "@/lib/api-guards";
import { listApprovals } from "@/lib/approvals";
import { answered } from "../shown";
import { notReviewer } from "./queue";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const { id, role } = gate.session.user;
  const limited = await apiRateLimit("app-reviews", id, 60, 60_000);
  if (limited) return limited;

  return answered("reviews", async () => {
    const refused = await notReviewer({ id, role });
    if (refused) return refused;
    const rows = await listApprovals(db, { id, role }, { itemType: "assignment_submission" });
    const body: ReviewsResponse = {
      items: rows.map((r) => ({ id: r.id, title: r.summary?.title ?? "", who: r.summary?.subtitle ?? null, sentBy: r.submittedBy, submittedAt: r.submittedAt.toISOString() })),
    };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
