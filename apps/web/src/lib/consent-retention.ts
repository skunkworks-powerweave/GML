// Consent form retention (spec 172, AP-G): when an original consent form is
// due for deletion, and the one guarded way to delete it.
//
//   due        90 days after the last enrolment in the form's scope ended: her
//              enrolments in the form's programme, or all of hers for a general
//              form (programme NULL). An open enrolment (active, paused) keeps
//              it, and a later re-enrolment stops the clock until that one
//              closes too. A form whose participant was never enrolled in its
//              scope is never due: a person decides. Superseded, rejected and
//              withdrawn forms are originals too, and so is one still waiting
//              for review, which nobody verifies or rejects once its original
//              is gone (lib/documents.ts changeConsent); erased and deleted
//              ones are gone already. The date is computed on read, never
//              stored.
//   kept       the consent row with its status and verification, the profile
//              and the enrolments, and the file's checksum, size and type. So
//              a verified form still counts as verified everywhere (progress.ts
//              consents()). Deleted: the stored file, its original filename and
//              the review note.
//   gate       deletion stays off until GML's retention policy and a legal and
//              privacy review approve it (AP-G). Then IT sets the environment
//              variable CONSENT_ORIGINAL_DELETION=enabled; it is not an admin
//              setting. With it unset nothing here deletes anything. There is
//              no schedule: a super admin deletes at most 100 forms at a time,
//              from the dry run she saw, re-checked under lock. No worker or
//              script calls this (tests/governance/test_189).
//
// db is a parameter so the behaviour suite runs this directly.

import "server-only";
import { eq, sql } from "drizzle-orm";
import { consentDocuments, files } from "@gml/db/schema";
import { recordAuditTx } from "@/lib/audit";
import { BUCKETS, storage } from "@/lib/video/storage";
import type { Actor, Db } from "@/lib/visibility";

type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

/** AP-G's target: the original goes this many days after participation ends. */
export const CONSENT_RETENTION_DAYS = 90;
/** The most originals one deletion takes. */
export const DELETION_BATCH_MAX = 100;

export type RetentionState = "due" | "not_yet" | "participating" | "never_enrolled";

export type RetentionRow = {
  consentId: string;
  participantId: string;
  participant: string;
  programmeId: string | null;
  programme: string | null;
  status: string;
  fileId: string;
  /** When her last enrolment in scope ended, "YYYY-MM-DD"; null while one is open or none exists. */
  endedOn: string | null;
  deleteAfter: string | null;
  state: RetentionState;
};

/** AP-G legal gate. IT sets CONSENT_ORIGINAL_DELETION=enabled only after GML's written legal and privacy approval; any other value, or none, is off. */
export function originalDeletionEnabled(): boolean {
  return process.env.CONSENT_ORIGINAL_DELETION === "enabled";
}

/**
 * Every original still stored, with its state on `today` (IST, "YYYY-MM-DD"): due first. Uploaded
 * forms only: a digital consent (MEL) has no stored file, and its retention is a separate decision (R-05).
 */
export async function consentRetention(db: DbOrTx, today: string, filter?: { consentIds?: string[] }): Promise<RetentionRow[]> {
  if (filter?.consentIds && !filter.consentIds.length) return [];
  const only = filter?.consentIds ? sql`AND c.id IN ${filter.consentIds}` : sql``;
  const days = CONSENT_RETENTION_DAYS;
  const { rows } = await db.execute(
    sql`SELECT c.id, c.participant_id, ap.full_name, c.programme_id, pr.name AS programme, c.status, c.file_id,
               CASE WHEN x.open = 0 THEN to_char(x.ended_on, 'YYYY-MM-DD') END AS ended_on,
               CASE WHEN x.open = 0 THEN to_char(x.ended_on + ${days}::int, 'YYYY-MM-DD') END AS delete_after,
               CASE WHEN x.open > 0 THEN 'participating'
                    WHEN x.n = 0 THEN 'never_enrolled'
                    WHEN x.ended_on + ${days}::int <= ${today}::date THEN 'due'
                    ELSE 'not_yet' END AS state
          FROM consent_documents c
          JOIN ascend_participants ap ON ap.id = c.participant_id
          LEFT JOIN programmes pr ON pr.id = c.programme_id
          CROSS JOIN LATERAL (
            SELECT count(*)::int AS n,
                   count(*) FILTER (WHERE e.status IN ('active', 'paused'))::int AS open,
                   max(e.ended_on) AS ended_on
              FROM programme_enrolments e
             WHERE e.ascend_participant_id = c.participant_id
               AND (c.programme_id IS NULL OR e.programme_id = c.programme_id)) x
         WHERE c.status <> 'erased' AND c.original_deleted_at IS NULL AND c.source = 'upload' ${only}
         ORDER BY state, delete_after, ap.full_name, c.created_at`,
  );
  return (rows as Record<string, unknown>[]).map((r) => ({
    consentId: r.id as string,
    participantId: r.participant_id as string,
    participant: r.full_name as string,
    programmeId: (r.programme_id as string | null) ?? null,
    programme: (r.programme as string | null) ?? null,
    status: r.status as string,
    fileId: r.file_id as string,
    endedOn: (r.ended_on as string | null) ?? null,
    deleteAfter: (r.delete_after as string | null) ?? null,
    state: r.state as RetentionState,
  }));
}

