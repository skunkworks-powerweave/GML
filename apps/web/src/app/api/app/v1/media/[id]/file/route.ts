// The picture or PDF of a workbook media record, for the phone app: the website's
// route (api/workbook/file/[mediaId]) asked with the app's token. The same rule
// for who may (lib/workbook/files.ts), the same record of each opening, and
// nothing on the way may keep the answer. The phone holds it only
// while it is shown, or asks with `?keep=1` for one whose record lets it stay on
// the phone: a document is never given a link that works without her token.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { openMediaFile } from "@/lib/workbook/files";

export const dynamic = "force-dynamic";

const CODE: Record<number, string> = { 404: "not_found", 502: "object_unavailable", 503: "audit_unavailable" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  // As the website's: a page with several pictures asks for each, every time it is shown.
  const limited = await apiRateLimit("app-file", gate.session.user.id, 120, 10 * 60_000);
  if (limited) return limited;

  const { id } = await params;
  const keeping = new URL(request.url).searchParams.has("keep");
  const item = await openMediaFile(db, { id: gate.session.user.id, role: gate.session.user.role }, id, { keeping });
  if (item.status !== 200) return appError(CODE[item.status]!, item.status);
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
