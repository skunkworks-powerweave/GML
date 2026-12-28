// Where an inbox item goes when it is opened.
//
// Shared by /inbox, which links every item through
// /api/notifications/<id>/open, and by that route, which marks the item read
// and redirects here. Opening an item used to leave it unread, and an item
// with no entity was a plain block that could be neither opened nor marked.

/** Entity type -> the page for that entity (the id is appended). */
const ENTITY_HREF: Record<string, (id: string) => string> = {
  cycle: (id) => `/observation/${id}`,
  observation_cycle: (id) => `/observation/${id}`,
  video: (id) => `/videos/${id}`,
  video_submission: (id) => `/videos/${id}`,
  meeting: (id) => `/mentorship/${id}`,
  mentor_pairing: (id) => `/mentorship/${id}`,
  pairing: (id) => `/mentorship/${id}`,
  quiz: (id) => `/quizzes/${id}`,
  // Teaching records (lib/approvals): the approver opens the request, the
  // teacher her own record.
  session: (id) => `/teaching/sessions/${id}`,
  approval: (id) => `/approvals/${id}`,
  lesson_plan: (id) => `/teaching/plans/${id}`,
  assessment: (id) => `/teaching/marks/${id}`,
  teach_back: (id) => `/videos/${id}`,
  observation_signoff: (id) => `/observation/${id}`,
  // An ASCEND assignment attempt (lib/approvals): the decision goes to the participant, whose attempt it is.
  assignment_submission: (id) => `/programmes/assignments/${id}`,
  // A change to her ASCEND workbook: the list says which activity and when it opens.
  workbook_release: () => "/programmes/learn",
  // A review of her work: /api/notifications/<id>/open looks up the task; this is where it goes when there is none.
  workbook_review: () => "/programmes/learn",
  // The worker's reminders (apps/worker/src/reminders.ts).
  workbook_open: () => "/programmes/learn",
  workbook_due: () => "/programmes/learn",
  rtt_session: () => "/programmes",
};

export function hrefForEntity(entityType: string | null, entityId: string | null): string | null {
  if (!entityType || !entityId) return null;
  const fn = ENTITY_HREF[entityType];
  // entity_id is free text; it becomes one path segment and nothing more.
  return fn ? fn(encodeURIComponent(entityId)) : null;
}

/** The route every inbox item links through. */
export function openHref(notificationId: string): string {
  return `/api/notifications/${encodeURIComponent(notificationId)}/open`;
}