export type DeletionResult =
  | { ok: true; deleted: string[]; skipped: string[] }
  | { ok: false; error: "forbidden" | "gate_closed" | "none" };

/**
 * Delete the stored originals of `consentIds` that are still due on `today`:
 * a super admin's, behind the legal gate, at most DELETION_BATCH_MAX at a
 * time. Under lock -- the participants first, then the forms, so an enrolment
 * inserted meanwhile (it takes KEY SHARE on her row through its FK) waits for
 * this run, as does an admin's replacement upload (lib/documents.ts
 * storeConsent, which takes her row first too) -- each form is checked again,
 * and one no longer due is skipped.
 * Each deletion is audited with the object key for the DR runbook, beside one
 * row for the run, in the transaction; the objects go after the commit (a
 * failure there is logged for the retention runbook in docs/operations.md, and
 * the document already answers 410).
 */
export async function deleteDueOriginals(db: Db, actor: Actor, consentIds: string[], today: string): Promise<DeletionResult> {
  if (actor.role !== "super_admin") return { ok: false, error: "forbidden" };
  if (!originalDeletionEnabled()) return { ok: false, error: "gate_closed" };
  const ids = [...new Set(consentIds)].slice(0, DELETION_BATCH_MAX);
  if (!ids.length) return { ok: false, error: "none" };

  const run = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT ap.id FROM ascend_participants ap
           WHERE ap.id IN (SELECT c.participant_id FROM consent_documents c WHERE c.id IN ${ids})
           ORDER BY ap.id FOR UPDATE`,
    );
    await tx.execute(sql`SELECT c.id FROM consent_documents c WHERE c.id IN ${ids} ORDER BY c.id FOR UPDATE`);
    const due = (await consentRetention(tx, today, { consentIds: ids })).filter((r) => r.state === "due");
    if (!due.length) return null;
    const now = new Date();
    const keys: string[] = [];
    for (const r of due) {
      await tx
        .update(consentDocuments)
        .set({ originalDeletedAt: now, originalDeletedByUserId: actor.id, reviewNote: null, updatedAt: now })
        .where(eq(consentDocuments.id, r.consentId));
      const [f] = await tx.update(files).set({ deletedAt: now, originalFilename: null }).where(eq(files.id, r.fileId)).returning({ key: files.objectKey });
      keys.push(f!.key);
      await recordAuditTx(tx, {
        action: "consent.original_deleted",
        entityType: "consent_document",
        entityId: r.consentId,
        userId: actor.id,
        metadata: {
          participantId: r.participantId,
          programmeId: r.programmeId,
          status: r.status,
          participationEndedOn: r.endedOn,
          deleteAfter: r.deleteAfter,
          policyDays: CONSENT_RETENTION_DAYS,
          objectKey: f!.key,
        },
      });
    }
    const deleted = due.map((r) => r.consentId);
    const skipped = ids.filter((id) => !deleted.includes(id));
    await recordAuditTx(tx, {
      action: "consent.retention_run",
      entityType: "consent_document",
      userId: actor.id,
      metadata: { requested: ids.length, deleted: deleted.length, skipped: skipped.length },
    });
    return { deleted, skipped, keys };
  });
  if (!run) return { ok: false, error: "none" };
  await storage.remove(BUCKETS.documents, run.keys).catch((err) => {
    console.error(`[consent-retention] consents ${run.deleted.join(", ")}: originals deleted but their objects were not removed; see the retention runbook`, err);
  });
  return { ok: true, deleted: run.deleted, skipped: run.skipped };
}
