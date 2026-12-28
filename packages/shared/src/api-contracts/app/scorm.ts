// POST /api/app/v1/scorm/{id}/ticket (spec 174, F16 R10; WP 7.5): an interactive
// module opened from the phone, online only.

import { z } from "zod";

/** An address on this server. It opens the module once, within 60 seconds, in a browser window. */
export const scormTicketResponse = z.object({ path: z.string().regex(/^\/api\/scorm\/open\?ticket=[A-Za-z0-9_-]{43}$/) }).strict();
export type ScormTicketResponse = z.infer<typeof scormTicketResponse>;
