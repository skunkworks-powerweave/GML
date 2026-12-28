// GET /api/app/v1/bootstrap: everything small that the phone needs, as it stood
// at one moment. Activity texts are fetched one by one from versions/{id}, and
// only when `hash` is not the one the phone holds.

import { z } from "zod";
import { day, iso, reviewed, sha256, text } from "./common";
import { rttProgress } from "./rtt";

export const uuid = z.string().uuid();
const answers = z.record(z.union([z.string(), z.array(z.string())]));

/** Her work on one activity, with the revisions a later change has to name. */
const work = z
  .object({
    /** The latest attempt, 0 and null when there is none. `revision` is the draft's, 0 when there is no draft. */
    attempt: z.number().int(),
    status: z.string().nullable(),
    revision: z.number().int(),
    answers,
    submittedAt: iso.nullable(),
    feedback: z.string().nullable(),
    progressRevision: z.number().int(),
    parts: z.array(z.string()),
    /** The part she is in, seconds reached of each video, and her practice picks by block and item. */
    resume: z.object({ part: z.string().optional(), video: z.record(z.number()).optional(), practice: z.record(z.record(z.string())).optional() }).strict(),
    startedAt: iso.nullable(),
    doneAt: iso.nullable(),
    /**
     * Her files on that attempt, added on the website: names for the check page, ids for `submit`. None for work sent
     * back: the next attempt starts without them.
     */
    files: z.array(z.object({ id: uuid, name: z.string().nullable(), type: z.string(), size: z.number().int().nullable() }).strict()),
  })
  .strict();

export const activity = z
  .object({
    id: uuid,
    code: z.string(),
    title: text,
    reviewed,
    state: z.enum(["not_open", "not_started", "in_progress", "ready", "submitted", "waiting", "changes_requested", "done", "exempt", "rejected", "closed"]),
    done: z.boolean(),
    required: z.boolean(),
    donePolicy: z.enum(["confirm", "submit", "approve"]),
    sessionPhase: z.enum(["before", "in", "after"]).nullable(),
    minutes: z.number().int().nullable(),
    dueOn: day.nullable(),
    opensAt: iso.nullable(),
    addedOn: day.nullable(),
    exemptReason: z.string().nullable(),
    progress: z.object({ finished: z.number().int(), total: z.number().int() }).strict().nullable(),
    /** work: she may write. read: she may read. own: only what she wrote. null: not open yet, and then `version` and `work` are null too. */
    mode: z.enum(["work", "read", "own"]).nullable(),
    version: z.object({ id: uuid, hash: sha256, media: z.array(uuid) }).strict().nullable(),
    work: work.nullable(),
  })
  .strict();

const counts = z.object({ done: z.number().int(), required: z.number().int(), exempt: z.number().int() }).strict();
/** An enrolment with its modules; the sync names the activities by id only. */
export const enrolmentWith = <T extends z.ZodTypeAny>(activities: T) => {
  const module = z
    .object({ id: uuid, code: z.string(), title: text, reviewed, outcomes: z.array(text), counts: counts.nullable(), activities: z.array(activities) })
    .strict();
  return z
    .object({
      id: uuid,
      programmeName: z.string(),
      cohortLabel: z.string(),
      status: z.string(),
      /** null: nothing of a workbook for this enrolment. */
      workbook: z
        .object({
          /** False once withdrawn or "not completed": her own work only. */
          current: z.boolean(),
          /** The activity to go on with. */
          next: uuid.nullable(),
          added: z.array(z.object({ date: day, count: z.number().int() }).strict()),
          modules: z.array(module),
        })
        .strict()
        .nullable(),
    })
    .strict();
};

/** Private: her own, never shown to anybody else. */
export const note = z.object({ id: uuid, enrolmentId: uuid, activityId: uuid, blockId: z.string(), body: z.string(), revision: z.number().int(), updatedAt: iso }).strict();

/**
 * One of the media of the activities she may read. `offlineAllowed` false: nothing of it stays on the phone, so a copy
 * already there is removed. `download` null: there is no file to fetch (yet).
 */
export const media = z
  .object({
    id: uuid,
    kind: z.string(),
    offlineAllowed: z.boolean(),
    download: z.object({ bytes: z.number().int().positive(), sha256 }).strict().nullable(),
  })
  .strict();

/** A quiz she has sent, as My record names it: never an answer or a key. */
const taken = z.object({ title: z.string(), passed: z.boolean(), attempts: z.number().int(), lastAt: iso }).strict();

