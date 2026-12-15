// Questionnaire availability per ASCEND cohort (MEL M4): for each cohort and
// kind (baseline, endline) an administrator opens or closes the window,
// optionally with dates, and says what consent a participant must hold first.
//
// Both kinds start closed: a window exists only once an administrator has
// opened it. Whether a participant can answer is decided in lib/mel/survey.ts,
// on the database clock, under lock; this only changes the row. Opening or
// closing takes the window row UPDATE, so it waits for any save or submit in
// flight and every later one sees the new state.
//
// programme_admin and super_admin only (checked here and on the page). The
// audit rows carry ids, the kind, the dates and the consent requirement.

import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { ASCEND_PROGRAMME_ID, ascendSurveyWindows, cohorts } from "@gml/db/schema";
import { SURVEY_KINDS, isSurveyKind, type SurveyKind } from "@gml/shared/mel/questionnaire";
import { recordAuditTx } from "@/lib/audit";
import { isAdmin, type Actor, type Db } from "@/lib/visibility";

export type WindowState = "not_opened" | "scheduled" | "open" | "ended" | "closed";
export type CohortWindow = {
  cohortId: string;
  cohortCode: string;
  cohortLabel: string;
  cohortStatus: string;
  kind: SurveyKind;
  state: WindowState;
  opensAt: Date | null;
  closesAt: Date | null;
  requiresConsent: "received" | "verified";
};

/** Every ASCEND cohort with both kinds, as the dashboard shows them (`now` read once). */
export async function listWindows(db: Db, now: Date = new Date()): Promise<CohortWindow[]> {
  const cohortRows = await db
    .select({ id: cohorts.id, code: cohorts.code, label: cohorts.label, status: cohorts.status })
    .from(cohorts)
    .where(eq(cohorts.programmeId, ASCEND_PROGRAMME_ID))
    .orderBy(asc(cohorts.label));
  const windows = await db.select().from(ascendSurveyWindows).where(eq(ascendSurveyWindows.programmeId, ASCEND_PROGRAMME_ID));
  const byKey = new Map(windows.map((w) => [`${w.cohortId}:${w.kind}`, w]));
  return cohortRows.flatMap((c) =>
    SURVEY_KINDS.map((kind) => {
      const w = byKey.get(`${c.id}:${kind}`);
      let state: WindowState = "not_opened";
      if (w) {
        if (w.status !== "open") state = "closed";
        else if (w.opensAt && now < w.opensAt) state = "scheduled";
        else if (w.closesAt && now >= w.closesAt) state = "ended";
        else state = "open";
      }
      return {
        cohortId: c.id,
        cohortCode: c.code,
        cohortLabel: c.label,
        cohortStatus: c.status,
        kind,
        state,
        opensAt: w?.opensAt ?? null,
        closesAt: w?.closesAt ?? null,
        requiresConsent: (w?.requiresConsent ?? "received") as "received" | "verified",
      };
    }),
  );
}

export type WindowError = "forbidden" | "invalid" | "bad_cohort" | "dates" | "failed";
export type WindowResult = { ok: true; outcome: "opened" | "closed" | "unchanged" } | { ok: false; error: WindowError };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** A `datetime-local` value ("2026-12-20T09:30") read as India time; "" is none; null is malformed. */
export function parseLocalIst(v: string): Date | null | "none" {
  const s = v.trim();
  if (!s) return "none";
  if (!LOCAL.test(s)) return null;
  const d = new Date(`${s}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export type WindowInput = { cohortId: string; kind: string; action: "open" | "close"; opensAt: string; closesAt: string; requiresConsent: string };

/** Open or close one cohort's window for one kind. */
export async function setWindow(db: Db, actor: Actor, input: WindowInput): Promise<WindowResult> {
  if (!isAdmin(actor)) return { ok: false, error: "forbidden" };
  if (!UUID.test(input.cohortId) || !isSurveyKind(input.kind) || (input.action !== "open" && input.action !== "close")) return { ok: false, error: "invalid" };
  const kind = input.kind;
  const requires = input.requiresConsent === "verified" ? "verified" : input.requiresConsent === "received" || input.requiresConsent === "" ? "received" : null;
  if (!requires) return { ok: false, error: "invalid" };
  const opens = parseLocalIst(input.opensAt);
  const closes = parseLocalIst(input.closesAt);
  if (opens === null || closes === null) return { ok: false, error: "dates" };
  const opensAt = opens === "none" ? null : opens;
  const closesAt = closes === "none" ? null : closes;
  if (input.action === "open" && ((opensAt && closesAt && closesAt <= opensAt) || (closesAt && closesAt <= new Date()))) return { ok: false, error: "dates" };

  try {
    return await db.transaction(async (tx) => {
      const [cohort] = await tx
        .select({ id: cohorts.id, programmeId: cohorts.programmeId })
        .from(cohorts)
        .where(eq(cohorts.id, input.cohortId))
        .for("share");
      if (!cohort || cohort.programmeId !== ASCEND_PROGRAMME_ID) return { ok: false as const, error: "bad_cohort" as const };
      const [existing] = await tx
        .select({ id: ascendSurveyWindows.id, status: ascendSurveyWindows.status })
        .from(ascendSurveyWindows)
        .where(and(eq(ascendSurveyWindows.cohortId, cohort.id), eq(ascendSurveyWindows.kind, kind)))
        .for("update");
      if (input.action === "close") {
        if (!existing || existing.status === "closed") return { ok: true as const, outcome: "unchanged" as const };
        await tx
          .update(ascendSurveyWindows)
          .set({ status: "closed", updatedByUserId: actor.id, updatedAt: new Date() })
          .where(eq(ascendSurveyWindows.id, existing.id));
        await recordAuditTx(tx, {
          action: "mel.window_closed",
          entityType: "ascend_survey_window",
          entityId: existing.id,
          userId: actor.id,
          metadata: { cohortId: cohort.id, kind },
        });
        return { ok: true as const, outcome: "closed" as const };
      }
      const values = { status: "open", opensAt, closesAt, requiresConsent: requires, updatedByUserId: actor.id, updatedAt: new Date() };
      let id = existing?.id;
      if (existing) {
        await tx.update(ascendSurveyWindows).set(values).where(eq(ascendSurveyWindows.id, existing.id));
      } else {
        [{ id }] = await tx
          .insert(ascendSurveyWindows)
          .values({ programmeId: ASCEND_PROGRAMME_ID, cohortId: cohort.id, kind, ...values })
          .returning({ id: ascendSurveyWindows.id }) as [{ id: string }];
      }
      await recordAuditTx(tx, {
        action: "mel.window_opened",
        entityType: "ascend_survey_window",
        entityId: id!,
        userId: actor.id,
        metadata: {
          cohortId: cohort.id,
          kind,
          opensAt: opensAt?.toISOString() ?? null,
          closesAt: closesAt?.toISOString() ?? null,
          requiresConsent: requires,
          reopened: existing?.status === "closed",
        },
      });
      return { ok: true as const, outcome: "opened" as const };
    });
  } catch (err) {
    console.error("[mel.windows] set failed", err);
    return { ok: false, error: "failed" };
  }
}
