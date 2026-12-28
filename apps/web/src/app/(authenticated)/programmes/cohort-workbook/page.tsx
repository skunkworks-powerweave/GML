// /programmes/cohort-workbook -- a trainer of a cohort reads the published activities that cohort has opened
// (spec 174; approval C). Off unless WORKBOOK_TRAINER_ACCESS=on: then, and for anybody who is not a trainer, the
// address is not found. It shows content only: no progress, names, drafts, answers, notes or counts.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { contentText, TAP } from "@/components/workbook/content";
import { PageHeader } from "@/components/ui/PageHeader";
import { getSessionOrRedirect } from "@/lib/guards";
import { trainerActivities } from "@/lib/workbook/admin-view";
import { trainerWorkbookAccess } from "@/lib/workbook/access";
import { Preview } from "../../admin/programmes/workbook/Preview";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workbookAdmin"))("meta.trainer") };
}

const HERE = "/programmes/cohort-workbook";

type Props = { searchParams: Promise<{ activity?: string | string[]; cohort?: string | string[] }> };

export default async function TrainerWorkbookPage({ searchParams }: Props) {
  if (process.env.WORKBOOK_TRAINER_ACCESS !== "on") notFound();
  const userId = (await getSessionOrRedirect(HERE)).user.id;
  const sp = await searchParams;
  const t = await getTranslations("workbookAdmin");
  const locale = await getLocale();

  if (sp.activity !== undefined || sp.cohort !== undefined) {
    const access = await trainerWorkbookAccess(db, userId, String(sp.activity), String(sp.cohort));
    if (!access) notFound();
    const { definition, id } = access.version;
    return (
      <div>
        <PageHeader
          eyebrow={
            <Link href={HERE} style={TAP} data-tour="trainer-back">
              {t("trainer.back")}
            </Link>
          }
          title={contentText(locale, definition.reviewed).say(definition.title)}
          subtitle={t("activity.previewHelp")}
        />
        <div className="page-body">
          <Preview definition={definition} activityId={access.activity.id} versionId={id} policy={access.release.donePolicy} locale={locale} backHref={HERE} />
        </div>
      </div>
    );
  }

  const list = await trainerActivities(db, userId);
  if (!list) notFound();
  const cohorts = [...new Map(list.map((x) => [x.cohortId, x.cohort]))];
  return (
    <div>
      <PageHeader title={t("trainer.title")} subtitle={t("trainer.intro")} />
      <div className="page-body" style={{ display: "grid", gap: 14 }}>
        {!list.length ? <p>{t("trainer.empty")}</p> : null}
        {cohorts.map(([cohortId, label]) => (
          <section key={cohortId} className="card" style={{ padding: 14, display: "grid", gap: 6 }} data-tour="trainer-cohort">
            <h2 style={{ margin: 0, fontSize: 15 }}>{label}</h2>
            <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
              {list
                .filter((x) => x.cohortId === cohortId)
                .map((x) => (
                  <li key={x.activityId}>
                    <Link href={`${HERE}?activity=${x.activityId}&cohort=${cohortId}`} style={TAP}>
                      <span>
                        {x.code} {contentText(locale, x.definition.reviewed).say(x.definition.title)}
                      </span>
                    </Link>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
