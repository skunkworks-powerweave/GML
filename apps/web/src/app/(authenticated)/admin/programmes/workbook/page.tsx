// /admin/programmes/workbook -- the ASCEND workbook's modules and activities, the version each stands at and the
// cohorts that have it (spec 174). Programme admins and super admins only. Content is brought in by the loader; the
// editor is a later phase.

import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { contentText, TAP } from "@/components/workbook/content";
import { SubmitButton } from "@/components/SubmitButton";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusChip } from "@/components/ui/StatusChip";
import { requireRole } from "@/lib/guards";
import { workbookTree } from "@/lib/workbook/admin-view";
import { archiveModuleAction } from "./actions";
import { CARD, CONTROL, H2, NOTE, Result, type SearchParams } from "./ui";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workbookAdmin"))("meta.home") };
}

const BASE = "/admin/programmes/workbook";

export default async function WorkbookAdminPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireRole(["programme_admin", "super_admin"]);
  const t = await getTranslations("workbookAdmin");
  const locale = await getLocale();
  // Titles are content: shown in English here unless the whole activity's language was reviewed.
  const { say } = contentText(locale);
  const modules = await workbookTree(db);

  return (
    <div>
      <PageHeader
        eyebrow={
          <Link href="/admin/programmes" style={TAP}>
            {t("home.back")}
          </Link>
        }
        title={t("home.title")}
        subtitle={t("home.intro")}
        actions={
          <>
            <Link href={`${BASE}/progress`} className="btn" style={CONTROL} data-tour="workbook-progress">
              {t("home.progress")}
            </Link>
            <Link href={`${BASE}/media`} className="btn" style={CONTROL} data-tour="workbook-media">
              {t("home.media")}
            </Link>
          </>
        }
      />
      <div className="page-body" style={{ display: "grid", gap: 14 }}>
        <Result params={await searchParams} />
        {!modules.length ? <EmptyState icon="book" title={t("home.empty")} body={t("home.emptyBody")} /> : null}
        {modules.map((m) => (
          <section key={m.id} className="card" style={CARD} data-tour="workbook-module">
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
              <h2 style={H2}>
                {m.code} {say(m.title)} {m.archived ? <StatusChip>{t("home.archived")}</StatusChip> : null}
              </h2>
              <form action={archiveModuleAction}>
                <input type="hidden" name="moduleId" value={m.id} />
                <input type="hidden" name="archived" value={m.archived ? "no" : "yes"} />
                <SubmitButton className="btn btn-sm btn-ghost" style={CONTROL} action={m.archived ? "workbookRestore" : "workbookArchive"}>
                  {t(m.archived ? "home.restore" : "home.archive")}
                </SubmitButton>
              </form>
            </div>
            {!m.activities.length ? <p style={NOTE}>{t("home.noActivities")}</p> : null}
            <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 10 }}>
              {m.activities.map((a) => (
                <li key={a.id} style={{ borderTop: "1px solid var(--line-2)", paddingTop: 8, display: "grid", gap: 4, overflowWrap: "anywhere" }}>
                  <Link href={`${BASE}/${a.id}`} style={TAP}>
                    <span>
                      {a.code} {a.title ? say(a.title) : null}
                    </span>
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
                  <p style={NOTE}>
                    {a.releases.length
                      ? a.releases.map((r) => t(r.stopped ? "home.cohortStopped" : "home.cohort", { cohort: r.cohort, n: r.versionNo })).join(" · ")
                      : t("home.noCohorts")}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
