// POST /api/scorm/attempts/<package id> -- the SCORM runtime's LMSCommit and
// LMSFinish (lib/scorm/runtime.ts, sent by the player page).
//
// Every commit carries the SCO's whole persisted state, so the route is
// idempotent and a lost commit is repaired by the next. Nothing in the body
// is trusted:
//   - the learner is the signed-in user; a user id in the body is ignored;
//   - JSON only. A cross-site <form> can POST text/plain or form data with
//     the session cookie attached; it cannot send application/json without a
//     CORS preflight, which this route never answers;
//   - bounded, then validated field by field (lib/scorm/cmi.ts) -- a learner
//     can call window.API from the console, and the record is self-reported
//     exactly as SCORM 1.2 defines it;
//   - only a package the learner may launch (lib/scorm/store.ts) accepts one.
//
// Audited on LMSFinish only: a session commits many times, and the finish is
// the event staff read the record for (SM-1: attributable).

import { NextResponse } from "next/server";
import { sameOrigin } from "@/lib/request-body";
import { requireApiSession } from "@/lib/api-guards";
import { receiveScormCommit } from "@/lib/scorm/serve";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  // A browser request from another origin (a sibling subdomain is "same site",
  // so SameSite=Lax still sends the cookie) changes nothing here (production
  // release audit SEC-WEB-04).
  if (!sameOrigin(req)) return NextResponse.json({ error: "cross_origin" }, { status: 403 });
  const gate = await requireApiSession();
  if (gate.response) return gate.response;
  return receiveScormCommit(req, { id: gate.session.user.id, role: gate.session.user.role }, (await params).id);
}
