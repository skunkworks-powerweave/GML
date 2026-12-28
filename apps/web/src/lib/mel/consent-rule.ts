// One rule for "does she currently consent?", shared by every reader of
// consent_documents (the questionnaire gate, the dashboard and its export, the
// participant's consent task, and the digital form's own conflict check).
//
// ── THE RULE ─────────────────────────────────────────────────────────────────
//
// A received or verified consent counts unless the participant withdrew her
// ASCEND consent at or after that consent was created. A withdrawal applies
// whether it was recorded on her ASCEND consent or on a general one (programme
// NULL). A consent created AFTER the withdrawal counts again: she consented
// anew. The tie goes to the withdrawal.
//
// "Withdrawn" is the row's withdrawn_at, whatever its status now: changeConsent
// (lib/documents.ts) stamps it when a consent is withdrawn AND when a received or
// verified one is erased, so a later erasure of the same row keeps its date. The
// erasure of a form that was rejected or superseded is housekeeping, not a
// withdrawal, and leaves her newer consent alone.
//
// LEGACY ROWS. Release rc.2 erased a received or verified consent WITHOUT stamping
// withdrawn_at, so production may hold an erased row with no withdrawn_at beside an
// older live consent. Such a row is read as a withdrawal at its erased_at, unless
// the audit row written in the same transaction as the erasure (consent.erased,
// metadata.from) says it was erased from rejected or superseded. A legacy erased
// row with no audit row is read as a withdrawal too: when the evidence is missing
// the rule fails closed (she cannot take the questionnaire, her answers leave the
// averages and the export until she consents anew), never open. A withdrawn row with no
// withdrawn_at is dated by its updated_at for the same reason.
//
// WHY. Every reader used to say "any verified consent wins", so an older
// verified GENERAL consent kept her answers in the averages and the export, and
// kept the questionnaire open, after she withdrew from ASCEND.
//
// Test: tests/behaviour/mel-consent-precedence.test.ts.

import { sql, type SQL } from "drizzle-orm";
import { ASCEND_PROGRAMME_ID } from "@gml/db/schema";

/**
 * SQL: no withdrawal or erasure of ASCEND consent (hers or a general one) at or
 * after the creation of the consent_documents row aliased `alias`. `alias` is a
 * constant at every call site, never user input; it is checked all the same,
 * because it is spliced into the statement as an identifier.
 */
export function notWithdrawnSince(alias: string): SQL {
  if (!/^[a-z][a-z0-9_]*$/.test(alias)) throw new Error("notWithdrawnSince: not an identifier");
  const c = sql.raw(alias);
  return sql`NOT EXISTS (
    SELECT 1 FROM consent_documents w
     WHERE w.participant_id = ${c}.participant_id
       AND (w.programme_id = ${ASCEND_PROGRAMME_ID}::uuid OR w.programme_id IS NULL)
       AND w.status IN ('withdrawn', 'erased')
       AND COALESCE(w.withdrawn_at, w.erased_at, w.updated_at) >= ${c}.created_at
       AND (w.withdrawn_at IS NOT NULL
            OR w.status = 'withdrawn'
            OR NOT EXISTS (
              SELECT 1 FROM audit_log a
               WHERE a.entity_type = 'consent_document'
                 AND a.entity_id = w.id::text
                 AND a.action = 'consent.erased'
                 AND a.metadata->>'from' IN ('rejected', 'superseded'))))`;
}
