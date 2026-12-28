// UAT feedback: one JSON line per report, in a folder outside the repository.
// Off unless UAT_FEEDBACK_DIR is set, so a production deployment has none of
// this; no table, so no migration.

import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { FEEDBACK_KINDS_UI } from "@/components/tour/kinds";

export const FEEDBACK_KINDS = FEEDBACK_KINDS_UI;

export type FeedbackRecord = {
  at: string;
  version: string;
  account: string;
  role: string;
  screen: string;
  testId: string;
  kind: (typeof FEEDBACK_KINDS)[number];
  comment: string;
  device: string;
};

const dir = () => process.env.UAT_FEEDBACK_DIR?.trim() || null;
export const feedbackOn = () => dir() !== null;

export async function saveFeedback(f: Omit<FeedbackRecord, "at" | "version">): Promise<void> {
  const d = dir();
  if (!d) throw new Error("feedback is off");
  await mkdir(d, { recursive: true });
  const row: FeedbackRecord = { at: new Date().toISOString(), version: process.env.UAT_APP_VERSION ?? "", ...f };
  await appendFile(join(d, "feedback.jsonl"), `${JSON.stringify(row)}\n`, "utf8");
}

export async function readFeedback(): Promise<FeedbackRecord[]> {
  const d = dir();
  if (!d) return [];
  const text = await readFile(join(d, "feedback.jsonl"), "utf8").catch(() => "");
  return text.split("\n").filter(Boolean).map((l) => JSON.parse(l) as FeedbackRecord);
}
