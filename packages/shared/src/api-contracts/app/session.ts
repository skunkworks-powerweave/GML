// POST and DELETE /api/app/v1/session.

import { z } from "zod";

/**
 * Sign in with the login of the website, or go on with a refresh token. A
 * refresh token works once: keep the new one before using the new access token.
 */
export const sessionRequest = z.union([
  z.object({ email: z.string().trim().toLowerCase().min(1), password: z.string().min(1) }),
  z.object({ refreshToken: z.string().min(1) }),
]);
export type SessionRequest = z.input<typeof sessionRequest>;

export const sessionResponse = z
  .object({
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1),
    /** Seconds from now, because the phone's clock cannot be trusted. */
    expiresIn: z.number().int().positive(),
    user: z.object({ id: z.string().uuid(), name: z.string().nullable(), email: z.string().nullable(), role: z.string() }).strict(),
  })
  .strict();
export type SessionResponse = z.infer<typeof sessionResponse>;

// DELETE takes no body and answers 204. An expired access token is refused:
// refresh first, then sign out.
