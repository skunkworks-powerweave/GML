// What the workbook's administration pages share: the style values, the message after an action, and the gate's
// searchParams helper.

import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { learningMedia } from "@gml/db/schema";
import { inArray } from "drizzle-orm";
import { db } from "@gml/db";
import { isUuid } from "@/lib/ids";
import type { AdminResult } from "@/lib/workbook/curriculum";

export type SearchParams = Record<string, string | string[] | undefined>;
export const one = (sp: SearchParams, k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");

export const CARD = { padding: 14, display: "grid", gap: 10, minWidth: 0 } as const;
export const H2 = { margin: 0, fontWeight: 600, fontSize: 15 } as const;
export const NOTE = { margin: 0, fontSize: 12, color: "var(--ink-3)" } as const;
export const FIELD = { display: "grid", gap: 3, fontSize: 12, color: "var(--ink-2)", minWidth: 0 } as const;
export const CONTROL = { minHeight: 44, maxWidth: "100%" } as const;
export const ROW = { display: "flex", flexWrap: "wrap", gap: 10, alignItems: "end" } as const;
export const WRAP = { overflowX: "auto" } as const;

/** Back to `path`, which may carry its own query, saying what happened. */
export function back(path: string, result: AdminResult<object>, notice: string, hash = ""): never {
  const url = new URL(path, "http://x");
  if (result.ok) url.searchParams.set("notice", "changed" in result && result.changed === false ? "unchanged" : notice);
  else {
    url.searchParams.set("error", result.error);
    if (result.mediaIds?.length) url.searchParams.set("media", result.mediaIds.join(","));
    // Which of several activities was refused.
    if (result.activityId) url.searchParams.set("at", result.activityId);
  }
  redirect(`${url.pathname}${url.search}${hash}`);
}

const NOTICES = ["saved", "unchanged", "published", "released", "updated", "stopped", "reopened", "moved", "exempted", "unexempted", "archived", "restored", "paperConfirmed", "paperRemoved"];
const ERRORS = [
  "forbidden",
  "invalid",
  "not_found",
  "conflict",
  "code_taken",
  "released",
  "archived",
  "too_large",
  "problems",
  "no_draft",
  "reason_required",
  "reason_personal",
  "version_unknown",
  "bad_cohort",
  "already_released",
  "has_questions",
  "no_questions",
  "opened",
  "fixed",
  "due_before_open",
  "in_use",
  "own",
  "already_done",
  "exempted",
  "not_open",
  "not_seen",
  "enrolment_closed",
  "withdrawn",
  "not_approved",
  "media_not_approved",
  "wrong_kind",
  "bad_source",
  "already_recorded",
  "bad_captions",
  "bad_times",
  "html",
  "reviewer_required",
];

/** What the last action said. Only a known code is shown; media are named from their records, never from the address. */
export async function Result({ params }: { params: SearchParams }) {
  const t = await getTranslations("workbookAdmin");
  const notice = NOTICES.find((n) => n === params.notice);
  const error = params.error === undefined ? null : (ERRORS.find((e) => e === params.error) ?? "failed");
  if (error) {
    const wanted = error === "media_not_approved" ? one(params, "media").split(",").filter(isUuid) : [];
    const named = wanted.length ? await db.select({ title: learningMedia.title }).from(learningMedia).where(inArray(learningMedia.id, wanted)) : [];
    return (
      <p role="alert" style={{ margin: 0, color: "var(--rust)" }}>
        {t(`error.${error}`, { names: named.map((m) => m.title).join(", ") })}
      </p>
    );
  }
  return notice ? (
    <p role="status" style={{ margin: 0 }}>
      {t(`done.${notice}`)}
    </p>
  ) : null;
}
