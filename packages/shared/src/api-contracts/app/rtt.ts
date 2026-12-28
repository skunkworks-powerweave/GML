// RTT on the phone (the website's /rtt pages):
//   GET /api/app/v1/rtt                  the subjects she is shown, and what is next
//   GET /api/app/v1/rtt/subjects/{id}    modules, lessons, readings, quizzes, SCORM, sessions
//   GET /api/app/v1/rtt/lessons/{id}     one lesson's text
//
// Reading only. What she is shown is decided as on the website (district, zone,
// retired subjects, subjects she started before a move); a subject that leaves
// her list, and its lessons, leave the phone. Teach-backs, mentorship and
// observation are on the website.
//
// No answer carries a quiz's questions or key, a storage key or a signed link:
// a video, an uploaded PDF and a SCORM module are only named here.
//
// Refusals:
//   403 forbidden   this login has no RTT
//   404 not_found   no such subject or lesson for her (missing, or one she is not shown)

import { z } from "zod";
import { iso, sha256 } from "./common";

const id = z.string().uuid();
const count = z.number().int().nonnegative();

/** Her counts in one subject (lib/rtt/progress.ts). */
export const rttProgress = z
  .object({
    lessonsDone: count,
    lessonsTotal: count,
    readingsDone: count,
    readingsTotal: count,
    quizzesPassed: count,
    quizzesTotal: count,
    /** Attended (on time or late) of the sessions her attendance was taken at. */
    sessionsPresent: count,
    sessionsMarked: count,
    modulesCompleted: count,
    modulesTotal: count,
  })
  .strict();

export const rttHomeResponse = z
  .object({
    /** In curriculum order: phase, term, name. */
    subjects: z.array(
      z
        .object({
          id,
          name: z.string(),
          code: z.string().nullable(),
          /** false: retired; only an administrator is shown one. */
          active: z.boolean(),
          phase: z.string(),
          term: z.string(),
          /** Hers from before a move to another school. */
          kept: z.boolean(),
          /** null: staff have no progress of their own. */
          progress: rttProgress.nullable(),
        })
        .strict(),
    ),
    /** What "Continue" offers; "done": nothing left; null: nothing to offer (no subjects, or staff). */
    next: z
      .union([
        z.literal("done"),
        z
          .object({
            kind: z.enum(["lesson", "reading", "quiz", "scorm"]),
            subjectId: id,
            subjectName: z.string(),
            title: z.string(),
            /** The lesson's or SCORM module's id, or the quiz's slug; null for a reading. */
            ref: z.string().nullable(),
          })
          .strict(),
      ])
      .nullable(),
  })
  .strict();
export type RttHomeResponse = z.infer<typeof rttHomeResponse>;

export const rttSubjectResponse = z
  .object({
    id,
    name: z.string(),
    code: z.string().nullable(),
    active: z.boolean(),
    phase: z.string().nullable(),
    term: z.string().nullable(),
    /** The zone or district it is taught in; null: the whole programme. */
    taughtIn: z.string().nullable(),
    /** The first module with a lesson not done; null: no modules. */
    resumeModuleId: id.nullable(),
    modules: z.array(
      z
        .object({
          id,
          sequence: z.number().int(),
          title: z.string(),
          description: z.string().nullable(),
          /** A lesson the phone holds under this hash need not be asked for again. */
          lessons: z.array(z.object({ id, title: z.string(), hash: sha256, done: z.boolean() }).strict()),
        })
        .strict(),
    ),
    readings: z.array(
      z
        .object({
          id,
          title: z.string(),
          /** "pdf": uploaded, opened by a later version of the app; "link": `url`; "none": nothing to open. */
          kind: z.enum(["pdf", "link", "none"]),
          url: z.string().url().nullable(),
          done: z.boolean(),
        })
        .strict(),
    ),
    assessments: z.array(
      z
        .object({
          id,
          slug: z.string(),
          title: z.string(),
          passThreshold: z.number().int(),
          maxAttempts: z.number().int().nullable(),
          timeLimitSeconds: z.number().int().nullable(),
          attempts: count,
          bestScore: z.number().int().nullable(),
          passed: z.boolean(),
          /** No tries left. */
          spent: z.boolean(),
        })
        .strict(),
    ),
    scorm: z.array(
      z
        .object({
          id,
          title: z.string(),
          kind: z.literal("scorm"),
          /** false: withdrawn; only an administrator is shown one. */
          active: z.boolean(),
          /** The module's own report: "not attempted", "incomplete", "completed", "passed", "failed", "browsed". */
          status: z.string(),
          scoreRaw: z.number().nullable(),
        })
        .strict(),
    ),
    /** Cancelled sessions are not listed. */
    sessions: z.array(
      z
        .object({
          id,
          title: z.string(),
          type: z.string().nullable(),
          scheduledAt: iso.nullable(),
          durationMin: z.number().int().nullable(),
          upcoming: z.boolean(),
          /** The meeting or the recording. */
          link: z.string().url().nullable(),
          attendance: z.enum(["present", "late", "absent", "excused"]).nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type RttSubjectResponse = z.infer<typeof rttSubjectResponse>;

export const rttLessonResponse = z
  .object({
    id,
    subjectId: id,
    subjectName: z.string(),
    moduleId: id,
    moduleSequence: z.number().int(),
    moduleTitle: z.string(),
    title: z.string(),
    /** The stored Markdown, never HTML; draw any markup in it as text. */
    body: z.string().nullable(),
    hash: sha256,
    /** Lesson `position` of `total` in the subject, counted from 1. */
    position: z.number().int().positive(),
    total: z.number().int().positive(),
    previousId: id.nullable(),
    nextId: id.nullable(),
    done: z.boolean(),
    video: z.object({ id, title: z.string(), kind: z.literal("video") }).strict().nullable(),
  })
  .strict();
export type RttLessonResponse = z.infer<typeof rttLessonResponse>;
