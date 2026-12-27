// /admin/programmes/workbook/progress -- the numbers per person, cohort, module and in total, where each person
// stands in each activity, counted as plan E7 defines (lib/workbook/metrics.ts, which the CSV export uses too), with
// exemptions beside the named list, work confirmed as seen on paper (?person=), and what people said about themselves
// for one whole cohort. Programme admins and super admins only. Filters are a plain GET form.

import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { contentText, TAP } from "@/components/workbook/content";
import { SubmitButton } from "@/components/SubmitButton";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusChip } from "@/components/ui/StatusChip";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireRole } from "@/lib/guards";
import { placeOptions } from "@/lib/rtt/scope";
import { ascendCohorts, ascendModules, cohortAnswerActivities } from "@/lib/workbook/admin-view";
import { COUNTS, REPORT_STATES, enrolmentCounts, filterQuery, progressCounts, progressFilter, progressRows, styleSummary, summarise, type Counted, type Figures, type Fraction } from "@/lib/workbook/metrics";
import { confirmPaperAction, exemptAction, removeExemptionAction, removePaperAction } from "../actions";
import { CARD, CONTROL, FIELD, H2, NOTE, one, Result, ROW, type SearchParams } from "../ui";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workbookAdmin"))("meta.progress") };
}

const BASE = "/admin/programmes/workbook";
/** Rows of the named list on the page. The export has all of them. */
const LIST_LIMIT = 200;
const FRACTIONS = ["submitted", "approved", "completed", "overdue"] as const;
const COLUMNS = ["person", "cohort", "place", "status", "activity", "stateColumn", "work", "actions"] as const;

