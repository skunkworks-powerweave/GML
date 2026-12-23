// /api/app/v1/devices: the phone a person gets notifications on.
// POST registers it or brings it up to date, DELETE before she signs out ends it. Both answer 204 with no body.

import { z } from "zod";
import { uuid } from "./bootstrap";

export const deviceRequest = z
  .object({
    /** The one of the sync. */
    deviceId: uuid,
    platform: z.enum(["android", "ios"]),
    appVersion: z.string().min(1).max(32),
    /** null while she has not allowed notifications. A token that comes with another login leaves the one it was with. */
    pushToken: z.string().min(1).max(255).nullable(),
  })
  .strict();
export const deviceGone = z.object({ deviceId: uuid }).strict();

/** 07:00 in India after `now`, or null when a phone may be disturbed now: a push from the server and a reminder of the phone itself. */
export function quietUntil(now: Date): Date | null {
  const offset = 330 * 60_000;
  const india = new Date(now.getTime() + offset);
  const hour = india.getUTCHours();
  if (hour >= 7 && hour < 21) return null;
  const day = india.getUTCDate() + (hour >= 21 ? 1 : 0);
  return new Date(Date.UTC(india.getUTCFullYear(), india.getUTCMonth(), day, 7) - offset);
}
