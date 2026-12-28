// The digital ASCEND consent form (MEL M2): a participant fills it in and
// acknowledges it herself; an administrator reads it before verifying.
//
// The record is the existing consent lifecycle, not a second one: a
// consent_documents row with source 'digital' and no file (received -> verified
// / rejected / withdrawn / erased, reviewed on /admin/programmes/consent like a
// paper one), plus one immutable ascend_consent_submissions row holding what was
// shown (instrument version + SHA-256), what she declared (Part A), each
// acknowledgement, the name she typed, the place and the date. A typed
// acknowledgement is not a handwritten signature (it says so on the form); the
// paper upload stays for those who sign on paper.
//
// Who: ONLY the participant's own login signs (member or teacher, the same logins
// that can be participants). No participant id is accepted from the caller: it is
// found from the session. An administrator cannot submit for anyone.
//
// What the rules are, in the lock order storeConsent (lib/documents.ts) and the
// retention run use, so none of them can deadlock with another:
//   her login row (FOR SHARE) -> her profile (FOR KEY SHARE) -> her open ASCEND
//   enrolment (FOR SHARE) -> her current consent, if any (FOR UPDATE) -> insert
//   the consent -> insert its evidence.
// Like her own paper hand-in, a digital one is refused (409) while a received or
// verified consent already counts: she cannot undo a verification. After a
// rejection, withdrawal or erasure she may submit again.
//
// Reading: an admin's, or the participant's own, view of a digital consent is
// audited BEFORE it is served (document.viewed); one that cannot be recorded is
// not served. An erased consent has no payload left to serve.
//
// Personal data stays out of audit rows: ids, the form version and its hash only.

import "server-only";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  ASCEND_PROGRAMME_ID,
  ascendConsentSubmissions,
  ascendParticipants,
  consentDocuments,
  melInstruments,
  programmeEnrolments,
  users,
} from "@gml/db/schema";
import { ASCEND_LOGIN_ROLES } from "@/admin/entities/ascend-participants";
import { recordAuditTx } from "@/lib/audit";
import { notWithdrawnSince } from "@/lib/mel/consent-rule";
import { ensureInstrument } from "@/lib/mel/instruments";
import { checkConsentSubmission, type ConsentErrors } from "@gml/shared/mel/consent-form";
import { isAdmin, type Actor, type Db } from "@/lib/visibility";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type SubmitError = "forbidden" | "invalid" | "not_found" | "not_enrolled" | "conflict" | "failed";
export type SubmitResult = { ok: true; consentId: string } | { ok: false; error: SubmitError; errors?: ConsentErrors };

const OPEN = ["active", "paused"];
const todayIst = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

class Refused extends Error {
  constructor(readonly error: SubmitError) {
    super(error);
  }
}

/** Record `actor`'s own digital consent from the raw form fields. */
export async function submitDigitalConsent(db: Db, actor: Actor, raw: unknown): Promise<SubmitResult> {
  if (!(ASCEND_LOGIN_ROLES as readonly string[]).includes(actor.role)) return { ok: false, error: "forbidden" };
  const checked = checkConsentSubmission(raw);
  if (!checked.ok) return { ok: false, error: "invalid", errors: checked.errors };
  const form = checked.value;
  try {
    const instrument = await ensureInstrument(db, "consent");
    return await db.transaction(async (tx: Tx) => {
      const [login] = await tx
        .select({ role: users.role, active: users.active, deletedAt: users.deletedAt })
        .from(users)
        .where(eq(users.id, actor.id))
        .for("share");
      if (!login || !login.active || login.deletedAt || !ASCEND_LOGIN_ROLES.includes(login.role)) throw new Refused("forbidden");

      const [participant] = await tx
        .select({ id: ascendParticipants.id, active: ascendParticipants.active })
        .from(ascendParticipants)
        .where(eq(ascendParticipants.userId, actor.id))
        .for("key share"); // i18n-ignore: a Postgres lock strength, never shown
      if (!participant || !participant.active) throw new Refused("not_found");

      const [enrolment] = await tx
        .select({ id: programmeEnrolments.id })
        .from(programmeEnrolments)
        .where(
          and(
            eq(programmeEnrolments.ascendParticipantId, participant.id),
            eq(programmeEnrolments.programmeId, ASCEND_PROGRAMME_ID),
            inArray(programmeEnrolments.status, OPEN),
          ),
        )
        .limit(1)
        .for("share");
      if (!enrolment) throw new Refused("not_enrolled");

      const currents = await tx
        .select({ id: consentDocuments.id, programmeId: consentDocuments.programmeId, inForce: sql<boolean>`${notWithdrawnSince("consent_documents")}` })
        .from(consentDocuments)
        .where(
          and(
            eq(consentDocuments.participantId, participant.id),
            // the programme's own, or a general one (programme NULL), as consents() reads them
            or(eq(consentDocuments.programmeId, ASCEND_PROGRAMME_ID), isNull(consentDocuments.programmeId)),
            inArray(consentDocuments.status, ["received", "verified"]),
          ),
        )
        .for("update");
      // One a later withdrawal has ended is no longer in force, so she may consent anew (consent-rule.ts). It still holds the
      // one-current-consent slot of her ASCEND consent, so the new one supersedes it.
      if (currents.some((r) => r.inForce)) throw new Refused("conflict");
      const ended = currents.find((r) => r.programmeId === ASCEND_PROGRAMME_ID);
      if (ended) await tx.update(consentDocuments).set({ status: "superseded", updatedAt: new Date() }).where(eq(consentDocuments.id, ended.id));

      const [consent] = await tx
        .insert(consentDocuments)
        .values({
          participantId: participant.id,
          programmeId: ASCEND_PROGRAMME_ID,
          fileId: null,
          source: "digital",
          status: "received",
          supersedesId: ended?.id ?? null,
          uploadedByUserId: actor.id,
        })
        .returning({ id: consentDocuments.id });
      await tx.insert(ascendConsentSubmissions).values({
        consentDocumentId: consent!.id,
        participantId: participant.id,
        instrumentId: instrument.id,
        partA: form.partA,
        acknowledgements: { commitments: form.commitments, partC: form.partC, declaration: form.declaration },
        signerName: form.signerName,
        place: form.place,
        signedOn: todayIst(),
        method: "typed_acknowledgement",
        submittedByUserId: actor.id,
      });
      await recordAuditTx(tx, {
        action: "consent.submitted",
        entityType: "consent_document",
        entityId: consent!.id,
        userId: actor.id,
        metadata: {
          participantId: participant.id,
          programmeId: ASCEND_PROGRAMME_ID,
          instrument: instrument.version,
          contentSha256: instrument.sha256,
          method: "typed_acknowledgement",
        },
      });
      return { ok: true as const, consentId: consent!.id };
    });
  } catch (err) {
    if (err instanceof Refused) return { ok: false, error: err.error };
    // The one-current-consent index lost a race against another submission.
    if ((err as { code?: string }).code === "23505") return { ok: false, error: "conflict" };
    console.error("[mel.consent] submit failed", err);
    return { ok: false, error: "failed" };
  }
}

