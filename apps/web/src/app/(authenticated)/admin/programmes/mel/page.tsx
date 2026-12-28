// /admin/programmes/mel -- ASCEND monitoring and learning (MEL M5): who has
// consented, who has answered the baseline and endline, when each questionnaire
// is open for each cohort, and what the submitted answers say in aggregate.
// The list has one line for each person, with attendance, tasks and quizzes too.
// Programme admins and super admins only (requireRole here; the export route
// checks it again).
//
// Everything is lib/mel/dashboard.ts's, so the page, the CSV and the tests count
// the same way. There is no score, pass mark or ranking: averages are the
// participants' own 1 to 5 answers, shown with how many answered, and "missing"
// is never zero. Averages appear only from MIN_CELL submitted responses, for
// all cohorts or one whole cohort, and never where a subtraction would show a
// group under MIN_CELL.
// Filters and the availability form are plain GET and POST forms: they work
// with no JavaScript on a slow link.

import type { Metadata } from "next";
import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { ASCEND_PROGRAMME_ID, cohorts } from "@gml/db/schema";
import { SECTIONS, SURVEY_KINDS } from "@gml/shared/mel/questionnaire";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireRole } from "@/lib/guards";
import { CONSENT_STATES, LIST_LIMIT, MIN_CELL, SURVEY_STATES, analyse, countRows, filterQuery, melFilter, submittedAnswers, trackingLines, trackingRows, wholeCohorts, type Means, type Withheld } from "@/lib/mel/dashboard";
import { listWindows } from "@/lib/mel/windows";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { placeOptions } from "@/lib/rtt/scope";
import { setWindowAction } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("mel"))("dashboard.title") };
}

const NOTICES = ["opened", "closed", "unchanged", "forbidden", "invalid", "bad_cohort", "dates", "failed"] as const;
/** A date as a datetime-local value in India time, which is how it was typed (windows.ts parseLocalIst). */
const inputValue = (d: Date | null) => (d ? new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16) : "");

