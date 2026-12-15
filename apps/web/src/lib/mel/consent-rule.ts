// One rule for "does she currently consent?", shared by every reader of
// consent_documents (the questionnaire gate, the dashboard and its export, the
// participant's consent task, and the digital form's own conflict check).
//
// ── THE RULE ─────────────────────────────────────────────────────────────────
//
// A received or verified consent counts unless the participant withdrew her
// ASCEND consent -- or it was erased -- at or after that consent was created. A
// withdrawal or erasure applies whether it was recorded on her ASCEND consent
// or on a general one (programme NULL). A consent created AFTER the withdrawal
// counts again: she consented anew. The tie goes to the withdrawal.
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
       AND coalesce(w.withdrawn_at, w.erased_at) >= ${c}.created_at)`;
}
