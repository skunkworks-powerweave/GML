// The four answers, for the form (lib/uat/feedback.ts reads the file system and stays on the server).
export const FEEDBACK_KINDS_UI = ["works", "confusing", "broken", "idea"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS_UI)[number];
