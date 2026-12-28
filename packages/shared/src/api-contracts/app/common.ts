// Shared by the contracts of /api/app/v1 (spec 174, F3): the routes of the GML
// phone app. Plain zod: the server, the tests and the phone load these files.
// The objects are strict, so an answer that says more than its contract fails a test.

import { z } from "zod";

export const iso = z.string().datetime();
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

/** Words by language, as in the activity definition. */
export const text = z.object({ en: z.string(), hi: z.string().optional(), bo: z.string().optional() }).strict();
/** The languages somebody has checked: `textFor` shows no other. */
export const reviewed = z.array(z.string()).optional();

/** Sent with every request: the version of the app, such as 1.4.0. */
export const APP_VERSION_HEADER = "x-app-version";

/**
 * Every refusal is one code and nothing about why. The phone acts on the status:
 *   401  refresh the session once, then sign in again (nothing written on the phone is lost)
 *   403  the code says what to do; `password_change_required` is done on the website
 *   404  not there, not hers, or the app API is switched off
 *   426  `update_required`: the app is too old for this server; it keeps what is unsent and says so
 *   429  wait `retryAfterMs`
 *   503  no answer today: keep everything and try again
 */
export const appError = z.object({ error: z.string().regex(/^[a-z_]+$/), retryAfterMs: z.number().optional() }).strict();
export type AppError = z.infer<typeof appError>;
