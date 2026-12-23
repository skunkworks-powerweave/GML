// What of RTT she may keep on her phone (plan F6, F11): the reading PDFs and lesson videos of the subjects she is shown
// whose rights record allows it. The phone asks at each contact and removes what is no longer in the answer.

import { NextResponse } from "next/server";
import { LEGACY_ROLES } from "@gml/shared/auth/roles";
import type { RttMediaResponse } from "@gml/shared/api-contracts/app/rtt-media";
import { apiRateLimit, requireApiRole } from "@/lib/api-guards";
import { keepable } from "../../rtt-shown";
import { answered, snapshot } from "../../shown";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const gate = await requireApiRole(LEGACY_ROLES, request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-rtt-media", userId, 120, 60_000);
  if (limited) return limited;

  return answered("rtt media", async () => {
    const body: RttMediaResponse = { items: await snapshot((tx) => keepable(tx, { id: userId, role })) };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
