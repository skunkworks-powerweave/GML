// /admin/programmes/workbook/module/[moduleId] -- one module: its title and outcomes, its activities and their order,
// a new activity from one of three starting points, and releasing the whole module to a cohort (spec 174, WP 4.3).
// Programme admins and super admins only.
//
// Releasing is two steps, as on the activity page: a GET form leads to a screen that says whom it reaches, and only its
// post changes anything.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { contentText, TAP } from "@/components/workbook/content";
import { move, TEMPLATES } from "@/components/workbook/editor/model";
import { SubmitButton } from "@/components/SubmitButton";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusChip } from "@/components/ui/StatusChip";
import { requireRole } from "@/lib/guards";
import { ascendCohorts, cohortFactsFor, moduleView } from "@/lib/workbook/admin-view";
import { createActivityAction, orderActivitiesAction, releaseModuleAction, saveModuleAction } from "../../editor-actions";
import { CARD, CONTROL, FIELD, H2, NOTE, one, Result, ROW, type SearchParams } from "../../ui";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workbookAdmin"))("meta.module") };
}

const BASE = "/admin/programmes/workbook";
const POLICY_LABEL = { confirm: "release.finishConfirm", submit: "release.finishSubmit", approve: "release.finishApprove" } as const;
const BIG = { minHeight: 44 } as const;
const MAX_OUTCOMES = 20;

type Props = { params: Promise<{ moduleId: string }>; searchParams: Promise<SearchParams> };