export default async function WorkbookProgressPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireRole(["programme_admin", "super_admin"]);
  const sp = await searchParams;
  const { filter } = progressFilter({ cohort: sp.cohort, module: sp.module, district: sp.district, zone: sp.zone });
  const t = await getTranslations("workbookAdmin");
  const tp = await getTranslations("programmes");
  const locale = (await getLocale()) as Locale;
  const day = (iso: string) => new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(INTL_LOCALE[locale], { dateStyle: "medium", timeZone: "Asia/Kolkata" });
  const [cohorts, modules, places, rows, beside] = await Promise.all([
    ascendCohorts(db),
    ascendModules(db),
    placeOptions(db),
    progressRows(db, filter),
    enrolmentCounts(db, filter),
  ]);
  const summary = summarise(rows);
  const numbers = await progressCounts(db, filter, rows);
  // Whose paper work is open: only somebody the filters list.
  const chosen = numbers.people.find((x) => x.enrolmentId === one(sp, "person"));
  const theirs = chosen ? await progressRows(db, filter, new Date(), { enrolmentId: chosen.enrolmentId, keepStopped: true }) : [];
  const offered = theirs.filter((r) => r.required && r.opened && r.state !== "completed" && r.state !== "exempt");
  const onPaper = theirs.filter((r) => r.paperOn);
  const counts = [
    ["enrolments", summary.enrolments],
    ["people", summary.people],
    ["withdrawn", beside.withdrawn],
    ["completedEnrolments", beside.completed],
  ] as const;
  const query = filterQuery(filter).toString();
  const submit = { minHeight: 44 } as const;
  // The answer to a posted form, beside that form: the redirect jumps to its card, far below the top of the page.
  const said = <Result params={sp} />;
  const saidAt = chosen ? "paper" : one(sp, "person") ? "top" : "people";
  const styleActivities = filter.cohortId ? await cohortAnswerActivities(db, filter.cohortId) : [];
  const styleActivity = styleActivities.find((a) => a.activityId === one(sp, "styles"));
  const styles = styleActivity ? await styleSummary(db, { cohortId: filter.cohortId!, activityId: styleActivity.activityId }) : null;

  const select = (name: string, label: string, value: string | null, options: [string, string][]) => (
    <label style={FIELD}>
      {label}
      <select className="text" name={name} defaultValue={value ?? ""} style={CONTROL}>
        <option value="">{t("progress.all")}</option>
        {options.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
  const of = (f: Fraction) => t("progress.of", { n: f.n, of: f.of });
  const cells = (f: Figures) => (
    <>
      <td data-col="assigned">{f.assigned}</td>
      {REPORT_STATES.map((s) => (
        <td key={s} data-col={s}>
          {f.states[s]}
        </td>
      ))}
      <td data-col="availableNow">{f.availableNow}</td>
      {FRACTIONS.map((k) => (
        <td key={k} data-col={`of-${k}`} data-of={`${f[k].n}/${f[k].of}`}>
          {of(f[k])}
        </td>
      ))}
    </>
  );
  const paperHref = (enrolmentId: string) => `${BASE}/progress?${new URLSearchParams([...filterQuery(filter), ["person", enrolmentId]])}#paper`;
  const name = (r: (typeof rows)[number]) => `${r.moduleCode} / ${r.activityCode} ${contentText(locale, r.reviewed).plain(r.title)}`;
  /** One table of the numbers: a line for each person, cohort or module. */
  const countTable = (caption: string, lines: { id: string; label: React.ReactNode; figures: Counted }[]) => (
    <div className="gml-wide" tabIndex={0}>
      <table className="t">
        <caption style={{ textAlign: "left", padding: "6px 0", fontWeight: 600 }}>{caption}</caption>
        <thead>
          <tr>
            <td />
            {COUNTS.map((k) => (
              <th key={k} scope="col">
                {t(`progress.count.${k}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} data-counts={l.id}>
              <th scope="row" style={{ fontWeight: 400, minWidth: 180, overflowWrap: "anywhere" }}>
                {l.label}
              </th>
              {COUNTS.map((k) => (
                <td key={k} data-col={k}>
                  {l.figures[k]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  const totalLine = { id: "total:", label: t("progress.all"), figures: numbers.total };
  /** The filters a posted form returns to. */
  const kept = [...filterQuery(filter)].map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />);

  return (
    <div>
      <PageHeader
        eyebrow={
          <Link href={BASE} style={TAP}>
            {t("progress.back")}
          </Link>
        }
        title={t("progress.title")}
        subtitle={t("progress.intro")}
      />
      <div className="page-body" style={{ display: "grid", gap: 14, minWidth: 0 }}>
        {saidAt === "top" ? said : null}

        <form method="get" action={`${BASE}/progress`} className="card" style={{ ...CARD, ...ROW }} data-tour="workbook-filters">
          {select("cohort", t("progress.cohort"), filter.cohortId, cohorts.map((c) => [c.id, c.label]))}
          {select("module", t("progress.module"), filter.moduleId, modules.map((m) => [m.id, `${m.code} ${contentText(locale).plain(m.title)}`]))}
          {select("district", t("progress.district"), filter.districtId, places.map((d) => [d.districtId, d.districtName]))}
          {select("zone", t("progress.zone"), filter.zoneId, places.flatMap((d) => d.zones.map((z): [string, string] => [z.id, `${z.name}, ${d.districtName}`])))}
          <button type="submit" className="btn btn-primary" style={submit}>
            {t("progress.show")}
          </button>
          <Link href={`${BASE}/progress`} className="btn btn-ghost" style={submit}>
            {t("progress.reset")}
          </Link>
        </form>

        <dl className="card" style={{ ...CARD, ...ROW, margin: 0 }}>
          {counts.map(([key, value]) => (
            <div key={key} style={{ minWidth: 120 }}>
              <dt style={NOTE}>{t(`progress.${key}`)}</dt>
              <dd data-count={key} style={{ margin: 0, fontSize: 20 }}>
                {value}
              </dd>
            </div>
          ))}
        </dl>

        <section className="card" style={CARD} id="numbers">
          <h2 style={H2}>{t("progress.numbers")}</h2>
          <p style={NOTE}>{t("progress.numbersNote")}</p>
          <div>
            <a href={`/api/admin/programmes/workbook/export?${new URLSearchParams([...filterQuery(filter), ["table", "counts"]])}`} className="btn" style={submit}>
              {t("progress.exportNumbers")}
            </a>
          </div>
          {!numbers.people.length ? (
            <EmptyState title={t("progress.empty")} />
          ) : (
            <>
              {countTable(t("progress.byCohort"), [...numbers.cohorts.map((c) => ({ id: `cohort:${c.cohortId}`, label: c.cohort, figures: c.figures })), totalLine])}
              {countTable(t("progress.modules"), numbers.modules.map((m) => ({ id: `module:${m.moduleId}`, label: `${m.code} ${contentText(locale).plain(m.title)}`, figures: m.figures })))}
              {numbers.people.length > LIST_LIMIT ? <p style={NOTE}>{t("progress.showing", { shown: LIST_LIMIT, total: numbers.people.length })}</p> : null}
              {countTable(
                t("progress.list"),
                numbers.people.slice(0, LIST_LIMIT).map((x) => ({
                  id: `person:${x.enrolmentId}`,
                  label: (
                    <>
                      {x.name} <span style={NOTE}>{x.cohort}</span>{" "}
                      <Link href={paperHref(x.enrolmentId)} style={TAP}>
                        {t("progress.paper")}
                      </Link>
                    </>
                  ),
                  figures: x.figures,
                })),
              )}
            </>
          )}
        </section>

        {chosen ? (
          <section className="card" style={CARD} id="paper">
            <h2 style={H2}>
              {t("progress.paper")}: {chosen.name}
            </h2>
            {said}
            <p style={NOTE}>{t("progress.paperNote")}</p>
            {offered.length ? (
              <form action={confirmPaperAction} style={{ display: "grid", gap: 8, justifyItems: "start" }}>
                {kept}
                <input type="hidden" name="enrolmentId" value={chosen.enrolmentId} />
                <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 4, minWidth: 0 }}>
                  <legend style={{ fontWeight: 600, fontSize: 13 }}>{t("progress.paperPick")}</legend>
                  {offered.map((r) => (
                    <label key={r.activityId} style={{ ...TAP, gap: 8, overflowWrap: "anywhere" }}>
                      <input type="checkbox" name="activityId" value={r.activityId} style={{ width: 20, height: 20, flex: "none" }} />
                      {name(r)}
                    </label>
                  ))}
                </fieldset>
                <label style={{ ...TAP, gap: 8, fontWeight: 600 }}>
                  <input type="checkbox" name="seen" value="on" required style={{ width: 20, height: 20, flex: "none" }} />
                  {t("progress.seen")}
                </label>
                <SubmitButton className="btn btn-primary" style={submit}>
                  {t("progress.confirmPaper")}
                </SubmitButton>
              </form>
            ) : (
              <p style={{ margin: 0 }}>{t("progress.nothingToConfirm")}</p>
            )}
            {onPaper.length ? (
              <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 10 }}>
                {onPaper.map((r) => (
                  <li key={r.activityId} style={{ display: "grid", gap: 4 }}>
                    <span style={{ overflowWrap: "anywhere" }}>
                      {name(r)}. {t("progress.onPaper", { date: day(r.paperOn!) })}
                    </span>
                    <form action={removePaperAction} style={ROW}>
                      {kept}
                      <input type="hidden" name="enrolmentId" value={chosen.enrolmentId} />
                      <input type="hidden" name="activityId" value={r.activityId} />
                      <label style={FIELD}>
                        {t("progress.takeBackReason")}
                        <input className="text" name="reason" required maxLength={240} aria-label={`${t("progress.takeBackReason")}: ${r.activityCode}`} style={{ ...CONTROL, width: "100%" }} />
                      </label>
                      <SubmitButton className="btn btn-sm" style={submit}>
                        {t("progress.takeBack")}
                      </SubmitButton>
                    </form>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}

        <section className="card" style={CARD} data-tour="workbook-figures">
          <h2 style={H2}>{t("progress.table")}</h2>
          {!rows.length ? (
            <EmptyState title={t("progress.empty")} />
          ) : (
            <div className="gml-wide" tabIndex={0}>
              <table className="t" data-figures>
                <thead>
                  <tr>
                    <th scope="col">{t("progress.activity")}</th>
                    <th scope="col">{t("progress.assigned")}</th>
                    {REPORT_STATES.map((s) => (
                      <th key={s} scope="col">
                        {t(`state.${s}`)}
                      </th>
                    ))}
                    <th scope="col">{t("progress.availableNow")}</th>
                    {FRACTIONS.map((k) => (
                      <th key={k} scope="col">
                        {t(`progress.${k}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {summary.activities.map((a) => (
                    <tr key={a.activityId} data-activity={a.activityId}>
                      <th scope="row" style={{ fontWeight: 400, minWidth: 180 }}>
                        {a.moduleCode} / {a.activityCode} {contentText(locale, a.reviewed).say(a.title)}
                      </th>
                      {cells(a.figures)}
                    </tr>
                  ))}
                  <tr data-activity="total">
                    <th scope="row">{t("progress.total")}</th>
                    {cells(summary.total)}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
          {summary.modules.length ? (
            <>
              <h3 style={{ margin: 0, fontSize: 14 }}>{t("progress.modules")}</h3>
              <ul style={{ margin: 0, paddingLeft: 18, listStyle: "disc" }}>
                {summary.modules.map((m) => (
                  <li key={m.moduleId}>{t("progress.moduleDone", { code: m.code, title: contentText(locale).plain(m.title), completed: m.completed, of: m.of })}</li>
                ))}
              </ul>
            </>
          ) : null}
        </section>

        <section className="card" style={CARD} id="people">
          <h2 style={H2}>{t("progress.list")}</h2>
          {saidAt === "people" ? said : null}
          {rows.length > LIST_LIMIT ? <p style={NOTE}>{t("progress.showing", { shown: LIST_LIMIT, total: rows.length })}</p> : null}
          <div>
            <a href={`/api/admin/programmes/workbook/export${query ? `?${query}` : ""}`} className="btn" style={submit} data-tour="workbook-export">
              {t("progress.export")}
            </a>
            <p style={NOTE}>{t("progress.exportNote")}</p>
          </div>
          {rows.length ? (
            <div className="gml-wide" tabIndex={0}>
              <table className="t" data-people>
                <thead>
                  <tr>
                    {COLUMNS.map((k) => (
                      <th key={k} scope="col">
                        {t(`progress.${k}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, LIST_LIMIT).map((r) => {
                    const ids = (
                      <>
                        {kept}
                        <input type="hidden" name="enrolmentId" value={r.enrolmentId} />
                        <input type="hidden" name="activityId" value={r.activityId} />
                      </>
                    );
                    return (
                      <tr key={`${r.enrolmentId}:${r.activityId}`}>
                        <th scope="row" style={{ fontWeight: 400, minWidth: 180, overflowWrap: "anywhere" }}>
                          <Link href={`/admin/programmes/participants/${r.participantId}`} style={TAP}>
                            {r.name}
                          </Link>
                        </th>
                        <td>{r.cohort}</td>
                        <td>{[r.district, r.zone].filter(Boolean).join(", ")}</td>
                        <td>{tp(`enrolmentStatus.${r.enrolmentStatus}`)}</td>
                        <td>
                          {r.moduleCode} / {r.activityCode}
                        </td>
                        <td>
                          {t(`state.${r.state}`)} {r.overdue ? <StatusChip tone="amber">{t("progress.overdue")}</StatusChip> : null}
                          {r.paperOn ? <div style={NOTE}>{t("progress.onPaper", { date: day(r.paperOn) })}</div> : null}
                          {r.dueOn ? <div style={NOTE}>{t("release.dueOn", { date: day(r.dueOn) })}</div> : null}
                        </td>
                        <td>
                          {r.submissionId ? (
                            <Link href={`/admin/programmes/submissions/${r.submissionId}`} style={TAP}>
                              {t("progress.view")}
                            </Link>
                          ) : r.noConsent ? (
                            <StatusChip tone="amber">{t("progress.noConsent")}</StatusChip>
                          ) : null}
                        </td>
                        <td>
                          {r.paperOn ? (
                            <Link href={paperHref(r.enrolmentId)} style={TAP}>
                              {t("progress.paper")}
                            </Link>
                          ) : r.state !== "completed" ? (
                            <form action={r.state === "exempt" ? removeExemptionAction : exemptAction} style={ROW}>
                              {ids}
                              {r.state === "exempt" ? (
                                <span style={NOTE}>{r.exemptReason}</span>
                              ) : (
                                <label style={{ ...FIELD, minWidth: 220 }}>
                                  {t("progress.exemptReason")}
                                  <input className="text" name="reason" required maxLength={240} aria-label={`${t("progress.exemptReason")}: ${r.name}, ${r.activityCode}`} style={{ ...CONTROL, width: "100%" }} />
                                </label>
                              )}
                              <SubmitButton className="btn btn-sm" style={submit}>
                                {t(r.state === "exempt" ? "progress.removeExempt" : "progress.exempt")}
                              </SubmitButton>
                            </form>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>

        <section className="card" style={CARD} id="styles" data-tour="workbook-styles">
          <h2 style={H2}>{t("styles.title")}</h2>
          <p style={{ margin: 0 }}>{t("styles.note")}</p>
          <p style={NOTE}>{t("styles.rules")}</p>
          {!filter.cohortId ? (
            <p style={{ margin: 0 }}>{t("styles.pick")}</p>
          ) : !styleActivities.length ? (
            <p style={{ margin: 0 }}>{t("styles.noneToPick")}</p>
          ) : (
            <form method="get" action={`${BASE}/progress#styles`} style={ROW}>
              <input type="hidden" name="cohort" value={filter.cohortId} />
              <label style={FIELD}>
                {t("styles.activity")}
                <select className="text" name="styles" defaultValue={styleActivity?.activityId} style={CONTROL}>
                  {styleActivities.map((a) => (
                    <option key={a.activityId} value={a.activityId}>
                      {a.moduleCode} / {a.code} {contentText(locale, a.reviewed).plain(a.title)}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="btn" style={submit}>
                {t("progress.show")}
              </button>
            </form>
          )}
          {styles ? (
            <div data-styles={styles.status} style={{ display: "grid", gap: 10 }}>
              {styles.status !== "ok" ? (
                <p style={{ margin: 0 }}>{styles.status === "not_yet" ? t("styles.not_yet", { date: day(styles.dueOn!) }) : t(`styles.${styles.status}`)}</p>
              ) : !styles.questions.length ? (
                <p style={{ margin: 0 }}>{t("styles.nothing")}</p>
              ) : (
                styles.questions.map((q) => {
                  const { say } = contentText(locale, q.reviewed);
                  return (
                    <table key={`${q.versionNo}:${q.blockId}`} className="t" data-question={q.blockId}>
                      <caption style={{ textAlign: "left", padding: "6px 0", overflowWrap: "anywhere" }}>
                        {say(q.label)} <span style={NOTE}>{t("styles.version", { n: q.versionNo })}</span>
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">{t("styles.choice")}</th>
                          <th scope="col">{t("styles.people")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {q.options.map((o) => (
                          <tr key={o.id}>
                            <th scope="row" style={{ fontWeight: 400 }}>
                              {say(o.label)}
                            </th>
                            <td data-option={o.id}>{o.count ?? t(q.withheld ? "styles.held" : "styles.few")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  );
                })
              )}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
