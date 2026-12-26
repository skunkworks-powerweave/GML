// /programmes/review -- a trainer's cohorts: each person and task, one word
// (cycle 1). Only a live reviewing role with a named cohort reaches it
// (lib/workbook/review.ts); anybody else gets "not found". Names only: no
// phone, e-mail or username. Never whether a draft or a note exists.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { contentText, TAP } from "@/components/workbook/content";
import { getSessionOrRedirect } from "@/lib/guards";
import { progressCounts, progressFilter } from "@/lib/workbook/metrics";
import { cohortProgress, reviewingCohorts, type ReviewWord } from "@/lib/workbook/review";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workbookAdmin"))("review.metaList") };
}

/** Something was sent, ticked or seen on paper and nobody has looked at it yet. */
const waits = (policy: string, word: ReviewWord) => word === "submitted" || word === "paper" || (word === "done" && policy === "confirm");

export default async function ReviewListPage({ searchParams }: { searchParams: Promise<{ cohort?: string | string[]; task?: string | string[]; new?: string | string[] }> }) {
  const session = await getSessionOrRedirect("/programmes/review");
  const sp = await searchParams;
  const userId = session!.user.id;
  const cohorts = await reviewingCohorts(db as never, userId);
  const wanted = typeof sp.cohort === "string" ? sp.cohort : cohorts[0]?.id;
  const progress = wanted ? await cohortProgress(db as never, userId, wanted) : null;
  if (!progress) notFound();

  // Done of assigned, from the one function that the administrators' page and file use.
  const numbers = await progressCounts(db as never, progressFilter({ cohort: wanted }).filter);
  const done = new Map(numbers.people.map((x) => [x.enrolmentId, x.figures]));
  const t = await getTranslations("workbookAdmin.review");
  const locale = await getLocale();
  const task = progress.tasks.find((k) => k.activityId === sp.task)?.activityId;
  const fresh = sp.new === "1";
  const people = progress.people.flatMap((p) => {
    const tasks = progress.tasks.filter((k) => (!task || k.activityId === task) && (!fresh || waits(k.policy, p.words[k.activityId]!)));
    return tasks.length ? [{ ...p, tasks }] : [];
  });
  const cell = { textAlign: "left", padding: "4px 8px 4px 0", borderTop: "1px solid var(--line)", overflowWrap: "anywhere" } as const;

  return (
    <div>
      <div className="page-header">
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("title")}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("intro")}</p>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 14, maxWidth: 760 }}>
        {cohorts.length > 1 ? (
          <nav aria-label={t("cohorts")} style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
            {cohorts.map((c) => (
              <Link key={c.id} href={`/programmes/review?cohort=${c.id}`} aria-current={c.id === wanted ? "page" : undefined} style={{ ...TAP, fontWeight: c.id === wanted ? 700 : 400 }}>
                {c.label}
              </Link>
            ))}
          </nav>
        ) : (
          <p style={{ margin: 0, fontWeight: 600 }}>{progress.cohort.label}</p>
        )}
        {/* The switch of /programmes/cohort-workbook, which is otherwise not found. */}
        {process.env.WORKBOOK_TRAINER_ACCESS === "on" ? (
          <Link href="/programmes/cohort-workbook" className="btn" style={{ minHeight: 44, justifySelf: "start" }} data-read-tasks>
            {t("readTasks")}
          </Link>
        ) : null}
        <form method="get" data-tour="review-filters" style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "end" }}>
          <input type="hidden" name="cohort" value={wanted} />
          <label style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 4, fontSize: 13, flex: "1 1 220px", minWidth: 0 }}>
            {t("task")}
            <select name="task" defaultValue={task ?? ""} style={{ minHeight: 44, maxWidth: "100%" }}>
              <option value="">{t("allTasks")}</option>
              {progress.tasks.map((k) => (
                <option key={k.activityId} value={k.activityId}>{contentText(locale, k.reviewed).plain(k.title)}</option>
              ))}
            </select>
          </label>
          <label style={{ ...TAP, gap: 8, fontSize: 13 }}>
            <input type="checkbox" name="new" value="1" defaultChecked={fresh} style={{ width: 24, height: 24 }} />
            {t("fresh")}
          </label>
          <button type="submit" className="btn" style={{ minHeight: 44 }}>{t("show")}</button>
        </form>
        {progress.tasks.length === 0 ? <p>{t("noTasks")}</p> : people.length === 0 ? <p>{t("nothing")}</p> : null}
        {people.map((p) => (
          <section key={p.enrolmentId} className="card" data-tour="review-person" style={{ padding: "12px 14px" }}>
            <h2 style={{ margin: "0 0 6px", fontSize: 15, overflowWrap: "anywhere" }}>{p.name}</h2>
            {done.has(p.enrolmentId) ? (
              <p data-done style={{ margin: "0 0 6px", fontSize: 13 }}>
                {t("doneOf", { done: done.get(p.enrolmentId)!.doneDigital + done.get(p.enrolmentId)!.donePaper, assigned: done.get(p.enrolmentId)!.assigned })}
              </p>
            ) : null}
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr>
                  <th scope="col" style={{ ...cell, borderTop: "none" }}>{t("task")}</th>
                  <th scope="col" style={{ ...cell, borderTop: "none" }}>{t("state")}</th>
                </tr>
              </thead>
              <tbody>
                {p.tasks.map((k) => {
                  const word = p.words[k.activityId]!;
                  const title = contentText(locale, k.reviewed).say(k.title);
                  return (
                    <tr key={k.activityId}>
                      <td style={cell}>
                        {word === "notSubmitted" || word === "exempt" ? title : <Link href={`/programmes/review/${p.enrolmentId}/${k.activityId}`} style={TAP}>{title}</Link>}
                      </td>
                      {/* Never narrower than its longest word. */}
                      <td style={{ ...cell, overflowWrap: "break-word" }}>{t(`word.${word}`)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </div>
  );
}
