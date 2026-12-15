// The versioned instruments (consent form, questionnaire) as rows of
// mel_instruments: the exact approved text a submission was shown, with its
// SHA-256. The text lives in packages/shared/src/mel (one copy); this writes it
// once per version and refuses to carry on if a stored version ever differs
// from the code's text (a changed text is a new version, never an edit).
//
// Takes the database (or a transaction) as a parameter so the behaviour suite runs it.

import "server-only";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { melInstruments } from "@gml/db/schema";
import { canonicalJson } from "@gml/shared/mel/canonical";
import { CONSENT_FORM_INSTRUMENT, CONSENT_FORM_KIND, CONSENT_FORM_VERSION } from "@gml/shared/mel/consent-form";
import { QUESTIONNAIRE_INSTRUMENT, QUESTIONNAIRE_KIND, QUESTIONNAIRE_VERSION } from "@gml/shared/mel/questionnaire";
import type { Db } from "@/lib/visibility";

type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];
export type InstrumentRef = { id: string; kind: "consent" | "questionnaire"; version: string; sha256: string };

const DEFINITIONS = {
  consent: { kind: CONSENT_FORM_KIND, version: CONSENT_FORM_VERSION, content: CONSENT_FORM_INSTRUMENT },
  questionnaire: { kind: QUESTIONNAIRE_KIND, version: QUESTIONNAIRE_VERSION, content: QUESTIONNAIRE_INSTRUMENT },
} as const;

/** The SHA-256 of the instrument's canonical JSON, as the code defines it. */
export const instrumentHash = (kind: keyof typeof DEFINITIONS): string =>
  createHash("sha256").update(canonicalJson(DEFINITIONS[kind].content)).digest("hex");

/** The row for the code's version of `kind`, written on first use. A stored row whose hash differs is an error. */
export async function ensureInstrument(db: DbOrTx, kind: keyof typeof DEFINITIONS): Promise<InstrumentRef> {
  const def = DEFINITIONS[kind];
  const sha256 = instrumentHash(kind);
  await db
    .insert(melInstruments)
    .values({ kind: def.kind, version: def.version, contentSha256: sha256, content: def.content as unknown })
    .onConflictDoNothing({ target: [melInstruments.kind, melInstruments.version] });
  const [row] = await db
    .select({ id: melInstruments.id, hash: melInstruments.contentSha256 })
    .from(melInstruments)
    .where(and(eq(melInstruments.kind, def.kind), eq(melInstruments.version, def.version)));
  if (!row) throw new Error(`instrument ${kind} ${def.version} was not written`);
  if (row.hash !== sha256) {
    // A developer error: the wording changed without a new version. Never serve it.
    throw new Error(`instrument ${kind} ${def.version}: the stored text differs from the code's; bump the version instead of editing it`);
  }
  return { id: row.id, kind: def.kind, version: def.version, sha256 };
}
