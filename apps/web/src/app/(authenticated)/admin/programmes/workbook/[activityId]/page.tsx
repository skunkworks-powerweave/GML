// /admin/programmes/workbook/[activityId] -- one activity: the editor of its draft with what stops it being published,
// the preview a participant would see, its releases to cohorts and its versions (spec 174; plan E4, D8, WP 4.3).
// Programme admins and super admins only.
//
// A release and "use version n" are two steps: a GET form leads to a screen that says whom it reaches, and only
// its post changes anything. The reason is typed there, so it is never in an address.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { isQuestion, type Text } from "@gml/shared/workbook";
import { toIstDateTime } from "@/admin/dates";
import { contentText, TAP, TYPED } from "@/components/workbook/content";
import { Editor } from "@/components/workbook/editor/Editor";
import { placeInWords, placeOfProblem, previewable, PROBLEMS, releaseProblems, TEMPLATES, type Json } from "@/components/workbook/editor/model";
import { SubmitButton } from "@/components/SubmitButton";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusChip } from "@/components/ui/StatusChip";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireRole } from "@/lib/guards";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { activityView, cohortFactsFor, compareWording, mediaChoices, publishedBlocks } from "@/lib/workbook/admin-view";
import { canEdit, sha256 } from "@/lib/workbook/curriculum";
import { draftProblems } from "@/lib/workbook/publish";
// Not a React hook, whatever its name says.
import { useVersion as giveVersion } from "@/lib/workbook/release";
import { archiveActivityAction, releaseAction, reopenAction, stopAction, updateReleaseAction, useVersionAction } from "../actions";
import { startDraftAction } from "../editor-actions";
import { Preview } from "../Preview";
import { CARD, CONTROL, FIELD, H2, NOTE, one, Result, ROW, type SearchParams } from "../ui";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workbookAdmin"))("meta.activity") };
}

const BASE = "/admin/programmes/workbook";
/** What the screen before a release carries from the form into its post. */
const CARRIED = ["versionId", "cohortId", "required", "donePolicy", "opensAt", "dueOn"] as const;
const POLICY_LABEL = { confirm: "release.finishConfirm", submit: "release.finishSubmit", approve: "release.finishApprove" } as const;

type Props = { params: Promise<{ activityId: string }>; searchParams: Promise<SearchParams> };

