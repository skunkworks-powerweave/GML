// A reading's PDF on the phone: the website's rule, audit row and bytes (lib/rtt/reading-open.ts), with her token. To
// read it now, only withdrawn rights refuse it; with ?keep=1, the record has to say it may be kept.

import { db } from "@gml/db";
import { LEGACY_ROLES } from "@gml/shared/auth/roles";
import { apiRateLimit, appError, requireApiRole } from "@/lib/api-guards";
import { isUuid } from "@/lib/ids";
import { sendReading, shownReading } from "@/lib/rtt/reading-open";
import { readingRights, refusal } from "../../../../rtt-shown";
import { answered } from "../../../../shown";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiRole(LEGACY_ROLES, request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-rtt-reading", userId, 120, 10 * 60_000);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return appError("not_found", 404);
  const keeping = new URL(request.url).searchParams.has("keep");

  return answered("rtt reading", async () => {
    const reading = await shownReading(db, { id: userId, role }, id);
    if (!reading) return appError("not_found", 404);
    const no = refusal(await readingRights(db, reading.fileKey), keeping);
    if (no) return no;
    const res = await sendReading(id, reading, userId);
    // What may not be kept must not stay in the cache of the phone's network layer either.
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  });
}
