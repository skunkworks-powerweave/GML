// GET /api/documents/[id] -- a document (spec 172, AS-03), streamed to someone
// who may see it: the participant whose consent it is, or a programme admin
// (lib/documents.ts). Proxied, never redirected to a signed URL, so no link
// that works without a session ever exists. Everyone else gets 404, as for a
// document that does not exist; an erased one is 410; a view that cannot be
// audited is 503 and nothing is served.

import { NextResponse } from "next/server";
import { apiRateLimit, requireApiSession } from "@/lib/api-guards";
import { openDocument } from "@/lib/documents";
import { isUuid } from "@/lib/ids";

export const dynamic = "force-dynamic";

const CODE: Record<number, string> = { 404: "not_found", 410: "erased", 502: "object_unavailable", 503: "audit_unavailable" };

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiSession();
  if (gate.response) return gate.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const limited = await apiRateLimit("documents-view", gate.session.user.id, 60, 10 * 60_000);
  if (limited) return limited;

  const doc = await openDocument({ id: gate.session.user.id, role: gate.session.user.role }, id);
  if (doc.status !== 200) return NextResponse.json({ error: CODE[doc.status] }, { status: doc.status });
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
}
