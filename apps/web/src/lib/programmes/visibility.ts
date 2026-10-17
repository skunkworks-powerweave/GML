// What staff may see of the people in a cohort or session (spec 172, SC-02; plan E.5).
//
// One table, read by every surface that shows a trainer, an assistant, a
// training observer or a volunteer the people around them: the sheet a trainer
// marks attendance on (lib/training/attendance.ts, lib/rtt/attendance.ts) and
// the training observation page. A surface gets a participant through
// projectParticipant and shows what comes back; it never picks fields itself,
// so a field is shown or hidden here and nowhere else.
//
// Phone, email, the year of joining a role, the year of retirement and the
// consent file are staff's never (BQ-15): they are not in ParticipantFacts, so
// no staff query reads them and there is nothing to forget to remove. Of
// consent a trainer sees the status alone.
//
// An admin is outside the table (the admin pages hold the whole record) and
// sees every field a sheet carries.
//
// Takes no database, so the behaviour suite can run it directly.

import { sql, type SQL } from "drizzle-orm";
import { users } from "@gml/db/schema";
import type { SessionDuty } from "../training/access";
import type { ConsentState } from "./progress";

export type Viewer = SessionDuty | "admin";

/** The participant, as far as staff are concerned. */
export type ParticipantFacts = {
  /** Her name in both scripts; `hi` is null when none is held. */
  name: { en: string; hi: string | null };
  /** Her school, or the institution she works at. */
  institution: string | null;
  /** Her zone, else her district. */
  place: string | null;
  designation: string | null;
  trainingLanguage: string | null;
  /** The status of her consent form, never the form; null where the programme asks for none (RTT). */
  consent: ConsentState | null;
};

export type ParticipantField = keyof ParticipantFacts;
export type VisibleParticipant = Partial<ParticipantFacts>;

const EVERY_FIELD: readonly ParticipantField[] = ["name", "institution", "place", "designation", "trainingLanguage", "consent"];

/** Exhaustive: a new duty does not compile until it is given its fields. */
export const PARTICIPANT_FIELDS: Record<Viewer, readonly ParticipantField[]> = {
  admin: EVERY_FIELD,
  trainer: EVERY_FIELD,
  assistant_trainer: ["name", "institution", "place", "designation", "trainingLanguage"],
  training_observer: ["name"],
  support: [],
};

export const mayShow = (viewer: Viewer, field: ParticipantField): boolean => PARTICIPANT_FIELDS[viewer].includes(field);

/** `facts`, cut down to the fields `viewer` may see. */
export function projectParticipant(viewer: Viewer, facts: ParticipantFacts): VisibleParticipant {
  const out: VisibleParticipant = {};
  for (const f of PARTICIPANT_FIELDS[viewer]) Object.assign(out, { [f]: facts[f] });
  return out;
}

/**
 * A login as `viewer` is shown it, for "marked by" and "staffed on this
 * session": an admin the name, else the email (as ever); staff the name alone,
 * never the email (review finding SEC-5). A login with no name is null, for
 * the caller's neutral wording. Needs `users` in the query.
 */
export function loginLabel(viewer: Viewer): SQL<string | null> {
  return viewer === "admin" ? sql<string | null>`coalesce(${users.name}, ${users.email})` : sql<string | null>`nullif(btrim(${users.name}), '')`;
}
