// POST /api/app/v1/sync: what the phone changed goes up, what is new comes back.
//
// Rules for whoever writes the phone's side:
//   - One request at a time. A lost answer: send the same changes again, with the same ids, before anything newer. The
//     server decides a change once and says the same again. The answer to a request that was given up is thrown away.
//   - A change without a result (or with `wait`) goes into every message until it has one. An id is used for one
//     change; trying again after `conflict` or `refused` is a new change with a new id. So a change that has been in a
//     message is never edited or joined with a newer one, also when no answer came. An id that comes again with
//     something else is refused with `id_used`; only `dependsOn` may be left out the second time.
//   - After five seconds the server begins no further change and answers `wait` with `not_tried` for the rest: send
//     those at once. A `wait` without it was tried, and may stay like that: it must not hold up the others.
//   - A message has at most 50 changes and 1 MB. Too large is a 413 with `too_large`: send fewer changes at a time.
//   - When a change is refused, a submission or a `copyResolve` that depends on it is dropped: her words are not in her
//     work, and the saved copy may be all there is of them. Any other that depends on it loses its `dependsOn`.
//   - Only a cursor of the last 60 days lets changes in. Without one a change is refused with `too_old`, and the answer
//     is everything there is (`full`). Nobody can say then whether the change was carried out long ago. So compare: what
//     is there already is dropped, and so is an answer that was only cleared; a submission is asked of her again; the
//     rest is sent again as it was, and where the server has something else it keeps both. A phone that has just signed
//     in asks once with `cursor: null` and no changes, before anything is written on it.
//   - `deviceId` is one for each person who signs in on the phone. The clock of the phone decides nothing.
//   - Until Start or the first answer reached the server, `versionId` is the version the phone shows, also when the
//     cohort has a newer one by now. Start is told with a `resume` change.
//   - RTT (`rttTick`, `rttPlace`) and ordinary tasks (`task`, `taskSubmit`) are beside all this: no version, no saved
//     copy. A task the server does not take is `refused`, and the phone keeps her words.

import { z } from "zod";
import { iso, reviewed, text } from "./common";
import { activity, enrolmentWith, media, note, uuid } from "./bootstrap";

export const MAX_CHANGES = 50;
/** A day: no lesson video is longer. */
export const MAX_PLACE_SECONDS = 86_400;
/** The longest answer to an ordinary task, its line breaks counted as one character. */
export const DRAFT_MAX = 20_000;

const id = uuid.toLowerCase();
/** Text the database can store: no NUL, no half of a surrogate pair. */
const words = z.string().refine((s) => !/[\u0000\ud800-\udfff]/u.test(s), "unstorable");
const answers = z.record(words, z.union([words, z.array(words)]));
const revision = z.number().int().min(0);

/**
 * `dependsOn`: the change this one was made on top of, when that one had no result yet: for `answers` the one before it
 * on the activity, for a note the one before it on the note, for `submit` the last `answers`. Unknown to the server:
 * `wait`. A submission sends the draft as that change left it, and is refused with `depends_failed` when that change
 * was not accepted. A note is changed from what that change left. A saved copy she put back into her work is settled
 * with the change that did it; when that one was not accepted the copy stays, with `depends_failed`. For the other
 * kinds it is the order.
 */
const own = { id, dependsOn: id.optional() };
const every = { ...own, enrolmentId: id };
const onActivity = { ...every, activityId: id, versionId: id };
/** An ordinary task of the programme of one of her enrolments, RTT or ASCEND; never a workbook task. */
const onTask = { ...every, assignmentId: id, body: words, linkUrl: words.nullable() };
/** A short digest of a task's attempt, text and link. The phone never makes one: it sends back what the server gave. */
const mark = z.number().int().min(0).max(2_147_483_647);