export default async function MelDashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireRole(["programme_admin", "super_admin"]);
  const t = await getTranslations("mel");
  const ta = await getTranslations("admin");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const raw = await searchParams;
  const filter = melFilter(raw);
  const noticeRaw = Array.isArray(raw.notice) ? raw.notice[0] : raw.notice;
  const notice = NOTICES.find((n) => n === noticeRaw);

  const [cohortList, places, rows, answers, windows] = await Promise.all([
    db.select({ id: cohorts.id, label: cohorts.label }).from(cohorts).where(eq(cohorts.programmeId, ASCEND_PROGRAMME_ID)).orderBy(asc(cohorts.label)),
    placeOptions(db),
    trackingRows(db, filter),
    submittedAnswers(db, filter),
    listWindows(db),
  ]);
  const lines = await trackingLines(db, filter, rows.slice(0, LIST_LIMIT));
  const counts = countRows(rows);
  const result = analyse(answers, filter);
  const query = filterQuery(filter).toString();
  const exportHref = (set: "responses" | "tracking") => `/api/admin/programmes/mel/export?set=${set}${query ? `&${query}` : ""}`;
  const when = (d: Date | null) => (d ? d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE }) : "—");
  const num = (v: number | null) => (v === null ? "—" : v.toLocaleString(intl, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const signed = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${num(v)}`);
  const field = { display: "grid", gap: 3, fontSize: 11, color: "var(--ink-2)", minWidth: 0 } as const;
  const select = { maxWidth: "100%" } as const;
  const card = { padding: 14, display: "grid", gap: 10 } as const;
  const h2 = { fontWeight: 600, fontSize: 15 } as const;
  const note = { margin: 0, fontSize: 12, color: "var(--ink-3)" } as const;
  // The filter's own reason is said once, above the results.
  const hidden = (why: Withheld | null) =>
    why === "few" || why === "part" ? <p style={{ margin: 0, fontSize: 13 }}>{t(why === "few" ? "dashboard.results.notShown" : "dashboard.results.smallPart", { min: MIN_CELL })}</p> : null;

  const sectionRows = (m: Means) => SECTIONS.map((s) => ({ id: s.id, title: s.title, mean: m.sections[s.id] ?? null }));

  return (
    <div>
      <div className="page-header">
        <Link href="/admin/programmes" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>
          {t("dashboard.back")}
        </Link>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("dashboard.title")}</h1>
        <p style={{ ...note, marginTop: 4 }}>{t("dashboard.note")}</p>
        <Link href="/admin/programmes/mel/quizzes" className="btn btn-sm" style={{ marginTop: 6, minHeight: 44 }}>
          {t("dashboard.quizLink")}
        </Link>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        {notice ? (
          <p role="status" data-notice={notice} className="card" style={{ margin: 0, padding: "10px 14px", fontSize: 13 }}>
            {t(`dashboard.notice.${notice}`)}
          </p>
        ) : null}

        <form data-tour="mel-filters" method="get" data-filters style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap" }}>
          <label style={field}>
            {t("dashboard.filters.cohort")}
            <select name="cohort" defaultValue={filter.cohortId ?? ""} style={select}>
              <option value="">{t("dashboard.filters.all")}</option>
              {cohortList.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label style={field}>
            {t("dashboard.filters.district")}
            <select name="district" defaultValue={filter.districtId ?? ""} style={select}>
              <option value="">{t("dashboard.filters.all")}</option>
              {places.map((d) => (
                <option key={d.districtId} value={d.districtId}>
                  {d.districtName}
                </option>
              ))}
            </select>
          </label>
          <label style={field}>
            {t("dashboard.filters.zone")}
            <select name="zone" defaultValue={filter.zoneId ?? ""} style={select}>
              <option value="">{t("dashboard.filters.all")}</option>
              {places.map((d) => (
                <optgroup key={d.districtId} label={d.districtName}>
                  {d.zones.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label style={field}>
            {t("dashboard.filters.consent")}
            <select name="consent" defaultValue={filter.consent ?? ""} style={select}>
              <option value="">{t("dashboard.filters.all")}</option>
              {CONSENT_STATES.map((s) => (
                <option key={s} value={s}>
                  {t(`dashboard.consent.${s}`)}
                </option>
              ))}
            </select>
          </label>
          {SURVEY_KINDS.map((kind) => (
            <label key={kind} style={field}>
              {t(`dashboard.filters.${kind}`)}
              <select name={kind} defaultValue={filter[kind] ?? ""} style={select}>
                <option value="">{t("dashboard.filters.all")}</option>
                {SURVEY_STATES.map((s) => (
                  <option key={s} value={s}>
                    {t(`dashboard.survey.${s}`)}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <button type="submit" className="btn btn-sm">
            {t("dashboard.filters.show")}
          </button>
          {query ? (
            <a href="/admin/programmes/mel" className="btn btn-sm btn-ghost">
              {t("dashboard.filters.reset")}
            </a>
          ) : null}
        </form>

        <section data-tour="mel-counts" className="card" data-counts style={card}>
          <h2 style={h2}>{t("dashboard.counts.heading")}</h2>
          <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12, fontSize: 13 }}>
            <div data-count="enrolments">
              <dt style={note}>{t("dashboard.counts.enrolments")}</dt>
              <dd style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>{counts.enrolments}</dd>
            </div>
            <div data-count="expected">
              <dt style={note}>{t("dashboard.counts.expected")}</dt>
              <dd style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>{counts.expected}</dd>
            </div>
            {SURVEY_KINDS.map((kind) => (
              <div key={kind} data-count={kind}>
                <dt style={note}>{t(`dashboard.kind.${kind}`)}</dt>
                <dd style={{ margin: 0 }}>
                  <span style={{ fontSize: 20, fontWeight: 600 }}>{t("dashboard.counts.ofExpected", { count: counts[kind].submitted, total: counts.expected })}</span>
                  <br />
                  <span style={note}>{counts.expected ? t("dashboard.counts.percent", { percent: Math.round((counts[kind].submitted * 100) / counts.expected) }) : "—"}</span>
                  <ul style={{ listStyle: "none", margin: "4px 0 0", padding: 0, fontSize: 12 }}>
                    {SURVEY_STATES.map((s) => (
                      <li key={s} data-state={s}>
                        {t(`dashboard.survey.${s}`)}: {counts[kind][s]}
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            ))}
            <div data-count="consent">
              <dt style={note}>{t("dashboard.counts.consent")}</dt>
              <dd style={{ margin: 0 }}>
                <ul style={{ listStyle: "none", margin: 0, padding: 0, fontSize: 12 }}>
                  {CONSENT_STATES.map((s) => (
                    <li key={s} data-state={s}>
                      {t(`dashboard.consent.${s}`)}: {counts.consent[s]}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          </dl>
        </section>

        <section className="card" id="availability" data-availability style={card}>
          <h2 style={h2}>{t("dashboard.availability.heading")}</h2>
          <p style={note}>{t("dashboard.availability.note")}</p>
          {windows.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13 }}>
              {t("dashboard.availability.empty")} <Link href="/admin/data/cohorts">{ta("cohort.makeLink")}</Link>
            </p>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {windows.map((w) => (
                <form key={`${w.cohortId}:${w.kind}`} action={setWindowAction} data-window={`${w.cohortId}:${w.kind}`} data-state={w.state} style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap", borderTop: "1px solid var(--line)", paddingTop: 10 }}>
                  <input type="hidden" name="cohortId" value={w.cohortId} />
                  <input type="hidden" name="kind" value={w.kind} />
                  <div style={{ display: "grid", gap: 2, minWidth: 150, fontSize: 13 }}>
                    <strong>{w.cohortLabel}</strong>
                    <span>
                      {t(`dashboard.kind.${w.kind}`)} · <span className="chip">{t(`dashboard.window.${w.state}`)}</span>
                    </span>
                  </div>
                  <label style={field}>
                    {t("dashboard.availability.opens")}
                    <input type="datetime-local" name="opensAt" defaultValue={inputValue(w.opensAt)} />
                  </label>
                  <label style={field}>
                    {t("dashboard.availability.closes")}
                    <input type="datetime-local" name="closesAt" defaultValue={inputValue(w.closesAt)} />
                  </label>
                  <label style={field}>
                    {t("dashboard.availability.requires")}
                    <select name="requiresConsent" defaultValue={w.requiresConsent} style={select}>
                      <option value="received">{t("dashboard.availability.requires_received")}</option>
                      <option value="verified">{t("dashboard.availability.requires_verified")}</option>
                    </select>
                  </label>
                  <button type="submit" name="action" value="open" className="btn btn-sm btn-primary">
                    {t("dashboard.availability.open")}
                  </button>
                  <SubmitButton action="windowClose" name="action" value="close" className="btn btn-sm" disabled={w.state === "not_opened" || w.state === "closed"}>
                    {t("dashboard.availability.close")}
                  </SubmitButton>
                </form>
              ))}
            </div>
          )}
        </section>

        <section data-tour="mel-list" className="card" data-list style={card}>
          <h2 style={h2}>{t("dashboard.list.heading")}</h2>
          <p style={note}>{t("dashboard.list.note")}</p>
          {rows.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13 }}>{t("dashboard.list.empty")}</p>
          ) : (
            <>
              <div style={{ overflowX: "auto" }} tabIndex={0} role="region" aria-label={t("dashboard.list.heading")}>
                <table className="t">
                  <thead>
                    <tr>
                      <th>{t("dashboard.list.participant")}</th>
                      <th>{t("dashboard.list.cohort")}</th>
                      <th>{t("dashboard.list.place")}</th>
                      <th>{t("dashboard.list.enrolment")}</th>
                      <th>{t("dashboard.list.consent")}</th>
                      <th>{t("dashboard.list.baseline")}</th>
                      <th>{t("dashboard.list.endline")}</th>
                      <th>{t("dashboard.list.login")}</th>
                      <th>{t("dashboard.list.attendance")}</th>
                      <th>{t("dashboard.list.tasks")}</th>
                      <th>{t("dashboard.list.reviewed")}</th>
                      <th>{t("dashboard.list.quiz")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, LIST_LIMIT).map((r) => {
                      const { loginUsed, attendance: a, tasks, quiz } = lines.get(r.enrolmentId)!;
                      return (
                      <tr key={r.enrolmentId} data-enrolment-id={r.enrolmentId} data-consent={r.consent} data-baseline={r.baseline} data-endline={r.endline}>
                        <td>
                          <Link href={`/admin/programmes/participants/${r.participantId}`}>{r.name}</Link>
                        </td>
                        <td>{r.cohort}</td>
                        <td>{[r.district, r.zone].filter(Boolean).join(", ") || "—"}</td>
                        <td>{ta(`cohort.status.${r.enrolmentStatus}`)}</td>
                        <td>{t(`dashboard.consent.${r.consent}`)}</td>
                        <td title={when(r.baselineAt)}>{t(`dashboard.survey.${r.baseline}`)}</td>
                        <td title={when(r.endlineAt)}>{t(`dashboard.survey.${r.endline}`)}</td>
                        <td data-login={loginUsed ? "yes" : "no"}>{t(loginUsed ? "dashboard.list.yes" : "dashboard.list.no")}</td>
                        <td data-attendance={[a.present, a.late, a.absent, a.excused, a.cancelled].join(",")}>{t("dashboard.list.attendanceCell", a)}</td>
                        <td data-tasks={tasks ? `${tasks.done}/${tasks.assigned}` : ""}>{tasks ? t("dashboard.list.tasksCell", tasks) : "—"}</td>
                        <td data-reviewed={tasks ? tasks.reviewed : ""}>{tasks ? tasks.reviewed : "—"}</td>
                        <td data-quiz={`${quiz.taken},${quiz.passed}`}>{t("dashboard.list.quizCell", quiz)}</td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {rows.length > LIST_LIMIT ? <p style={note}>{t("dashboard.list.showing", { shown: LIST_LIMIT, total: rows.length })}</p> : null}
            </>
          )}
        </section>

        <section data-tour="mel-results" className="card" data-results style={card}>
          <h2 style={h2}>{t("dashboard.results.heading")}</h2>
          <p style={note}>{t("dashboard.results.note", { min: MIN_CELL })}</p>
          <p style={note}>{t("dashboard.results.population")}</p>
          {wholeCohorts(filter) ? null : <p role="status" style={{ margin: 0, fontSize: 13 }}>{t("dashboard.results.filtered")}</p>}
          {SURVEY_KINDS.every((k) => result.summary[k].respondents === 0 && result.summary[k].otherVersion === 0) ? (
            <p style={{ margin: 0, fontSize: 13 }}>{t("dashboard.results.none")}</p>
          ) : (
            SURVEY_KINDS.map((kind) => {
              const s = result.summary[kind];
              return (
                <div key={kind} data-kind-results={kind} data-shown={s.shown} style={{ display: "grid", gap: 6 }}>
                  <h3 style={{ fontSize: 13, fontWeight: 600 }}>
                    {t(`dashboard.kind.${kind}`)} · {t("dashboard.results.respondents", { count: s.respondents })}
                  </h3>
                  {s.otherVersion > 0 ? <p style={note}>{t("dashboard.results.otherVersion", { count: s.otherVersion })}</p> : null}
                  {s.shown ? (
                    <div style={{ overflowX: "auto" }} tabIndex={0}>
                      <table className="t">
                        <thead>
                          <tr>
                            <th>{t("dashboard.results.section")}</th>
                            <th>{t("dashboard.results.average")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr data-overall>
                            <td>{t("dashboard.results.overall")}</td>
                            <td className="mono">{num(s.means.overall)}</td>
                          </tr>
                          {sectionRows(s.means).map((r) => (
                            <tr key={r.id} data-section={r.id}>
                              <td>
                                {r.id}. {r.title}
                              </td>
                              <td className="mono">{num(r.mean)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    hidden(s.withheld)
                  )}
                </div>
              );
            })
          )}

          <div data-matched data-shown={result.matched.shown} style={{ display: "grid", gap: 6 }}>
            <h3 style={{ fontSize: 13, fontWeight: 600 }}>{t("dashboard.results.matched")}</h3>
            {result.matched.pairs === 0 ? (
              <p style={{ margin: 0, fontSize: 13 }}>{t("dashboard.results.pairsNone")}</p>
            ) : (
              <p style={note}>{t("dashboard.results.pairs", { count: result.matched.pairs })}</p>
            )}
            {result.matched.pairs > 0 ? hidden(result.matched.withheld) : null}
            {result.matched.shown ? (
              <div style={{ overflowX: "auto" }} tabIndex={0}>
                <table className="t">
                  <thead>
                    <tr>
                      <th>{t("dashboard.results.byQuestion")}</th>
                      <th>{t("dashboard.kind.baseline")}</th>
                      <th>{t("dashboard.kind.endline")}</th>
                      <th>{t("dashboard.results.change")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr data-overall>
                      <td>{t("dashboard.results.overall")}</td>
                      <td className="mono">{num(result.matched.baseline.overall)}</td>
                      <td className="mono">{num(result.matched.endline.overall)}</td>
                      <td className="mono">{signed(diff(result.matched.endline.overall, result.matched.baseline.overall))}</td>
                    </tr>
                    {SECTIONS.map((s) => (
                      <tr key={s.id} data-section={s.id}>
                        <td>
                          {s.id}. {s.title}
                        </td>
                        <td className="mono">{num(result.matched.baseline.sections[s.id] ?? null)}</td>
                        <td className="mono">{num(result.matched.endline.sections[s.id] ?? null)}</td>
                        <td className="mono">{signed(diff(result.matched.endline.sections[s.id] ?? null, result.matched.baseline.sections[s.id] ?? null))}</td>
                      </tr>
                    ))}
                    {SECTIONS.flatMap((s) => s.questions).map((q) => (
                      <tr key={q.id} data-question={q.id}>
                        <td>
                          {q.number}. {q.title}
                        </td>
                        <td className="mono">{num(result.matched.baseline.questions[q.id] ?? null)}</td>
                        <td className="mono">{num(result.matched.endline.questions[q.id] ?? null)}</td>
                        <td className="mono">{signed(diff(result.matched.endline.questions[q.id] ?? null, result.matched.baseline.questions[q.id] ?? null))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        </section>

        <section data-tour="mel-export" className="card" data-export style={card}>
          <h2 style={h2}>{t("dashboard.export.heading")}</h2>
          <p style={note}>{t("dashboard.export.note")}</p>
          {/* Plain links: a prefetch would download, and audit, the file. */}
          <p style={{ margin: 0, display: "flex", gap: 8, flexWrap: "wrap" }}>
            <a href={exportHref("responses")} className="btn btn-sm" data-export-link="responses">
              {t("dashboard.export.responses")}
            </a>
            <a href={exportHref("tracking")} className="btn btn-sm" data-export-link="tracking">
              {t("dashboard.export.tracking")}
            </a>
          </p>
        </section>
      </div>
    </div>
  );
}

/** a minus b, or null when either is missing (a missing mean is never zero). */
function diff(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : a - b;
}
