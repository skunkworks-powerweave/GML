// Programme membership for the Super Admin (MEL M1): is this account an ASCEND
// participant, in which cohort, and what has she done so far; assign her, or
// withdraw her.
//
// Nothing here is a new kind of account or a new permission:
//   - the source of truth is the existing pair: an ascend_participants row linked
//     to the login (user_id) and an open programme_enrolments row in the ASCEND
//     programme. RTT membership is the teacher record and its RTT enrolment, shown
//     but never granted here: RTT access still comes from the account role and the
//     teacher-roster link (admin/users).
//   - only a super_admin assigns or withdraws (checked here AND in the action).
//   - the login must be an active, undeleted member or teacher (ASCEND_LOGIN_ROLES),
//     read FOR SHARE as admin/programmes/participants/[id]/actions.ts does, so a
//     mentor or an administrator cannot become a participant.
//   - "Yes" never duplicates: it claims the login's own profile, else an unlinked
//     profile the admin names (compare-and-set), else makes a minimal one. A name
//     alone never matches a profile. An open enrolment in the same cohort is left
//     alone; one in another cohort is refused (move her from the cohort page); a
//     withdrawn one in the same cohort is reopened (the unique index refuses a second).
//   - "No" never deletes: it withdraws the open enrolment with a typed reason. The
//     profile, consent, submissions and audit stay. Nobody changes the status of
//     their own enrolment (SEC-7).
// Personal data stays out of the audit rows: ids and codes only.

import "server-only";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  ASCEND_PROGRAMME_ID,
  RTT_PROGRAMME_ID,
  ascendParticipants,
  ascendSurveyResponses,
  cohorts,
  programmeEnrolments,
  teachers,
  users,
} from "@gml/db/schema";
import { ASCEND_LOGIN_ROLES } from "@/admin/entities/ascend-participants";
import { onlySuperAdmin } from "@/lib/ascend/super-admin-only";
import { giveUsername } from "@/lib/ascend/username";
import { recordAuditTx } from "@/lib/audit";
import { consents, type ConsentState } from "@/lib/programmes/progress";
import type { Actor, Db } from "@/lib/visibility";

export type SurveyState = "not_started" | "in_progress" | "submitted";
export type MembershipSummary = {
  userId: string;
  rtt: { teacherId: string | null; enrolmentStatus: string | null };
  ascend: null | {
    participantId: string;
    active: boolean;
    enrolment: null | { id: string; status: string; cohortId: string; cohortCode: string; cohortLabel: string };
    consent: ConsentState;
    baseline: SurveyState;
    endline: SurveyState;
  };
};

const OPEN = ["active", "paused"] as const;
const rowsOf = async (db: Db, q: ReturnType<typeof sql>) => (await db.execute(q)).rows as Array<Record<string, unknown>>;