export const change = z.discriminatedUnion("kind", [
  /** The questions she changed ("" or [] clears one), and in `base` what each of them had before; no entry: it was empty. */
  z.object({ ...onActivity, kind: z.literal("answers"), answers, base: answers }).strict(),
  /** Passed parts and ticked blocks, to add. */
  z.object({ ...onActivity, kind: z.literal("parts"), parts: z.array(z.string()) }).strict(),
  z
    .object({
      ...onActivity,
      kind: z.literal("resume"),
      resume: z.object({ part: z.string().optional(), video: z.record(z.number()).optional(), practice: z.record(z.record(z.string())).optional() }).strict(),
    })
    .strict(),
  /** `noteId` is made by the phone; `base` is the note's `revision` the server last named, 0 for a new one. Never a guess. */
  z.object({ ...onActivity, kind: z.literal("note"), noteId: id, blockId: z.string(), body: words, base: revision }).strict(),
  z.object({ ...every, kind: z.literal("noteDelete"), noteId: id, base: revision }).strict(),
  /** A saved copy she has dealt with; `erase` also empties its text. */
  z.object({ ...every, kind: z.literal("copyResolve"), copyId: id, erase: z.boolean() }).strict(),
  /** "Mark as done" where nothing is handed in. */
  z.object({ ...onActivity, kind: z.literal("finish") }).strict(),
  /**
   * `answers`: all her answers as the check page showed them. When the server would hand in anything else, because
   * another phone wrote in between or a change of hers was not accepted, it is refused with `revision_conflict`: show
   * her what is there now and ask again. `files`: the ids of the files listed on it, in the order the server gave them;
   * without it there were none, and a draft with a file from the website is refused the same way. `base` is the draft
   * as the phone last had it; with `dependsOn` it is left out.
   */
  z.object({ ...onActivity, kind: z.literal("submit"), answers, files: z.array(id).max(10).optional(), base: z.object({ attempt: revision, revision }).strict().optional() }).strict(),
  /**
   * Her draft. `seen`: `seen` of the task as she had it in front of her; for a change that `dependsOn` the one before
   * it on the task, what that one left is compared instead. The server writes only when it holds that, or these very
   * words: otherwise `changed_elsewhere`, show both. The first draft, and the next after "changes requested", is
   * started by this. The answer's `revision` is the new `seen`. Other codes: too_long, invalid_link, not_found,
   * not_open, already_submitted, depends_failed.
   */
  z.object({ ...onTask, kind: z.literal("task"), seen: mark }).strict(),
  /**
   * Send it. `body`, `linkUrl` and `files` as she saw them on pressing Send, `seen` as for `task`: anything else on the
   * server is `changed_elsewhere`. With `dependsOn` the `task` change before it must have been accepted, and `seen` is
   * left out. Also: empty, not_found, not_open, already_submitted, depends_failed.
   */
  z.object({ ...onTask, kind: z.literal("taskSubmit"), files: z.array(id).max(10), seen: mark.optional() }).strict(),
  // RTT hangs on no enrolment: the server shows her the subject, or the change is `not_found`.
  /** A lesson or reading ticked, or unticked. The last one the server accepts is what stays. */
  z.object({ ...own, kind: z.literal("rttTick"), item: z.enum(["lesson", "reading"]), itemId: id, done: z.boolean() }).strict(),
  /** How far she is in a lesson video, in whole seconds. The furthest wins. */
  z.object({ ...own, kind: z.literal("rttPlace"), lessonId: id, seconds: z.number().int().min(0).max(MAX_PLACE_SECONDS) }).strict(),
]);
export type Change = z.infer<typeof change>;

export const syncRequest = z
  .object({
    deviceId: id,
    /** The phone's own time, for whoever looks for a fault. It decides nothing and is not kept. */
    sentAt: iso,
    cursor: z.string().max(65_536).nullable(),
    /** Each is read by `change` on its own: one that is not understood is refused, and does not stop the others. */
    changes: z.array(z.object({ id }).passthrough()).max(MAX_CHANGES),
  })
  .strict();
export type SyncRequest = z.infer<typeof syncRequest>;

/**
 *   accepted   done
 *   conflict   not done, or not all of it; every word of it is on the server, as her work or in her saved copies
 *   refused    not done, and the server has not kept its text: the phone keeps it and says so
 *   wait       nothing decided: send it again with the next message
 */
const result = z
  .object({
    id: uuid,
    result: z.enum(["accepted", "conflict", "refused", "wait"]),
    /** With wait: `not_tried` or nothing. With conflict and refused: `depends_failed`, `too_old` or a code of the workbook (lib/workbook/errors.ts). */
    error: z.string().regex(/^[a-z_]+$/).optional(),
    /** The activity, note or copy. A note can have another id than was sent: hers from another phone, with the same text. */
    recordId: uuid.optional(),
    /** After `answers`: the draft now. After `note` and `noteDelete`: the note's revision. */
    attempt: z.number().int().optional(),
    revision: z.number().int().optional(),
  })
  .strict();
export type ChangeResult = z.infer<typeof result>;

/** Private: her text that did not become her work, with the words of the questions it answers. */
const copy = z
  .object({
    id: uuid,
    enrolmentId: uuid,
    activityId: uuid,
    /** The note box; null when `payload` is answers by question. */
    blockId: z.string().nullable(),
    kind: z.enum(["answers", "note"]),
    reason: z.string(),
    payload: z.record(z.unknown()),
    createdAt: iso,
    activityTitle: text.optional(),
    reviewed,
    labels: z.record(text),
    options: z.record(z.record(text)),
  })
  .strict();

export const syncResponse = z
  .object({
    serverTime: iso,
    /** As in bootstrap: until then the phone may show what it holds without contact with the server. */
    offlineUntil: iso,
    /** One for each change, in the order they were sent. */
    results: z.array(result),
    /** Keep it with what came with it, in one step, and send it next time. It says nothing the phone could read. */
    cursor: z.string(),
    /** Everything there is: whatever the phone holds and this does not name is gone. */
    full: z.boolean(),
    // A list is there as a whole when anything in it changed, and null when it is as the phone has it. What a list no
    // longer names is gone (but not the phone's own changes that are still to be sent).
    enrolments: z.array(enrolmentWith(uuid)).nullable(),
    noteIds: z.array(uuid).nullable(),
    copyIds: z.array(uuid).nullable(),
    media: z.array(media).nullable(),
    // Only what is new or changed, each as a whole.
    activities: z.array(activity.extend({ enrolmentId: uuid }).strict()),
    notes: z.array(note),
    copies: z.array(copy),
  })
  .strict();
export type SyncResponse = z.infer<typeof syncResponse>;
