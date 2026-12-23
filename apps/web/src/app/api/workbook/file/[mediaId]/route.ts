// GET /api/workbook/file/[mediaId] -- the picture or PDF of a workbook media
// record (spec 174; plan E5, E6), streamed to someone who may see it
// (lib/workbook/files.ts). Proxied, never redirected to a signed URL. Everyone
// else gets 404, as for a record that does not exist; an opening that cannot be
// audited is 503 and nothing is served. The headers are the document route's.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { apiRateLimit, requireApiSession } from "@/lib/api-guards";
import { openMediaFile } from "@/lib/workbook/files";

export const dynamic = "force-dynamic";

const CODE: Record<number, string> = { 404: "not_found", 502: "object_unavailable", 503: "audit_unavailable" };

export async function GET(_req: Request, { params }: { params: Promise<{ mediaId: string }> }) {
  const gate = await requireApiSession();
  if (gate.response) return gate.response;
  const { mediaId } = await params;
  // A page with several pictures asks for each, every time it is shown.
  const limited = await apiRateLimit("workbook-file", gate.session.user.id, 120, 10 * 60_000);
  if (limited) return limited;

  const item = await openMediaFile(db, { id: gate.session.user.id, role: gate.session.user.role }, mediaId);
  if (item.status !== 200) return NextResponse.json({ error: CODE[item.status] }, { status: item.status });
  return new NextResponse(item.body, {
    status: 200,
    headers: {
      "Content-Type": item.type,
      "Content-Length": String(item.size),
      "Content-Disposition": `inline; filename="${item.filename}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