/** My record (lib/learning/record.ts), without mentorship and observation: counts and titles, never an answer. */
export const record = z
  .object({
    programmes: z.array(
      z
        .object({
          enrolmentId: uuid,
          programmeName: z.string(),
          cohortLabel: z.string(),
          status: z.string(),
          attended: z.number().int(),
          held: z.number().int(),
          phases: z.array(z.object({ label: z.string(), status: z.string() }).strict()),
        })
        .strict(),
    ),
    workbook: z.array(z.object({ title: text, reviewed, versionNo: z.number().int(), date: iso }).strict()),
    assignments: z.array(z.object({ id: uuid, title: z.string(), status: z.string(), at: iso }).strict()),
    /** RTT, for a teacher; left out for anybody else, as are the two lists below when empty. */
    learning: z
      .object({
        lessonsDone: z.number().int(),
        lessonsTotal: z.number().int(),
        subjects: z.array(rttProgress.extend({ id: uuid, name: z.string(), phase: z.string(), term: z.string() })),
      })
      .strict()
      .optional(),
    quizzes: z.array(taken).optional(),
    /** ASCEND assessments: under their own heading, never among the workbook. */
    assessments: z.array(taken).optional(),
  })
  .strict();

/**
 * One of her ordinary tasks, RTT or ASCEND (workbook tasks are in `enrolments`). `seen` goes back with the next
 * `task` change (sync.ts): it stands for the text and link of the open draft, or for none.
 */
const myTask = z
  .object({
    enrolmentId: uuid,
    id: uuid,
    programmeName: z.string(),
    ascend: z.boolean(),
    kind: z.string(),
    title: z.string(),
    instructions: z.string().nullable(),
    dueOn: day.nullable(),
    requiresReview: z.boolean(),
    /** She may write the next attempt. */
    canStart: z.boolean(),
    /** Her enrolment and the task take work: an open draft may be changed and sent. */
    open: z.boolean(),
    seen: z.number().int(),
    /** What the reviewer last said, also while she writes the next attempt. */
    feedback: z.string().nullable(),
    latest: z
      .object({
        attempt: z.number().int(),
        status: z.string(),
        feedback: z.string().nullable(),
        body: z.string().nullable(),
        linkUrl: z.string().nullable(),
        files: z.array(z.object({ id: uuid, name: z.string().nullable(), type: z.string(), size: z.number().int().nullable() }).strict()),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type MyTask = z.infer<typeof myTask>;

export const bootstrapResponse = z
  .object({
    serverTime: iso,
    /** Until then the phone may show what it holds without contact with the server. */
    offlineUntil: iso,
    user: z.object({ id: uuid, name: z.string().nullable(), email: z.string().nullable(), role: z.string() }).strict(),
    participant: z.object({ fullName: z.string(), hindiName: z.string().nullable() }).strict().nullable(),
    record,
    /** She may decide attempts at programme tasks: the phone offers her the queue. */
    reviewer: z.boolean(),
    enrolments: z.array(enrolmentWith(activity)),
    myTasks: z.array(myTask),
    /** The programme quizzes she may take or has sent (lib/quizzes/programme.ts). */
    assessments: z.array(
      z
        .object({
          slug: z.string(),
          title: z.string(),
          programmeName: z.string(),
          /** Done on the website: nothing of it is saved. */
          practice: z.boolean(),
          canTake: z.boolean(),
          attempts: z.number().int(),
          passed: z.boolean(),
          timeLimitSeconds: z.number().int().nullable(),
          maxAttempts: z.number().int().nullable(),
        })
        .strict(),
    ),
    notes: z.array(note),
    media: z.array(media),
    sessions: z.array(
      z
        .object({
          id: uuid,
          title: z.string(),
          scheduledAt: iso.nullable(),
          type: z.string().nullable(),
          venue: z.string().nullable(),
          link: z.string().nullable(),
          status: z.string(),
          cohortLabel: z.string(),
          /** Her own attendance mark. */
          mark: z.string().nullable(),
        })
        .strict(),
    ),
    tasks: z.array(
      z
        .object({
          enrolmentId: uuid,
          id: uuid,
          kind: z.string(),
          title: z.string(),
          dueOn: day.nullable(),
          requiresReview: z.boolean(),
          optional: z.boolean(),
          /** Done inside its activity, not on a task page. */
          workbook: z.boolean(),
          canStart: z.boolean(),
          latest: z.object({ attempt: z.number().int(), status: z.string(), feedback: z.string().nullable() }).strict().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type BootstrapResponse = z.infer<typeof bootstrapResponse>;
