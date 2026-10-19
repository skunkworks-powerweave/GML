import { sql } from "drizzle-orm";
import { mentorMeetings } from "@gml/db/schema";

/**
 * The meetings a pairing counts: booked and held. A cancelled or a missed one
 * stays on the record but is not a meeting the pairing had. The cached
 * counters (mentorship/[pairingId]/actions.ts) and the pairing page's headline
 * both use this, so the two cannot disagree again.
 */
export const countedMeeting = sql`${mentorMeetings.status} NOT IN ('cancelled', 'missed')`;
