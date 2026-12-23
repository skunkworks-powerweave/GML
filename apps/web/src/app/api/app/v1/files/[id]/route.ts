// DELETE /api/app/v1/files/{id}: take a file off her draft, from the phone, by
// the website's own rules (lib/workbook/files.ts). The contract is
// api-contracts/app/files.ts.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { fileWhere, type FileRemoved } from "@gml/shared/api-contracts/app/files";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { isUuid } from "@/lib/ids";
import { draftNow, removeUpload } from "@/lib/workbook/files";
import { answered } from "../../shown";

export const dynamic = "force-dynamic";

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const userId = gate.session.user.id;
  const limited = await apiRateLimit("app-files", userId, 20, 10 * 60_000);
  if (limited) return limited;

  return answered("files/[id]", async () => {
    const fileId = (await params).id.toLowerCase();
    const where = fileWhere.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!isUuid(fileId) || !where.success) return appError("bad_request", 400);
    const removed = await removeUpload(db, userId, { ...where.data, fileId });
    if (!removed.ok) return appError(removed.error, removed.error === "not_found" ? 404 : 409);
    const answer: FileRemoved = await draftNow(db, userId, where.data.activityId, where.data.enrolmentId);
    return NextResponse.json(answer, { headers: { "Cache-Control": "private, no-store" } });
  });
}