export default async function WorkbookModuleAdminPage({ params, searchParams }: Props) {
  await requireRole(["programme_admin", "super_admin"]);
  const view = await moduleView(db, (await params).moduleId);
  if (!view) notFound();
  const sp = await searchParams;
  const t = await getTranslations("workbookAdmin");
  const { say, plain } = contentText(await getLocale());

  const href = `${BASE}/module/${view.id}`;
  const live = view.activities.filter((a) => !a.archived);
  const releasable = live.filter((a) => a.latest);
  const name = (a: (typeof view.activities)[number]) => `${a.code} ${a.title ? plain(a.title) : ""}`.trim();
  const hidden = <input type="hidden" name="moduleId" value={view.id} />;
  const refused = view.activities.find((a) => a.id === one(sp, "at"));

  const page = (children: React.ReactNode) => (
    <div>
      <PageHeader
        eyebrow={
          <Link href={BASE} style={TAP}>
            {t("activity.back")}
          </Link>
        }
        title={say(view.content.title)}
        subtitle={view.code}
        actions={view.archived ? <StatusChip>{t("home.archived")}</StatusChip> : undefined}
      />
      <div className="page-body" style={{ display: "grid", gap: 14 }}>
        <Result params={sp} />
        {refused && sp.error !== undefined ? (
          <p role="alert" style={{ margin: 0, color: "var(--rust)" }}>
            {t("module.refusedFor", { activity: name(refused) })}
          </p>
        ) : null}
        {children}
      </div>
    </div>
  );

  // ── the screen before releasing the module ────────────────────────────────
  if (one(sp, "step") === "release" && !view.archived) {
    const cohortId = one(sp, "cohortId");
    const facts = await cohortFactsFor(db, cohortId);
    const given = (a: (typeof live)[number]) => a.releases.find((r) => r.cohortId === cohortId);
    const open = releasable.filter((a) => !given(a));
    const opensAt = one(sp, "opensAt");
    const dueOn = one(sp, "dueOn");
    if (facts) {
      return page(
        <section className="card card-hi" style={CARD}>
          <h2 style={H2}>{t("release.confirmTitle")}</h2>
          <ul style={{ margin: 0, paddingLeft: 18, listStyle: "disc" }}>
            <li>{facts.label}</li>
            {opensAt ? <li>{t("release.opensOn", { date: opensAt.replace("T", " ") })}</li> : null}
            {dueOn ? <li>{t("release.dueOn", { date: dueOn })}</li> : null}
          </ul>
          <p data-people={facts.people} style={{ margin: 0, fontWeight: 600 }}>
            {t("release.people", { count: facts.people })}
          </p>
          <form action={releaseModuleAction} style={{ display: "grid", gap: 10 }}>
            {hidden}
            <input type="hidden" name="cohortId" value={cohortId} />
            <input type="hidden" name="opensAt" value={opensAt} />
            <input type="hidden" name="dueOn" value={dueOn} />
            <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 10 }}>
              {live.map((a) => {
                const release = given(a);
                if (release || !a.latest) {
                  return (
                    <li key={a.id} style={{ borderTop: "1px solid var(--line-2)", paddingTop: 8, overflowWrap: "anywhere" }}>
                      {name(a)}
                      <p style={NOTE}>{release ? t("module.already", { n: release.versionNo }) : t("module.notPublished")}</p>
                    </li>
                  );
                }
                const policies = a.latest.asks ? (["submit", "approve"] as const) : (["confirm"] as const);
                return (
                  <li key={a.id} style={{ borderTop: "1px solid var(--line-2)", paddingTop: 8, display: "grid", gap: 6, overflowWrap: "anywhere" }}>
                    <label style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44 }}>
                      <input type="checkbox" name="pick" value={a.id} defaultChecked style={{ width: 20, height: 20, flex: "none" }} />
                      <span>
                        {name(a)} ({t("styles.version", { n: a.latest.versionNo })})
                      </span>
                    </label>
                    <input type="hidden" name={`versionId_${a.id}`} value={a.latest.versionId} />
                    <div style={ROW}>
                      <label style={FIELD}>
                        {t("release.required")}
                        <select className="text" name={`required_${a.id}`} defaultValue={a.required ? "yes" : "no"} style={CONTROL}>
                          <option value="yes">{t("release.isRequired")}</option>
                          <option value="no">{t("release.isOptional")}</option>
                        </select>
                      </label>
                      <label style={FIELD}>
                        {t("release.finish")}
                        <select className="text" name={`donePolicy_${a.id}`} defaultValue={policies.find((p) => p === a.donePolicy) ?? policies[0]} style={CONTROL}>
                          {policies.map((p) => (
                            <option key={p} value={p}>
                              {t(POLICY_LABEL[p])}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </li>
                );
              })}
            </ul>
            {facts.underWay ? (
              <label style={FIELD}>
                {t("release.reason")}
                <textarea className="text" name="reason" required maxLength={240} rows={2} />
                <span>
                  {t("release.reasonRunning")} {t("release.reasonHelp")}
                </span>
              </label>
            ) : null}
            <div style={ROW}>
              {open.length ? (
                <SubmitButton className="btn btn-primary" style={BIG}>
                  {t("release.send")}
                </SubmitButton>
              ) : (
                <p style={NOTE}>{t("module.nothingLeft")}</p>
              )}
              <Link href={`${href}#releases`} className="btn" style={BIG}>
                {t("release.cancel")}
              </Link>
            </div>
          </form>
        </section>,
      );
    }
  }

  const outcomes = [...view.content.outcomes, ...Array.from({ length: Math.min(2, MAX_OUTCOMES - view.content.outcomes.length) }, () => undefined)];
  const kept = (k: string, value: { hi?: string; bo?: string } | undefined) =>
    (["hi", "bo"] as const).map((l) => (value?.[l] ? <input key={l} type="hidden" name={`${k}.${l}`} value={value[l]} /> : null));
  const cohorts = await ascendCohorts(db);

  return page(
    <>
      {!view.archived ? (
        <section className="card" style={CARD}>
          <h2 style={H2}>{t("module.about")}</h2>
          <form action={saveModuleAction} style={{ display: "grid", gap: 10, justifyItems: "start" }}>
            {hidden}
            {view.released ? (
              <p style={NOTE}>{t("module.released")}</p>
            ) : (
              <label style={{ ...FIELD, justifySelf: "stretch" }}>
                {t("home.code")}
                <input className="text" name="code" defaultValue={view.code} required maxLength={24} style={CONTROL} />
              </label>
            )}
            <label style={{ ...FIELD, justifySelf: "stretch" }}>
              {t("home.moduleTitle")}
              <input className="text" name="title.en" defaultValue={view.content.title.en} required maxLength={200} style={CONTROL} />
            </label>
            {kept("title", view.content.title)}
            {outcomes.map((outcome, i) => (
              <div key={i} style={{ display: "grid", justifySelf: "stretch" }}>
                <label style={FIELD}>
                  {t("module.outcome", { number: i + 1 })}
                  <input className="text" name={`outcome${i}.en`} defaultValue={outcome?.en ?? ""} maxLength={500} style={CONTROL} />
                </label>
                {/* i18n-ignore: the name of a form field, never shown */}
                {kept(`outcome${i}`, outcome)}
              </div>
            ))}
            <p style={NOTE}>{t("module.outcomesHelp")}</p>
            <SubmitButton className="btn btn-primary" style={BIG}>
              {t("module.save")}
            </SubmitButton>
          </form>
        </section>
      ) : null}

      <section className="card" style={CARD}>
        <h2 style={H2}>{t("module.activities")}</h2>
        {!view.activities.length ? <p style={NOTE}>{t("home.noActivities")}</p> : null}
        <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 10 }}>
          {view.activities.map((a) => {
            const i = live.findIndex((x) => x.id === a.id);
            const order = (by: -1 | 1) => (
              <form action={orderActivitiesAction}>
                {hidden}
                <input type="hidden" name="activityIds" value={move(live, i, by).map((x) => x.id).join(",")} />
                <SubmitButton className="btn btn-sm" style={BIG} disabled={by < 0 ? i === 0 : i === live.length - 1} aria-label={t(by < 0 ? "home.moveUp" : "home.moveDown", { name: name(a) })}>
                  {t(by < 0 ? "home.up" : "home.down")}
                </SubmitButton>
              </form>
            );
            return (
              <li key={a.id} style={{ borderTop: "1px solid var(--line-2)", paddingTop: 8, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <div style={{ flex: "1 1 200px", minWidth: 0, overflowWrap: "anywhere" }}>
                  <Link href={`${BASE}/${a.id}`} style={TAP}>
                    <span>{name(a)}</span>
                  </Link>
                  <p style={NOTE}>
                    {[
                      a.publishedNo ? t("home.published", { n: a.publishedNo }) : null,
                      a.draftNo ? t("home.draft", { n: a.draftNo }) : null,
                      !a.publishedNo && !a.draftNo ? t("home.noVersion") : null,
                      a.archived ? t("home.archived") : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                {!a.archived && live.length > 1 ? (
                  <>
                    {order(-1)}
                    {order(1)}
                  </>
                ) : null}
              </li>
            );
          })}
        </ol>
      </section>

      {!view.archived ? (
        <section className="card card-hi" style={CARD} data-tour="workbook-new-activity">
          <h2 style={H2}>{t("module.newActivity")}</h2>
          <form action={createActivityAction} style={{ display: "grid", gap: 10, justifyItems: "start" }}>
            {hidden}
            <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 6 }}>
              <legend style={{ fontSize: 13, color: "var(--ink-2)" }}>{t("start.title")}</legend>
              {TEMPLATES.map((start, i) => (
                <label key={start} style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44 }}>
                  <input type="radio" name="start" value={start} defaultChecked={i === 0} style={{ width: 20, height: 20, flex: "none" }} />
                  <span>
                    {t(`start.${start}`)}
                    <span style={{ ...NOTE, display: "block" }}>{t(`start.${start}Help`)}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <label style={FIELD}>
              {t("module.activityCode")}
              <input className="text" name="code" required maxLength={24} style={CONTROL} defaultValue={`${view.code}.${view.activities.length + 1}`.slice(0, 24)} />
            </label>
            <SubmitButton className="btn btn-primary" style={BIG}>
              {t("module.create")}
            </SubmitButton>
          </form>
        </section>
      ) : null}

      {!view.archived ? (
        <section className="card" style={CARD} id="releases" data-tour="workbook-release-module">
          <h2 style={H2}>{t("module.release")}</h2>
          {!releasable.length || !cohorts.length ? (
            <p style={NOTE}>{t(releasable.length ? "module.noCohort" : "release.notYet")}</p>
          ) : (
            <form method="get" action={href} style={ROW}>
              <input type="hidden" name="step" value="release" />
              <label style={FIELD}>
                {t("release.cohort")}
                <select className="text" name="cohortId" required style={CONTROL}>
                  {cohorts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label style={FIELD}>
                {t("release.opens")}
                <input className="text" type="datetime-local" name="opensAt" style={CONTROL} />
                <span>{t("release.opensHelp")}</span>
              </label>
              <label style={FIELD}>
                {t("release.due")}
                <input className="text" type="date" name="dueOn" style={CONTROL} />
              </label>
              <button type="submit" className="btn btn-primary" style={BIG}>
                {t("release.continue")}
              </button>
            </form>
          )}
        </section>
      ) : null}
    </>,
  );
}
