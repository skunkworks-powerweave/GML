// The ASCEND screens of /api/app/v1 (spec 174, F3 and F4): consent, the
// baseline and endline questionnaire, reviewing, notifications and the progress
// figures. Consent, questionnaire, reviews and figures are online only: the
// phone keeps nothing of them. Each route says what the website's page of the
// same thing says; who may is that page's rule.

import { z } from "zod";
import { reviewed, iso, day, text } from "./common";
import { uuid } from "./bootstrap";

const words = z.record(z.string());

// GET /notifications (what /inbox lists, the newest fifty, unread first) and POST /notifications/read.
export const notificationsResponse = z
  .object({
    items: z.array(
      z
        .object({ id: uuid, kind: z.string(), subject: z.string(), body: z.string().nullable(), entityType: z.string().nullable(), entityId: z.string().nullable(), read: z.boolean(), createdAt: iso })
        .strict(),
    ),
    unread: z.number().int(),
  })
  .strict();
export type NotificationsResponse = z.infer<typeof notificationsResponse>;
/** No ids: all of hers. */
export const notificationsRead = z.object({ ids: z.array(uuid).max(500).optional() }).strict();
export const notificationsMarked = z.object({ marked: z.number().int() }).strict();

// GET and POST /survey/{baseline,endline}.
const answers = z.record(z.number().int());
export const surveyResponse = z
  .object({
    state: z.enum(["blocked", "open", "submitted"]),
    /** Why it cannot be filled in now. */
    reason: z.enum(["not_enrolled", "not_yet_available", "closed", "consent_needed"]).nullable(),
    consent: z.enum(["none", "received", "verified", "rejected"]).nullable(),
    requires: z.enum(["received", "verified"]).nullable(),
    opensAt: iso.nullable(),
    closesAt: iso.nullable(),
    answers,
    submittedAt: iso.nullable(),
    /** The approved questionnaire (@gml/shared/mel/questionnaire-content), only while the website shows it: open or submitted. */
    instrument: z.record(z.unknown()).nullable(),
  })
  .strict();
export type SurveyResponse = z.infer<typeof surveyResponse>;
export const surveyRequest = z.object({ action: z.enum(["save", "submit"]), answers: z.record(z.unknown()) }).strict();
export const surveySaved = z.object({ answered: z.number().int().nullable() }).strict();

// GET and POST /consent.
export const consentResponse = z
  .object({
    state: z.enum(["none", "received", "verified", "rejected"]),
    reviewNote: z.string().nullable(),
    /** False: no open ASCEND enrolment, she cannot submit. */
    enrolled: z.boolean(),
    signedOn: day,
    /** The approved form and the website's words around it, only when the website shows the form. */
    form: z.object({ content: z.record(z.unknown()), chrome: z.record(z.unknown()), prefill: words }).strict().nullable(),
  })
  .strict();
export type ConsentResponse = z.infer<typeof consentResponse>;
/** consentId null: something in the form is missing or wrong, and `errors` says where. */
export const consentSent = z.object({ consentId: uuid.nullable(), errors: words }).strict();
export type ConsentSent = z.infer<typeof consentSent>;

// GET /reviews, GET /reviews/{id}, POST /reviews/{id}/decision: attempts at programme tasks.
export const reviewsResponse = z.object({ items: z.array(z.object({ id: uuid, title: z.string(), who: z.string().nullable(), sentBy: z.string().nullable(), submittedAt: iso }).strict()) }).strict();
export type ReviewsResponse = z.infer<typeof reviewsResponse>;
const decision = z.enum(["approved", "changes_requested", "rejected"]);
export const reviewResponse = z
  .object({
    id: uuid,
    status: z.string(),
    /** Her own work: somebody else decides it. */
    own: z.boolean(),
    decisions: z.array(decision),
    note: z.string().nullable(),
    comment: z.string().nullable(),
    submittedAt: iso,
    attempt: z
      .object({
        title: z.string(),
        instructions: z.string().nullable(),
        who: z.string().nullable(),
        number: z.number().int(),
        status: z.string(),
        body: z.string().nullable(),
        linkUrl: z.string().nullable(),
        /** Her consent no longer stands: nothing of her answers is shown. */
        withheld: z.boolean(),
        /** The questions of the version she answered (a workbook attempt). */
        version: z.object({ reviewed, title: text }).passthrough().nullable(),
        answers: z.record(z.union([z.string(), z.array(z.string())])).nullable(),
        /** Opened through GET documents/{id}. */
        files: z.array(z.object({ id: uuid, name: z.string().nullable(), type: z.string().nullable() }).strict()),
        earlier: z.array(z.object({ number: z.number().int(), status: z.string(), feedback: z.string().nullable() }).strict()),
      })
      .strict(),
  })
  .strict();
export type ReviewResponse = z.infer<typeof reviewResponse>;
export const decisionRequest = z.object({ decision, comment: z.string().max(10_000).nullable() }).strict();
export const decisionResponse = z.object({ decision }).strict();

// GET /progress?cohort={id}: administrators. Counts only, no person.
const fraction = z.object({ n: z.number().int(), of: z.number().int() }).strict();
const figures = z
  .object({ assigned: z.number().int(), states: z.record(z.number().int()), availableNow: z.number().int(), submitted: fraction, approved: fraction, completed: fraction, overdue: fraction })
  .strict();
export const progressResponse = z
  .object({
    cohorts: z.array(z.object({ id: uuid, label: z.string() }).strict()),
    cohortId: uuid.nullable(),
    enrolments: z.number().int(),
    people: z.number().int(),
    withdrawn: z.number().int(),
    completedEnrolments: z.number().int(),
    total: figures,
    modules: z.array(z.object({ code: z.string(), title: text, of: z.number().int(), completed: z.number().int() }).strict()),
    activities: z.array(z.object({ id: uuid, code: z.string(), title: text, reviewed, figures }).strict()),
    /** Of the chosen cohort, over those not withdrawn (cohortProgress). */
    sessions: z.object({ held: z.number().int(), attended: z.number().int(), possible: z.number().int() }).strict().nullable(),
  })
  .strict();
export type ProgressResponse = z.infer<typeof progressResponse>;
