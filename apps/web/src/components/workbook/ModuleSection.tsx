// One module on the workbook home and the module page: the count in words and
// its activities with their state. The next thing to do has the one highlighted
// button. On the module page (`grouped`) they stand under before, in and after
// the session, and those with no place last.

import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { StatusChip, type ChipTone } from "@/components/ui/StatusChip";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { activityHref } from "@/lib/workbook/access";
import type { ActivityStateName, HomeActivity, HomeEnrolment, HomeModule } from "@/lib/workbook/state";
import { contentText, TAP } from "./content";

export const STATE_TONE: Record<ActivityStateName, ChipTone> = {
  not_open: "neutral",
  not_started: "neutral",
  in_progress: "teal",
  ready: "teal",
  submitted: "green",
  waiting: "teal",
  changes_requested: "amber",
  done: "green",
  exempt: "neutral",
  rejected: "red",
  closed: "neutral",
};

/**
 * "Module 1 · Activity 4 · Before the session · About 10 minutes". The numbers are those of the codes; a code with
 * anything after its number (a reflection, a film) names no activity of its own, and its title says what it follows.
 * `t`: the "workbook" words.
 */
export function activityLine(t: (key: string, values?: Record<string, string | number>) => string, a: { module: string; code: string; sessionPhase: string | null; minutes: number | null }): string {
  const number = /(?:^|-)A0*(\d+)$/.exec(a.code)?.[1];
  return [
    t("activity.module", { n: a.module.replace(/^M(?=\d)/, "") }),
    number && t("activity.number", { n: number }),
    a.sessionPhase && t(`module.${a.sessionPhase}`),
    a.minutes && t("activity.minutes", { minutes: a.minutes }),
  ]
    .filter(Boolean)
    .join(" · ");
}

type Props = { module: HomeModule; enrolment: HomeEnrolment; grouped?: boolean; /** Named when she has this module twice. */ cohort?: string };
const PHASES = ["before", "in", "after"] as const;

export async function ModuleSection({ module, enrolment, grouped, cohort }: Props) {
  const t = await getTranslations("workbook");
  const locale = (await getLocale()) as Locale;
  const intl = INTL_LOCALE[locale];
  const day = (iso: string) => new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE });
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });
  const name = contentText(locale, module.reviewed).say(module.title);
  const { counts } = module;
  const count = counts ? t("home.count", { done: counts.done, required: counts.required }) : null;
  const list = (activities: HomeActivity[], Heading: "h3" | "h4") =>
    activities.length ? (
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
        {activities.map((a) => {
          const href = activityHref(module.code, a.code, enrolment.enrolmentId);
          const title = contentText(locale, a.reviewed).say(a.title);
          return (
            <li key={a.activityId} style={{ borderTop: "1px solid var(--line)", paddingTop: 10, display: "grid", gap: 4 }}>
              <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>
                {activityLine(t, { module: module.code, code: a.code, sessionPhase: a.sessionPhase, minutes: a.minutes })}
              </p>
              <Heading style={{ margin: 0, fontSize: 15, overflowWrap: "anywhere" }}>
                <Link href={href} style={TAP}>
                  {title}
                </Link>
              </Heading>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", fontSize: 12, color: "var(--ink-3)" }}>
                <StatusChip tone={STATE_TONE[a.state]}>{t(`state.${a.state}`)}</StatusChip>
                <span>{t(a.required ? "activity.required" : "activity.optional")}</span>
                {a.dueOn ? <span>{t("activity.due", { date: day(a.dueOn) })}</span> : null}
                {a.opensAt ? <span>{t("activity.opens", { date: when(a.opensAt) })}</span> : null}
                {a.progress && !a.done ? <span>{t("activity.parts", a.progress)}</span> : null}
                {a.state === "exempt" && a.exemptReason ? <span>{t("activity.reason", { reason: a.exemptReason })}</span> : null}
                {a.paperOn ? <span>{t("activity.paper", { date: a.paperOn.toLocaleDateString(intl, { dateStyle: "long", timeZone: PROGRAMME_TIME_ZONE }) })}</span> : null}
              </div>
              {enrolment.next === a.activityId ? (
                <Link href={href} className="btn btn-primary" style={{ minHeight: 44, justifySelf: "start" }} data-tour="learn-next">
                  {t("activity.next")}
                </Link>
              ) : null}
            </li>
          );
        })}
      </ul>
    ) : null;
  return (
    <section className="card" data-module={module.code} style={{ padding: 14, display: "grid", gap: 10 }}>
      <h2 style={{ margin: 0, fontSize: 17 }}>
        {grouped ? (
          <>
            {t("module.activities")}
            {cohort ? <span> ({cohort})</span> : null}
          </>
        ) : (
          <Link href={`/programmes/learn/${encodeURIComponent(module.code)}`} style={TAP}>
            {name}
          </Link>
        )}
      </h2>
      {counts && count ? (
        <>
          <ProgressBar done={counts.done} total={counts.required} label={count} text={count} />
          {counts.exempt ? <p style={{ margin: 0, fontSize: 12 }}>{t("home.exemptCount", { count: counts.exempt })}</p> : null}
        </>
      ) : null}
      {enrolment.added.map((a) => (
        <p key={a.date} style={{ margin: 0, fontSize: 13 }}>
          {t("home.added", { count: a.count, date: day(a.date) })}
        </p>
      ))}
      {grouped ? (
        <>
          {PHASES.map((phase) => {
            const inPhase = module.activities.filter((a) => a.sessionPhase === phase);
            return inPhase.length ? (
              <div key={phase} style={{ display: "grid", gap: 8 }}>
                <h3 style={{ margin: 0, fontSize: 14 }}>{t(`module.${phase}`)}</h3>
                {list(inPhase, "h4")}
              </div>
            ) : null;
          })}
          {list(module.activities.filter((a) => !a.sessionPhase), "h3")}
        </>
      ) : (
        list(module.activities, "h3")
      )}
    </section>
  );
}