/** What each login is in RTT and ASCEND, with her consent and questionnaire progress. Constant queries however many logins. */
export async function membershipSummaries(db: Db, userIds: string[]): Promise<Map<string, MembershipSummary>> {
  const out = new Map<string, MembershipSummary>();
  for (const id of userIds) out.set(id, { userId: id, rtt: { teacherId: null, enrolmentStatus: null }, ascend: null });
  if (!userIds.length) return out;

  const [teacherRows, participantRows] = await Promise.all([
    db.select({ id: teachers.id, userId: teachers.userId }).from(teachers).where(inArray(teachers.userId, userIds)),
    db
      .select({ id: ascendParticipants.id, userId: ascendParticipants.userId, active: ascendParticipants.active })
      .from(ascendParticipants)
      .where(inArray(ascendParticipants.userId, userIds)),
  ]);

  const teacherIds = teacherRows.map((t) => t.id);
  const rttByTeacher = new Map<string, string>();
  if (teacherIds.length) {
    for (const r of await rowsOf(
      db,
      sql`SELECT DISTINCT ON (teacher_id) teacher_id, status FROM programme_enrolments
          WHERE programme_id = ${RTT_PROGRAMME_ID}::uuid AND teacher_id IN ${teacherIds}
          ORDER BY teacher_id, (status IN ('active', 'paused')) DESC, enrolled_on DESC`,
    )) rttByTeacher.set(r.teacher_id as string, r.status as string);
  }
  for (const t of teacherRows) {
    const m = t.userId ? out.get(t.userId) : undefined;
    if (m) m.rtt = { teacherId: t.id, enrolmentStatus: rttByTeacher.get(t.id) ?? null };
  }

  const participantIds = participantRows.map((p) => p.id);
  if (!participantIds.length) return out;
  const enrolments = new Map<string, NonNullable<MembershipSummary["ascend"]>["enrolment"]>();
  for (const r of await rowsOf(
    db,
    sql`SELECT DISTINCT ON (e.ascend_participant_id) e.ascend_participant_id, e.id, e.status, e.cohort_id, c.code, c.label
        FROM programme_enrolments e JOIN cohorts c ON c.id = e.cohort_id
        WHERE e.programme_id = ${ASCEND_PROGRAMME_ID}::uuid AND e.ascend_participant_id IN ${participantIds}
        ORDER BY e.ascend_participant_id, (e.status IN ('active', 'paused')) DESC, e.enrolled_on DESC, e.created_at DESC`,
  )) {
    enrolments.set(r.ascend_participant_id as string, {
      id: r.id as string,
      status: r.status as string,
      cohortId: r.cohort_id as string,
      cohortCode: r.code as string,
      cohortLabel: r.label as string,
    });
  }
  const consentMap = await consents(db, participantIds, [ASCEND_PROGRAMME_ID]);
  const enrolmentIds = [...enrolments.values()].flatMap((e) => (e ? [e.id] : []));
  const survey = new Map<string, SurveyState>();
  if (enrolmentIds.length) {
    for (const r of await db
      .select({ enrolmentId: ascendSurveyResponses.enrolmentId, kind: ascendSurveyResponses.kind, status: ascendSurveyResponses.status })
      .from(ascendSurveyResponses)
      .where(inArray(ascendSurveyResponses.enrolmentId, enrolmentIds))) {
      survey.set(`${r.enrolmentId}:${r.kind}`, r.status === "submitted" ? "submitted" : "in_progress");
    }
  }
  for (const p of participantRows) {
    const m = p.userId ? out.get(p.userId) : undefined;
    if (!m) continue;
    const enrolment = enrolments.get(p.id) ?? null;
    m.ascend = {
      participantId: p.id,
      active: p.active,
      enrolment,
      consent: consentMap.get(`${p.id}:${ASCEND_PROGRAMME_ID}`)?.state ?? "none",
      baseline: (enrolment && survey.get(`${enrolment.id}:baseline`)) || "not_started",
      endline: (enrolment && survey.get(`${enrolment.id}:endline`)) || "not_started",
    };
  }
  return out;
}

/** Cohorts an ASCEND participant may be put in: planned or running. */
export async function assignableCohorts(db: Db) {
  return db
    .select({ id: cohorts.id, code: cohorts.code, label: cohorts.label, status: cohorts.status })
    .from(cohorts)
    .where(and(eq(cohorts.programmeId, ASCEND_PROGRAMME_ID), inArray(cohorts.status, ["planned", "running"])))
    .orderBy(asc(cohorts.label));
}

/** Active ASCEND profiles with no login yet: the ones an admin may link instead of creating a new one. */
export async function unlinkedProfiles(db: Db, limit = 500) {
  return db
    .select({ id: ascendParticipants.id, name: ascendParticipants.fullName })
    .from(ascendParticipants)
    .where(and(isNull(ascendParticipants.userId), eq(ascendParticipants.active, true)))
    .orderBy(asc(ascendParticipants.fullName))
    .limit(limit);
}

export type MembershipError =
  | "forbidden"
  | "invalid"
  | "bad_login"
  | "profile_inactive"
  | "profile_taken"
  | "bad_cohort"
  | "other_cohort"
  | "closed_outcome"
  | "reason_required"
  | "confirm_required"
  | "own_enrolment"
  | "login_taken"
  | "failed";
export type MembershipResult =
  | { ok: true; outcome: "assigned" | "reopened" | "unchanged" | "withdrawn" | "notEnrolled" }
  | { ok: false; error: MembershipError; values?: Record<string, string> };

const todayIst = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class Refused extends Error {
  constructor(readonly error: MembershipError, readonly values?: Record<string, string>) {
    super(error);
  }
}

