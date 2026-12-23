// A private document for the phone: openDocument, as GET /api/documents/{id}
// (who may, the audit row, the statuses). Its limit is shared with the website's.

import { NextResponse } from "next/server";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { openDocument } from "@/lib/documents";
import { isUuid } from "@/lib/ids";
import { answered } from "../../shown";

export const dynamic = "force-dynamic";

const CODE: Record<number, string> = { 404: "not_found", 410: "erased", 502: "object_unavailable", 503: "audit_unavailable" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const { id } = await params;
  if (!isUuid(id)) return appError("not_found", 404);
  const limited = await apiRateLimit("documents-view", userId, 60, 10 * 60_000);
  if (limited) return limited;

  return answered("documents", async () => {
    const doc = await openDocument({ id: userId, role }, id);
    if (doc.status !== 200) return appError(CODE[doc.status]!, doc.status);
    return new NextResponse(doc.body, {
      status: 200,
      headers: {
        "Content-Type": doc.type,
        "Content-Length": String(doc.size),
        "Content-Disposition": `inline; filename="${doc.filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