export type ConsentRecord = {
  consentId: string;
  status: string;
  createdAt: Date;
  reviewNote: string | null;
  participant: { id: string; name: string };
  instrument: { version: string; sha256: string; content: unknown };
  submission: {
    partA: Record<string, unknown>;
    acknowledgements: Record<string, unknown>;
    signerName: string;
    place: string;
    signedOn: string;
    submittedAt: Date;
    method: string;
  };
};
export type ReadResult =
  | { status: "ok"; record: ConsentRecord }
  /** Not a digital consent, no such consent, or not for this person to read. */
  | { status: "not_found" }
  /** Erased: nothing personal is left to show. */
  | { status: "gone" }
  /** The view could not be recorded, so it is not served. */
  | { status: "unavailable" };

/** A digital consent for an administrator or the participant's own login, audited before it is returned. */
export async function readDigitalConsent(db: Db, actor: Actor, consentId: string): Promise<ReadResult> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(consentId)) return { status: "not_found" };
  const [row] = await db
    .select({
      consentId: consentDocuments.id,
      status: consentDocuments.status,
      source: consentDocuments.source,
      createdAt: consentDocuments.createdAt,
      reviewNote: consentDocuments.reviewNote,
      participantId: ascendParticipants.id,
      participantName: ascendParticipants.fullName,
      participantUserId: ascendParticipants.userId,
      partA: ascendConsentSubmissions.partA,
      acknowledgements: ascendConsentSubmissions.acknowledgements,
      signerName: ascendConsentSubmissions.signerName,
      place: ascendConsentSubmissions.place,
      signedOn: ascendConsentSubmissions.signedOn,
      submittedAt: ascendConsentSubmissions.submittedAt,
      method: ascendConsentSubmissions.method,
      redactedAt: ascendConsentSubmissions.redactedAt,
      instrumentVersion: melInstruments.version,
      instrumentSha: melInstruments.contentSha256,
      instrumentContent: melInstruments.content,
    })
    .from(consentDocuments)
    .innerJoin(ascendParticipants, eq(ascendParticipants.id, consentDocuments.participantId))
    .innerJoin(ascendConsentSubmissions, eq(ascendConsentSubmissions.consentDocumentId, consentDocuments.id))
    .innerJoin(melInstruments, eq(melInstruments.id, ascendConsentSubmissions.instrumentId))
    .where(eq(consentDocuments.id, consentId))
    .limit(1);
  if (!row || row.source !== "digital") return { status: "not_found" };
  if (!isAdmin(actor) && row.participantUserId !== actor.id) return { status: "not_found" };
  if (row.status === "erased" || row.redactedAt || !row.partA || !row.acknowledgements || row.signerName === null || row.place === null) {
    return { status: "gone" };
  }
  try {
    await recordAuditTx(db, {
      action: "document.viewed",
      entityType: "consent_document",
      entityId: row.consentId,
      userId: actor.id,
      metadata: { participantId: row.participantId, source: "digital" },
    });
  } catch (err) {
    console.error("[mel.consent] could not audit a view; refusing it", err);
    return { status: "unavailable" };
  }
  return {
    status: "ok",
    record: {
      consentId: row.consentId,
      status: row.status,
      createdAt: row.createdAt,
      reviewNote: row.reviewNote,
      participant: { id: row.participantId, name: row.participantName },
      instrument: { version: row.instrumentVersion, sha256: row.instrumentSha, content: row.instrumentContent },
      submission: {
        partA: row.partA as Record<string, unknown>,
        acknowledgements: row.acknowledgements as Record<string, unknown>,
        signerName: row.signerName,
        place: row.place,
        signedOn: row.signedOn,
        submittedAt: row.submittedAt,
        method: row.method,
      },
    },
  };
}