export default async function WorkbookActivityAdminPage({ params, searchParams }: Props) {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const actor = { id: session.user.id, role: session.user.role };
  const view = await activityView(db, (await params).activityId);
  if (!view) notFound();
  const sp = await searchParams;

  const t = await getTranslations("workbookAdmin");
  const locale = (await getLocale()) as Locale;
  const intl = INTL_LOCALE[locale];
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });
  const day = (iso: string) => new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE });

  const { activity, newest, published, releases, openCohorts } = view;
  const latest = published[0];
  const archived = Boolean(activity.archivedAt) || view.module.archived;
  // What can be shown of it now: a draft need not be finished.
  const shown = newest ? previewable(newest.definition) : null;
  const heading = newest?.definition as { title?: Text; reviewed?: ("hi" | "bo")[] } | undefined;
  const title = heading?.title?.en?.trim() ? contentText(locale, heading.reviewed).say(heading.title) : activity.code;
  const href = `${BASE}/${activity.id}`;
  const asks = Boolean(latest?.parsed?.parts.some((p) => p.blocks.some(isQuestion)));
  const policies = asks ? (["submit", "approve"] as const) : (["confirm"] as const);
  const hidden = <input type="hidden" name="activityId" value={activity.id} />;
  const submit = { minHeight: 44 } as const;

  const header = (
    <PageHeader
      eyebrow={
        <Link href={BASE} style={TAP}>
          {t("activity.back")}
        </Link>
      }
      title={title}
      subtitle={`${view.module.code} / ${activity.code}`}
      actions={
        <>
          {archived ? <StatusChip>{t("home.archived")}</StatusChip> : null}
          <form action={archiveActivityAction}>
            {hidden}
            <input type="hidden" name="archived" value={activity.archivedAt ? "no" : "yes"} />
            <SubmitButton className="btn btn-sm btn-ghost" style={submit} action={activity.archivedAt ? "workbookRestore" : "workbookArchive"}>
              {t(activity.archivedAt ? "activity.restore" : "activity.archive")}
            </SubmitButton>
          </form>
        </>
      }
    />
  );
  const page = (children: React.ReactNode) => (
    <div>
      {header}
      <div className="page-body" style={{ display: "grid", gap: 14 }}>
        <Result params={sp} />
        {children}
      </div>
    </div>
  );
  const cancel = (
    <Link href={`${href}#releases`} className="btn" style={submit}>
      {t("release.cancel")}
    </Link>
  );

  // ── the screen before a release ───────────────────────────────────────────
  if (one(sp, "step") === "release" && !archived) {
    const version = published.find((v) => v.id === one(sp, "versionId"));
    const facts = openCohorts.some((c) => c.id === one(sp, "cohortId")) ? await cohortFactsFor(db, one(sp, "cohortId")) : null;
    if (version && facts) {
      const required = one(sp, "required") !== "no";
      const policy = one(sp, "donePolicy");
      const opensAt = one(sp, "opensAt");
      const dueOn = one(sp, "dueOn");
      return page(
        <section className="card card-hi" style={CARD}>
          <h2 style={H2}>{t("release.confirmTitle")}</h2>
          <ul style={{ margin: 0, paddingLeft: 18, listStyle: "disc" }}>
            <li>{facts.label}</li>
            <li>{t("styles.version", { n: version.versionNo })}</li>
            <li>{t(required ? "release.isRequired" : "release.isOptional")}</li>
            {policy in POLICY_LABEL ? <li>{t(POLICY_LABEL[policy as keyof typeof POLICY_LABEL])}</li> : null}
            {opensAt ? <li>{t("release.opensOn", { date: opensAt.replace("T", " ") })}</li> : null}
            {/^\d{4}-\d{2}-\d{2}$/.test(dueOn) ? <li>{t("release.dueOn", { date: day(dueOn) })}</li> : null}
          </ul>
          <p data-people={facts.people} style={{ margin: 0, fontWeight: 600 }}>
            {t("release.people", { count: facts.people })}
          </p>
          <form action={releaseAction} style={{ display: "grid", gap: 10 }}>
            {hidden}
            {CARRIED.map((k) => (
              <input key={k} type="hidden" name={k} value={one(sp, k)} />
            ))}
            {facts.underWay ? (
              <label style={FIELD}>
                {t("release.reason")}
                <textarea className="text" name="reason" required maxLength={240} rows={2} aria-describedby="release-reason-help" />
                <span id="release-reason-help">
                  {t("release.reasonRunning")} {t("release.reasonHelp")}
                </span>
              </label>
            ) : null}
            <div style={ROW}>
              <SubmitButton className="btn btn-primary" style={submit}>
                {t("release.send")}
              </SubmitButton>
              {cancel}
            </div>
          </form>
        </section>,
      );
    }
  }

  // ── the screen before "use version n" ─────────────────────────────────────
  if (one(sp, "step") === "use" && latest) {
    const release = releases.find((r) => r.id === one(sp, "release"));
    const counts = release ? await giveVersion(db, actor, { releaseId: release.id, versionId: latest.id, apply: false }) : null;
    if (release && counts) {
      return page(
        <section className="card card-hi" style={CARD}>
          <h2 style={H2}>
            {t("release.use", { n: latest.versionNo })}: {release.cohort}
          </h2>
          {counts.ok ? (
            <>
              <p style={{ margin: 0 }}>{t("release.useIntro")}</p>
              <ul style={{ margin: 0, paddingLeft: 18, listStyle: "disc" }} data-counts={`${counts.notStarted},${counts.started},${counts.submitted}`}>
                <li>{t("release.useNotStarted", { count: counts.notStarted })}</li>
                <li>{t("release.useStarted", { count: counts.started })}</li>
                <li>{t("release.useSubmitted", { count: counts.submitted })}</li>
              </ul>
              <p style={NOTE}>{t("release.useNote")}</p>
              <form action={useVersionAction} style={ROW}>
                {hidden}
                <input type="hidden" name="releaseId" value={release.id} />
                <input type="hidden" name="versionId" value={latest.id} />
                <SubmitButton className="btn btn-primary" style={submit} action="workbookUse">
                  {t("release.use", { n: latest.versionNo })}
                </SubmitButton>
                {cancel}
              </form>
            </>
          ) : (
            <>
              <Result params={{ error: counts.error, media: counts.mediaIds?.join(",") }} />
              {cancel}
            </>
          )}
        </section>,
      );
    }
  }

  const draft = newest && !newest.publishedAt ? newest : null;
  const found = draft ? await draftProblems(db, actor, { activityId: activity.id }) : null;
  const problems = found?.ok ? found.problems : [];
  const editing = !archived && newest && canEdit(newest.definition);
  const phone = one(sp, "width") === "phone";

  const all = [...(draft ? [draft] : []), ...published];
  const compared = all.find((v) => String(v.versionNo) === one(sp, "compare"));
  const before = compared ? (all.find((v) => String(v.versionNo) === one(sp, "with") && v !== compared) ?? published.find((v) => v.versionNo < compared.versionNo)) : undefined;
  const changes = compared && before ? compareWording(before.definition, compared.definition) : null;
  const tc = (key: string, values?: Record<string, string | number>) => t(`client.${key}`, values);

  const preview = (
    <section className="card" style={CARD} data-tour="workbook-preview">
      <h2 style={H2}>{t("activity.preview")}</h2>
      <p style={NOTE}>{t("activity.previewHelp")}</p>
      {newest && !newest.parsed && shown ? <p style={NOTE}>{t("activity.previewUnfinished")}</p> : null}
      <div style={ROW}>
        <Link href={href} className={`btn btn-sm${phone ? "" : " btn-primary"}`} style={submit} aria-current={phone ? undefined : "true"}>
          {t("activity.desktop")}
        </Link>
        <Link href={`${href}?width=phone`} className={`btn btn-sm${phone ? " btn-primary" : ""}`} style={submit} aria-current={phone ? "true" : undefined}>
          {t("activity.phone")}
        </Link>
      </div>
      {shown && newest ? (
        <Preview key={sha256(newest.definition)} definition={shown} activityId={activity.id} versionId={newest.id} policy={activity.donePolicy} locale={locale} backHref={BASE} phone={phone} />
      ) : (
        <p style={{ margin: 0 }}>{t("activity.noPreview")}</p>
      )}
    </section>
  );
  // Where the editor is not shown, what stops publishing still is.
  const stopping = draft ? [...problems, ...releaseProblems(draft.definition)] : [];

  return page(
    <>
      {activity.minutes ? <p style={NOTE}>{t("activity.minutesNow", { minutes: activity.minutes })}</p> : null}

      {editing ? (
        <Editor
          key={activity.id}
          activityId={activity.id}
          definition={newest.definition as Json}
          hash={sha256(newest.definition)}
          problems={problems}
          problemWords={Object.fromEntries([...PROBLEMS, "other"].map((code) => [code, t(`problem.${code}`)]))}
          published={publishedBlocks(published.map((v) => v.parsed))}
          media={await mediaChoices(db)}
          draftNo={draft?.versionNo ?? null}
          compareHref={draft && published.length ? `${href}?compare=${draft.versionNo}#history` : null}
        >
          {preview}
        </Editor>
      ) : (
        <>
          {!archived && !newest ? (
            <section className="card card-hi" style={CARD}>
              <h2 style={H2}>{t("start.title")}</h2>
              {TEMPLATES.map((start) => (
                <form key={start} action={startDraftAction} style={{ display: "grid", gap: 4, justifyItems: "start" }}>
                  {hidden}
                  <input type="hidden" name="start" value={start} />
                  <SubmitButton className="btn btn-primary" style={submit}>
                    {t(`start.${start}`)}
                  </SubmitButton>
                  <p style={NOTE}>{t(`start.${start}Help`)}</p>
                </form>
              ))}
            </section>
          ) : null}
          {draft ? (
            <section className="card card-hi" style={CARD}>
              <h2 style={H2}>{t("activity.draft", { n: draft.versionNo })}</h2>
              <p style={NOTE}>{t(archived ? "activity.restoreToEdit" : "activity.cannotEdit")}</p>
              {stopping.length ? (
                <ul style={{ margin: 0, paddingLeft: 18, listStyle: "disc", overflowWrap: "anywhere" }} data-problems={stopping.length}>
                  {stopping.map((p, i) => {
                    const at = placeOfProblem(draft.definition, p.where);
                    const where =
                      at.block !== null ? tc("atBlock", { part: at.part! + 1, block: at.block + 1 }) : at.part !== null ? tc("partNumber", { number: at.part + 1 }) : tc("atActivity");
                    return (
                      <li key={`${p.where}:${p.code}:${i}`}>
                        {where}: {t(`problem.${PROBLEMS.includes(p.code) ? p.code : "other"}`)}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </section>
          ) : null}
          {preview}
        </>
      )}

      <section className="card" style={CARD} id="releases" data-tour="workbook-releases">
        <h2 style={H2}>{t("release.heading")}</h2>
        {!releases.length ? <p style={NOTE}>{t("release.none")}</p> : null}
        {releases.map((r) => {
          const releaseField = <input type="hidden" name="releaseId" value={r.id} />;
          return (
            <article key={r.id} style={{ borderTop: "1px solid var(--line-2)", paddingTop: 10, display: "grid", gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: 14 }}>
                {r.cohort} {r.stoppedAt ? <StatusChip tone="amber">{t("release.stoppedOn", { date: when(r.stoppedAt) })}</StatusChip> : null}
              </h3>
              <p style={{ margin: 0, fontSize: 13 }}>{t("release.line", { n: r.versionNo, people: r.people })}</p>
              <p style={NOTE}>
                {[
                  t(r.required ? "release.isRequired" : "release.isOptional"),
                  t(POLICY_LABEL[r.donePolicy as keyof typeof POLICY_LABEL]),
                  t(r.opened ? "release.openedOn" : "release.opensOn", { date: when(r.opensAt) }),
                  r.dueOn ? t("release.dueOn", { date: day(r.dueOn) }) : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <div style={ROW}>
                {latest && latest.versionNo > r.versionNo ? (
                  <Link href={`${href}?step=use&release=${r.id}`} className="btn btn-sm" style={submit}>
                    {t("release.use", { n: latest.versionNo })}
                  </Link>
                ) : null}
                <form action={r.stoppedAt ? reopenAction : stopAction}>
                  {hidden}
                  {releaseField}
                  <SubmitButton className="btn btn-sm" style={submit} action={r.stoppedAt ? "workbookReopen" : "workbookStop"}>
                    {t(r.stoppedAt ? "release.reopen" : "release.stop")}
                  </SubmitButton>
                </form>
              </div>
              <details>
                <summary style={{ padding: "12px 0", cursor: "pointer" }}>{t("release.change")}</summary>
                <form action={updateReleaseAction} style={{ ...ROW, marginTop: 8 }}>
                  {hidden}
                  {releaseField}
                  <label style={FIELD}>
                    {t("release.required")}
                    <select className="text" name="required" defaultValue={r.required ? "yes" : "no"} style={CONTROL}>
                      <option value="yes">{t("release.isRequired")}</option>
                      <option value="no">{t("release.isOptional")}</option>
                    </select>
                  </label>
                  {/* Before the opening only, and only between the two that hand in (D-23). */}
                  {!r.opened && r.donePolicy !== "confirm" ? (
                    <label style={FIELD}>
                      {t("release.finish")}
                      <select className="text" name="donePolicy" defaultValue={r.donePolicy} style={CONTROL}>
                        <option value="submit">{t("release.finishSubmit")}</option>
                        <option value="approve">{t("release.finishApprove")}</option>
                      </select>
                    </label>
                  ) : null}
                  {!r.opened ? (
                    <label style={FIELD}>
                      {t("release.opens")}
                      <input className="text" type="datetime-local" name="opensAt" defaultValue={toIstDateTime(r.opensAt)} style={CONTROL} />
                    </label>
                  ) : null}
                  <label style={FIELD}>
                    {t("release.due")}
                    <input className="text" type="date" name="dueOn" defaultValue={r.dueOn ?? ""} style={CONTROL} />
                  </label>
                  <label style={{ ...FIELD, flex: "1 1 220px" }}>
                    {t("release.reason")}
                    <textarea className="text" name="reason" maxLength={240} rows={2} />
                    <span>{t("release.reasonChange")}</span>
                  </label>
                  <SubmitButton className="btn btn-sm btn-primary" style={submit}>
                    {t("release.save")}
                  </SubmitButton>
                </form>
              </details>
            </article>
          );
        })}

        {!latest ? (
          <p style={NOTE}>{t("release.notYet")}</p>
        ) : !archived && openCohorts.length ? (
          <form method="get" action={href} style={{ ...ROW, borderTop: "1px solid var(--line-2)", paddingTop: 10 }}>
            <h3 style={{ margin: 0, fontSize: 14, flexBasis: "100%" }}>{t("release.new")}</h3>
            <input type="hidden" name="step" value="release" />
            <label style={FIELD}>
              {t("release.cohort")}
              <select className="text" name="cohortId" required style={CONTROL}>
                {openCohorts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label style={FIELD}>
              {t("release.version")}
              <select className="text" name="versionId" defaultValue={latest.id} style={CONTROL}>
                {published.map((v) => (
                  <option key={v.id} value={v.id}>
                    {t("styles.version", { n: v.versionNo })}
                  </option>
                ))}
              </select>
            </label>
            <label style={FIELD}>
              {t("release.required")}
              <select className="text" name="required" defaultValue={activity.required ? "yes" : "no"} style={CONTROL}>
                <option value="yes">{t("release.isRequired")}</option>
                <option value="no">{t("release.isOptional")}</option>
              </select>
            </label>
            <label style={FIELD}>
              {t("release.finish")}
              <select className="text" name="donePolicy" defaultValue={policies.find((p) => p === activity.donePolicy) ?? policies[0]} style={CONTROL}>
                {policies.map((p) => (
                  <option key={p} value={p}>
                    {t(POLICY_LABEL[p])}
                  </option>
                ))}
              </select>
            </label>
            <label style={FIELD}>
              {t("release.opens")}
              <input className="text" type="datetime-local" name="opensAt" style={CONTROL} aria-describedby="opens-help" />
              <span id="opens-help">{t("release.opensHelp")}</span>
            </label>
            <label style={FIELD}>
              {t("release.due")}
              <input className="text" type="date" name="dueOn" style={CONTROL} />
            </label>
            <button type="submit" className="btn btn-primary" style={submit}>
              {t("release.continue")}
            </button>
          </form>
        ) : null}
      </section>

      <section className="card" style={CARD} id="history">
        <h2 style={H2}>{t("activity.history")}</h2>
        {!published.length ? <p style={NOTE}>{t("activity.noHistory")}</p> : null}
        {all.length > 1 ? (
          <form method="get" action={`${href}#history`} style={ROW}>
            {(["with", "compare"] as const).map((name, i) => (
              <label key={name} style={FIELD}>
                {t(i ? "activity.after" : "activity.before")}
                <select className="text" name={name} style={CONTROL} defaultValue={String(all[i ? 0 : 1]!.versionNo)}>
                  {all.map((v) => (
                    <option key={v.id} value={v.versionNo}>
                      {v.publishedAt ? t("styles.version", { n: v.versionNo }) : t("activity.draft", { n: v.versionNo })}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <button type="submit" className="btn btn-sm" style={submit}>
              {t("activity.compareTwo")}
            </button>
          </form>
        ) : null}
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 8 }}>
          {published.map((v, i) => (
            <li key={v.id} style={{ overflowWrap: "anywhere" }}>
              <div>{t("activity.versionLine", { n: v.versionNo, date: when(v.publishedAt!) })}</div>
              <div style={NOTE}>{[v.publisher ? t("activity.by", { name: v.publisher }) : "", v.note ?? ""].filter(Boolean).join(" · ")}</div>
              {i < published.length - 1 ? (
                <Link href={`${href}?compare=${v.versionNo}#history`} style={TAP}>
                  {t("activity.compare")}
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
        {changes ? (
          <>
            <h3 style={{ margin: 0, fontSize: 14 }}>{t("activity.compareTitle", { from: before!.versionNo, to: compared!.versionNo })}</h3>
            {!changes.length ? (
              <p style={NOTE}>{t("activity.noChanges")}</p>
            ) : (
              <div className="gml-wide" tabIndex={0}>
                <table className="t" data-compare>
                  <thead>
                    <tr>
                      <th scope="col">{t("activity.where")}</th>
                      <th scope="col">{t("activity.before")}</th>
                      <th scope="col">{t("activity.after")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {changes.map((c) => (
                      <tr key={c.where}>
                        <th scope="row" style={{ fontWeight: 400 }}>
                          {placeInWords([compared!.definition, before!.definition], c.where, tc)}
                        </th>
                        <td style={TYPED}>{c.before}</td>
                        <td style={TYPED}>{c.after}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : null}
      </section>
    </>,
  );
}