/** Lock the login FOR SHARE and check it may be an ASCEND participant's. */
async function lockedLogin(tx: Parameters<Parameters<Db["transaction"]>[0]>[0], userId: string) {
  const [login] = await tx
    .select({ role: users.role, active: users.active, deletedAt: users.deletedAt, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .for("share");
  if (!login || !login.active || login.deletedAt || !ASCEND_LOGIN_ROLES.includes(login.role)) throw new Refused("bad_login");
  return login;
}

/**
 * Make `userId` an ASCEND participant of `cohortId`. `linkProfileId`: an unlinked profile to claim,
 * or null to use her own profile or make a minimal one. super_admin only.
 */
export async function assignAscend(
  db: Db,
  actor: Actor,
  input: { userId: string; cohortId: string; linkProfileId: string | null },
): Promise<MembershipResult> {
  if (!(await onlySuperAdmin(actor, "membership", UUID.test(input.userId) ? input.userId : null))) return { ok: false, error: "forbidden" };
  if (!UUID.test(input.userId) || !UUID.test(input.cohortId) || (input.linkProfileId !== null && !UUID.test(input.linkProfileId))) {
    return { ok: false, error: "invalid" };
  }
  try {
    return await db.transaction(async (tx) => {
      const login = await lockedLogin(tx, input.userId);
      // The cohort is ASCEND's and not closed; read FOR SHARE so closing it waits for this.
      const [cohort] = await tx
        .select({ id: cohorts.id, programmeId: cohorts.programmeId, status: cohorts.status })
        .from(cohorts)
        .where(eq(cohorts.id, input.cohortId))
        .for("share");
      if (!cohort || cohort.programmeId !== ASCEND_PROGRAMME_ID || cohort.status === "closed") throw new Refused("bad_cohort");

      // Her profile: the one already linked to this login, else a named unlinked one, else a minimal new one.
      let [profile] = await tx
        .select({ id: ascendParticipants.id, active: ascendParticipants.active })
        .from(ascendParticipants)
        .where(eq(ascendParticipants.userId, input.userId))
        .for("update");
      let profileHow: "existing" | "linked" | "created" = "existing";
      if (!profile) {
        if (input.linkProfileId) {
          const claimed = await tx
            .update(ascendParticipants)
            .set({ userId: input.userId, updatedAt: new Date() })
            .where(and(eq(ascendParticipants.id, input.linkProfileId), isNull(ascendParticipants.userId)))
            .returning({ id: ascendParticipants.id, active: ascendParticipants.active });
          if (!claimed.length) throw new Refused("profile_taken");
          profile = claimed[0]!;
          profileHow = "linked";
        } else {
          const fullName = (login.name?.trim() || login.email.split("@")[0] || "Participant").slice(0, 160);
          const [made] = await tx
            .insert(ascendParticipants)
            .values({ userId: input.userId, fullName, institutionKind: "na" })
            .returning({ id: ascendParticipants.id, active: ascendParticipants.active });
          profile = made!;
          profileHow = "created";
        }
      }
      // A deactivated profile is reactivated deliberately, in the participants grid: never silently here.
      if (!profile.active) throw new Refused("profile_inactive");
      await giveUsername(tx, profile.id);

      const existing = await tx
        .select({ id: programmeEnrolments.id, status: programmeEnrolments.status, cohortId: programmeEnrolments.cohortId, cohortCode: cohorts.code })
        .from(programmeEnrolments)
        .innerJoin(cohorts, eq(cohorts.id, programmeEnrolments.cohortId))
        .where(and(eq(programmeEnrolments.programmeId, ASCEND_PROGRAMME_ID), eq(programmeEnrolments.ascendParticipantId, profile.id)))
        .for("update", { of: programmeEnrolments });
      const open = existing.find((e) => (OPEN as readonly string[]).includes(e.status));
      if (open) {
        if (open.cohortId === input.cohortId) {
          if (profileHow !== "existing") await auditAssigned(tx, actor, input, profile.id, profileHow, "unchanged");
          return { ok: true as const, outcome: "unchanged" as const };
        }
        throw new Refused("other_cohort", { cohort: open.cohortCode });
      }
      const sameCohort = existing.find((e) => e.cohortId === input.cohortId);
      let enrolment: "created" | "reopened";
      if (sameCohort) {
        if (sameCohort.status !== "withdrawn") throw new Refused("closed_outcome");
        await tx
          .update(programmeEnrolments)
          .set({ status: "active", endedOn: null, statusReason: null, statusChangedAt: new Date(), statusChangedByUserId: actor.id, updatedAt: new Date() })
          .where(eq(programmeEnrolments.id, sameCohort.id));
        enrolment = "reopened";
      } else {
        await tx.insert(programmeEnrolments).values({
          programmeId: ASCEND_PROGRAMME_ID,
          cohortId: input.cohortId,
          ascendParticipantId: profile.id,
          status: "active",
          source: "manual",
          statusChangedAt: new Date(),
          statusChangedByUserId: actor.id,
        });
        enrolment = "created";
      }
      await auditAssigned(tx, actor, input, profile.id, profileHow, enrolment);
      return { ok: true as const, outcome: enrolment === "created" ? ("assigned" as const) : ("reopened" as const) };
    });
  } catch (err) {
    if (err instanceof Refused) return { ok: false, error: err.error, values: err.values };
    const c = (err as { code?: string; constraint?: string } | null) ?? {};
    if (c.code === "23505" && c.constraint === "ascend_participants_user_uq") return { ok: false, error: "login_taken" };
    console.error("[mel.membership] assign failed", err);
    return { ok: false, error: "failed" };
  }
}

async function auditAssigned(
  tx: Parameters<Parameters<Db["transaction"]>[0]>[0],
  actor: Actor,
  input: { userId: string; cohortId: string },
  participantId: string,
  profile: string,
  enrolment: string,
) {
  await recordAuditTx(tx, {
    action: "ascend.membership_assigned",
    entityType: "ascend_participant",
    entityId: participantId,
    userId: actor.id,
    metadata: { userId: input.userId, cohortId: input.cohortId, profile, enrolment },
  });
}

/** Withdraw her open ASCEND enrolment (the "No" of the panel). Her profile, consent, answers and history stay. super_admin only. */
export async function withdrawAscend(
  db: Db,
  actor: Actor,
  input: { userId: string; reason: string; confirm: boolean },
): Promise<MembershipResult> {
  if (actor.role !== "super_admin") return { ok: false, error: "forbidden" };
  if (!UUID.test(input.userId)) return { ok: false, error: "invalid" };
  const reason = input.reason.replace(/\s+/g, " ").trim();
  if (!reason || reason.length > 240 || reason.includes("\u0000")) return { ok: false, error: "reason_required" };
  if (!input.confirm) return { ok: false, error: "confirm_required" };
  if (input.userId === actor.id) return { ok: false, error: "own_enrolment" };
  try {
    return await db.transaction(async (tx) => {
      const [profile] = await tx
        .select({ id: ascendParticipants.id })
        .from(ascendParticipants)
        .where(eq(ascendParticipants.userId, input.userId))
        .for("update");
      if (!profile) return { ok: true as const, outcome: "notEnrolled" as const };
      const open = await tx
        .select({ id: programmeEnrolments.id, cohortId: programmeEnrolments.cohortId })
        .from(programmeEnrolments)
        .where(
          and(
            eq(programmeEnrolments.programmeId, ASCEND_PROGRAMME_ID),
            eq(programmeEnrolments.ascendParticipantId, profile.id),
            inArray(programmeEnrolments.status, [...OPEN]),
          ),
        )
        .for("update");
      if (!open.length) return { ok: true as const, outcome: "notEnrolled" as const };
      for (const e of open) {
        await tx
          .update(programmeEnrolments)
          .set({
            status: "withdrawn",
            endedOn: todayIst(),
            statusReason: reason,
            statusChangedAt: new Date(),
            statusChangedByUserId: actor.id,
            updatedAt: new Date(),
          })
          .where(eq(programmeEnrolments.id, e.id));
        await recordAuditTx(tx, {
          action: "ascend.membership_withdrawn",
          entityType: "ascend_participant",
          entityId: profile.id,
          userId: actor.id,
          metadata: { userId: input.userId, enrolmentId: e.id, cohortId: e.cohortId, hasReason: true },
        });
      }
      return { ok: true as const, outcome: "withdrawn" as const };
    });
  } catch (err) {
    console.error("[mel.membership] withdraw failed", err);
    return { ok: false, error: "failed" };
  }
}
