// Signing in, going on and signing out from the phone app (spec 174, F3).
//
// The website's sign-in with the tokens in the answer: the same limits, the
// same refusals and the same audit rows (app/login/actions.ts). Tokens are in
// the answer's body and nowhere else: no cookie, no log line, no audit row.

import { NextResponse } from "next/server";
import { sessionRequest, type SessionResponse } from "@gml/shared/api-contracts/app/session";
import { endBearerSession, refreshTokens, signInForTokens } from "@/auth";
import { appApiOff, appError, appTooOld, bearerToken, requireApiSession } from "@/lib/api-guards";
import { readJsonBody } from "@/lib/api-json";
import { recordAudit } from "@/lib/audit";
import { recordSignIn, recordSignInFailure } from "@/lib/sign-in-events";
import { answered } from "../shown";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;
const STATUS = {
  invalid_credentials: 401,
  unauthenticated: 401,
  inactive: 403,
  email_not_confirmed: 403,
  rate_limited: 429,
  unavailable: 503,
} as const;

export async function POST(request: Request) {
  const off = appApiOff();
  if (off) return off;
  const read = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
  if (read.response) return read.response;
  const asked = sessionRequest.safeParse(read.body);
  if (!asked.success) return appError("missing_fields", 400);
  // Going on is not refused: an app that is too old still has to be able to sign out, and its session must not be lost.
  const old = "email" in asked.data ? appTooOld(request) : null;
  if (old) return old;

  return answered("session", async () => {
    const { data } = asked;
    const got = "refreshToken" in data ? await refreshTokens(data.refreshToken) : await signInForTokens(data.email, data.password);
    if (got.error) {
      // As loginAction: only an attempt that reached the credential check is recorded.
      if ("email" in data && got.error !== "rate_limited" && got.error !== "unavailable") await recordSignInFailure(data.email, got.error);
      return appError(got.error, STATUS[got.error]);
    }
    // New tokens leave only when the guard of every other route lets them in.
    const gate = await requireApiSession(new Request(request.url, { headers: { authorization: `Bearer ${got.tokens.accessToken}` } }), "anyVersion");
    if (gate.response) {
      if ("email" in data) {
        // A session nobody was given. (After a refresh it stays: a database that is away signs nobody out.)
        await endBearerSession(got.tokens.accessToken);
        if (gate.response.status === 403) await recordSignInFailure(data.email, "password_change_required");
      }
      return gate.response;
    }
    const { id, name, email, role } = gate.session.user;
    if ("email" in data) await recordSignIn(id, "password");
    return NextResponse.json({ ...got.tokens, user: { id, name, email, role } } satisfies SessionResponse, { headers: { "Cache-Control": "private, no-store" } });
  });
}

/** Ends this phone's session at the provider, and no other; also for somebody who has to change the password first. */
export async function DELETE(request: Request) {
  const gate = await requireApiSession(request, "leaving");
  if (gate.response) return gate.response;
  if (!(await endBearerSession(bearerToken(request)!))) return appError("unavailable", 503);
  const { id } = gate.session.user;
  await recordAudit({ action: "auth.sign_out", entityType: "user", entityId: id, userId: id });
  return new NextResponse(null, { status: 204 });
}
