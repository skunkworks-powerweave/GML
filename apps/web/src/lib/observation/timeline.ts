// The lifecycle of one observation cycle as a timeline: nominated, scheduled, the teacher's
// pre-form, the observer's rubric, the teacher's reflection, and the sign-off decision, each with
// when it happened and who did it.
//
// Read-only and derived from rows that already exist (observation_cycles, observation_forms,
// observation_evidence, approvals). It carries WHO and WHEN, never what anybody wrote: form
// answers, scores and the mentor's private remark stay on the cycle page behind its own check.
//
// The caller has already decided that the viewer may see this cycle: /observation/[cycleId] runs
// assertCanAccessCycle first, and My Record asks only for the signed-in teacher's own cycles, and
// only with the Observation section open. This module adds no access of its own.

import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { observationCycles, observationEvidence, observationForms, users } from "@gml/db/schema";
import { latestApprovals } from "@/lib/approvals";
import type { Db } from "@/lib/visibility";

export type TimelineKey = "nominated" | "scheduled" | "pre" | "observed" | "post" | "signoff";
export type TimelineState = "done" | "current" | "todo" | "attention";
export type TimelineEvent = {
  key: TimelineKey;
  state: TimelineState;
  /** When it happened (for "scheduled": the planned time). Null until it has. */
  at: Date | null;
  /** The person who did it, when a person did. */
  by: string | null;
  /** Extra facts the words need: evidence videos for "observed"; the decision for "signoff". */
  detail?: { evidence: number } | { decision: "pending" | "approved" | "changes_requested" | "rejected" };
};

export type CycleTimeline = { cycleId: string; events: TimelineEvent[] };

type CycleRow = { id: string; createdAt: Date; scheduledAt: Date | null; observerId: string | null };

/** Timelines for `cycleIds`, which the caller may already see. */
export async function cycleTimelines(db: Db, cycleIds: string[]): Promise<Map<string, CycleTimeline>> {
  const out = new Map<string, CycleTimeline>();
  if (cycleIds.length === 0) return out;

  const cycles: CycleRow[] = await db
    .select({ id: observationCycles.id, createdAt: observationCycles.createdAt, scheduledAt: observationCycles.scheduledAt, observerId: observationCycles.observerId })
    .from(observationCycles)
    .where(inArray(observationCycles.id, cycleIds));
  const forms = await db
    .select({ cycleId: observationForms.cycleId, kind: observationForms.kind, at: observationForms.submittedAt, by: observationForms.submittedByUserId })
    .from(observationForms)
    .where(inArray(observationForms.cycleId, cycleIds))
    .orderBy(asc(observationForms.submittedAt));
  const evidence = await db
    .select({ cycleId: observationEvidence.cycleId })
    .from(observationEvidence)
    .where(inArray(observationEvidence.cycleId, cycleIds));
  const decisions = await latestApprovals(db, "observation_signoff", cycleIds);

  const userIds = [...new Set([...cycles.map((c) => c.observerId), ...forms.map((f) => f.by)].filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (userIds.length) {
    for (const u of await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds))) names.set(u.id, u.name ?? "");
  }
  const nameOf = (id: string | null) => (id ? names.get(id) || null : null);

  for (const c of cycles) {
    const form = (kind: string) => forms.find((f) => f.cycleId === c.id && f.kind === kind);
    const pre = form("pre");
    const observer = form("observer");
    const post = form("post");
    const evidenceCount = evidence.filter((e) => e.cycleId === c.id).length;
    const sign = decisions.get(c.id) ?? null;

    const signoffState: TimelineState = !sign ? "todo" : sign.status === "approved" ? "done" : sign.status === "pending" ? "current" : "attention";
    const raw: Array<Omit<TimelineEvent, "state"> & { done: boolean; state?: TimelineState }> = [
      { key: "nominated", at: c.createdAt, by: null, done: true },
      { key: "scheduled", at: c.scheduledAt, by: nameOf(c.observerId), done: !!c.scheduledAt },
      { key: "pre", at: pre?.at ?? null, by: nameOf(pre?.by ?? null), done: !!pre },
      { key: "observed", at: observer?.at ?? null, by: nameOf(observer?.by ?? null), done: !!observer, detail: { evidence: evidenceCount } },
      { key: "post", at: post?.at ?? null, by: nameOf(post?.by ?? null), done: !!post },
      {
        key: "signoff",
        at: sign ? sign.decidedAt ?? sign.submittedAt : null,
        by: null,
        done: signoffState === "done",
        state: signoffState,
        detail: sign ? { decision: sign.status as "pending" | "approved" | "changes_requested" | "rejected" } : undefined,
      },
    ];
    // The first step not yet done is "current"; the rest wait. A sign-off sent back shows as needing attention.
    let currentTaken = false;
    const events: TimelineEvent[] = raw.map(({ done, state, ...e }) => {
      if (state === "attention" || state === "current") currentTaken = true;
      if (state) return { ...e, state };
      if (done) return { ...e, state: "done" };
      if (!currentTaken) {
        currentTaken = true;
        return { ...e, state: "current" };
      }
      return { ...e, state: "todo" };
    });
    out.set(c.id, { cycleId: c.id, events });
  }
  return out;
}

export type OwnCycle = { id: string; code: string; kind: string; status: string; scheduledAt: Date | null; timeline: TimelineEvent[] };

/** One teacher's own cycles, newest first. `teacherId` is her own teachers.id, never taken from a request. */
export async function ownCycles(db: Db, teacherId: string, limit = 12): Promise<OwnCycle[]> {
  const rows = await db
    .select({ id: observationCycles.id, code: observationCycles.code, kind: observationCycles.kind, status: observationCycles.status, scheduledAt: observationCycles.scheduledAt })
    .from(observationCycles)
    .where(and(eq(observationCycles.teacherId, teacherId)))
    .orderBy(desc(observationCycles.createdAt), desc(observationCycles.id))
    .limit(limit);
  const timelines = await cycleTimelines(db, rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, timeline: timelines.get(r.id)?.events ?? [] }));
}
