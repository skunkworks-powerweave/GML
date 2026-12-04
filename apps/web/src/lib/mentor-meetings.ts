import { sql } from "drizzle-orm";
import { mentorMeetings, mentorPairings } from "@gml/db/schema";

/**
 * The meetings a pairing counts: booked and held. A cancelled or a missed one
 * stays on the record but is not a meeting the pairing had. The cached
 * counters (mentorship/[pairingId]/actions.ts) and the pairing page's headline
 * both use this, so the two cannot disagree again.
 */
export const countedMeeting = sql`${mentorMeetings.status} NOT IN ('cancelled', 'missed')`;

/**
 * A pairing's last meeting, inside a query over mentor_pairings: the latest
 * counted one whose time has passed (the pairing page reads it as Held), never
 * a booking still to come (UAT M4). Read where it is shown, not from
 * mentor_pairings.last_meeting_at: nothing writes the pairing when a booking's
 * time passes, so a stored date cannot follow it.
 */
export const lastHeldMeetingAt = sql`(SELECT max(${mentorMeetings.scheduledAt}) FROM ${mentorMeetings}
  WHERE ${mentorMeetings.pairingId} = ${mentorPairings.id} AND ${countedMeeting} AND ${mentorMeetings.scheduledAt} <= now())`.mapWith(
  mentorPairings.lastMeetingAt,
);
