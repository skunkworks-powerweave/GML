// POST /api/app/v1/files: a photo or a PDF for her answers, as multipart with the
// fields below and the bytes as `file`. The rules are the website's: PDF, JPEG or
// PNG by the bytes, at most 9 MiB, at most 10 on an attempt, and a picture that
// still says where it was taken is refused.
//
// Rules for whoever writes the phone's side:
//   - `id` is made by the phone and is the file's id from then on, also in the
//     `files` of a submission. The same id with the same bytes again (the answer
//     was lost) stores nothing and is answered the same.
//   - The same bytes under another id are one file on an attempt: the answer names
//     the one that is there, and the phone takes that id.
//   - `attempt` and `revision` are her draft with the file in it: a submission
//     made after this answer is made on these. Without a draft the first file
//     starts one; on work sent back it starts the next attempt with the earlier
//     answers in it.
//   - A refused file stays on the phone and is shown with the reason.
//
// DELETE /api/app/v1/files/{id}?enrolmentId=&activityId= takes a file off her
// draft. A repeat is answered the same, with her draft as it is then. 404
// not_found also for a file that never arrived: the phone has nothing to remove.
//
// Refusals:
//   400 bad_request          not this form
//   404 not_found            not an activity of hers, or an id that is somebody else's
//   403 forbidden            the activity asks for no file
//   409 closed | enrolment_closed | already_submitted | version_unknown | too_many
//   409 id_used              her id, with other bytes
//
// An ordinary task (no workbook) is named by `enrolmentId` and `assignmentId` instead, in the form and in the query:
// the same rules, ids and codes; `revision` is 0, `attempt` the draft's. 409 not_open for a task that takes no work.
//   413 too_large
//   422 unsupported | truncated | location
//   502 storage              try again

import { z } from "zod";
import { uuid } from "./bootstrap";

const lower = uuid.toLowerCase();
/** Where a file goes: an upload box of a workbook activity, or an ordinary task. */
const box = { enrolmentId: lower, activityId: lower };
const ordinary = z.object({ enrolmentId: lower, assignmentId: lower }).strict();

export const fileFields = z.union([z.object({ id: lower, ...box, versionId: lower }).strict(), ordinary.extend({ id: lower }).strict()]);

export const fileResponse = z.object({ fileId: uuid, attempt: z.number().int().min(1), revision: z.number().int().min(0) }).strict();
export type FileResponse = z.infer<typeof fileResponse>;

export const fileWhere = z.union([z.object(box).strict(), ordinary]);

export const fileRemoved = z.object({ attempt: z.number().int().min(0), revision: z.number().int().min(0) }).strict();
export type FileRemoved = z.infer<typeof fileRemoved>;
