// The one workbook card of Home and /programmes (spec 174; plan D3): the next activity, its due date and
// Continue. Nothing for a login without a workbook, and nothing rather than a broken page when it cannot be read.

import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { contentText } from "@/components/workbook/content";
import { activityLine } from "@/components/workbook/ModuleSection";
import { INTL_LOCALE, normalizeLocale } from "@/i18n/config";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { activityHref, enrolmentStatuses, isOpenStatus } from "@/lib/workbook/access";
import { workbookHome } from "@/lib/workbook/state";

async function mine(userId: string) {
  const statuses = await enrolmentStatuses(db, userId);
  if (!statuses.some((s) => isOpenStatus(s) || s === "completed")) return null;
  const { enrolments } = await workbookHome(db, userId);
  const current = enrolments.filter((e) => e.current);
  const enrolment = current.find((e) => e.next) ?? current[0];
  // Nothing released: said only while she is still on a course.
  return enrolment || statuses.some(isOpenStatus) ? { enrolment } : null;
}

export async function WorkbookCard({ userId }: { userId: string }) {
  const found = await mine(userId).catch(() => null);
  if (!found) return null;
  const e = found.enrolment;
  const t = await getTranslations("programmes");
  const tw = await getTranslations("workbook");
  const locale = normalizeLocale(await getLocale());
  const day = (iso: string) => new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(INTL_LOCALE[locale], { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE });
  const unit = e?.modules.find((m) => m.activities.some((a) => a.activityId === e.next));
  const next = unit?.activities.find((a) => a.activityId === e!.next);
  const finished = e?.modules.every((m) => m.activities.every((a) => a.done || a.state === "exempt" || a.state === "closed"));

  return (
    <section className="card" data-workbook-card aria-labelledby="workbook-card" style={{ padding: 14, display: "grid", gap: 8 }}>
      <h2 id="workbook-card" className="label" style={{ margin: 0 }}>
        {tw("home.title")}
      </h2>
      {next ? (
        <>
          <div style={{ fontSize: 12, color: "var(--ink-3)" }}>{activityLine(tw, { module: unit!.code, code: next.code, sessionPhase: next.sessionPhase, minutes: next.minutes })}</div>
          <div style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{contentText(locale, next.reviewed).say(next.title)}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, fontSize: 12, color: "var(--ink-3)" }}>
            <span>{tw(next.required ? "activity.required" : "activity.optional")}</span>
            {next.dueOn ? <span>{tw("activity.due", { date: day(next.dueOn) })}</span> : null}
          </div>
          <Link href={activityHref(unit!.code, next.code, e!.enrolmentId)} className="btn btn-primary" style={{ minHeight: 44, justifySelf: "start" }}>
            {t("workbookCard.continue")}
          </Link>
        </>
      ) : (
        <>
          <p style={{ margin: 0, fontSize: 13 }}>{t(!e ? "workbookCard.empty" : finished ? "workbookCard.done" : "workbookCard.waiting")}</p>
          <Link href="/programmes/learn" className="btn" style={{ minHeight: 44, justifySelf: "start" }}>
            {t("workbookCard.open")}
          </Link>
        </>
      )}
    </section>
  );
}
