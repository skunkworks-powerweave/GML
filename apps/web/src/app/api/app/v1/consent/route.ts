// The consent form (MEL M2), online only: what /programmes/consent reads and
// submitDigitalConsent. The signature there is a typed name, so the phone can
// take all of it. Reading a form already sent stays on the website.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { ASCEND_PROGRAMME_ID } from "@gml/db/schema";
import type { ConsentResponse, ConsentSent } from "@gml/shared/api-contracts/app/ascend";
import { CONSENT_CHROME } from "@gml/shared/mel/consent-form-chrome";
import { CONSENT_FORM_CONTENT } from "@gml/shared/mel/consent-form-content";
import { apiRateLimit, appError, requireApiRole, requireApiSession } from "@/lib/api-guards";
import { readJsonBody } from "@/lib/api-json";
import { toIstDate } from "@/admin/dates";
import { submitDigitalConsent, type SubmitError } from "@/lib/mel/consent";
import { consentPrefill, myParticipant, openEnrolment } from "@/lib/programmes/participant";
import { consentFor } from "@/lib/programmes/progress";
import { answered } from "../shown";

export const dynamic = "force-dynamic";

const STATUS: Partial<Record<SubmitError, number>> = { forbidden: 403, not_found: 404, failed: 503 };
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const { id: userId, email } = gate.session.user;
  const limited = await apiRateLimit("app-consent", userId, 30, 60_000);
  if (limited) return limited;

  return answered("consent", async () => {
    const me = await myParticipant(db, userId);
    if (!me) return appError("not_found", 404);
    const [consent, open] = await Promise.all([consentFor(db, me.id, ASCEND_PROGRAMME_ID), openEnrolment(db, me.id)]);
    const asked = consent.state === "none" || consent.state === "rejected";
    const body: ConsentResponse = {
      state: consent.state,
      reviewNote: consent.state === "rejected" ? consent.reviewNote : null,
      enrolled: Boolean(open),
      signedOn: toIstDate(new Date()),
      form: asked && open ? { content: CONSENT_FORM_CONTENT, chrome: CONSENT_CHROME, prefill: consentPrefill(me, email) } : null,
    };
    return NextResponse.json(body, { headers });
  });
}

export async function POST(request: Request) {
  const gate = await requireApiRole(["member", "teacher"], request);
  if (gate.response) return gate.response;
  const { id, role } = gate.session.user;
  const limited = await apiRateLimit("app-consent", id, 30, 60_000);
  if (limited) return limited;
  const read = await readJsonBody(request, { maxBytes: 32 * 1024 });
  if (read.response) return read.response;

  return answered("consent", async () => {
    const r = await submitDigitalConsent(db, { id, role }, read.body);
    if (!r.ok && r.error !== "invalid") return appError(r.error, STATUS[r.error] ?? 409);
    const body: ConsentSent = r.ok ? { consentId: r.consentId, errors: {} } : { consentId: null, errors: r.errors ?? {} };
    return NextResponse.json(body, { headers });
  });
}
