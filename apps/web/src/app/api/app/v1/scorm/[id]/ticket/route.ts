// POST /api/app/v1/scorm/{id}/ticket -- her phone asks to open an interactive
// module (WP 7.5). The answer is an address that works once, for 60 seconds;
// lib/scorm/launch.ts says what happens there. Only a module she may open on the
// website, for a role that has it there.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import type { ScormTicketResponse } from "@gml/shared/api-contracts/app/scorm";
import { LEGACY_ROLES } from "@gml/shared/auth/roles";
import { apiRateLimit, appError, bearerToken, requireApiRole } from "@/lib/api-guards";
import { isUuid } from "@/lib/ids";
import { issueTicket } from "@/lib/scorm/launch";
import { packageForViewer } from "@/lib/scorm/store";
import { answered } from "../../../shown";

export const dynamic = "force-dynamic";

/** The provider's id of the sign-in in this token, which the guard has just checked and found standing. */
const sessionOf = (token: string) => (JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as { session_id: string }).session_id;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiRole(LEGACY_ROLES, request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-scorm-ticket", userId, 20, 10 * 60_000);
  if (limited) return limited;
  return answered("scorm ticket", async () => {
    const { id } = await params;
    const pkg = isUuid(id) ? await packageForViewer(db, { id: userId, role }, id) : null;
    if (!pkg) return appError("not_found", 404);
    const ticket = await issueTicket({ userId, authSessionId: sessionOf(bearerToken(request)!) }, pkg.id);
    return NextResponse.json({ path: `/api/scorm/open?ticket=${ticket}` } satisfies ScormTicketResponse, { headers: { "Cache-Control": "private, no-store" } });
  });
}
