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
