// /programmes/learn -- a participant's workbook home (spec 174; plan D3).
// Her enrolments, their modules and the activities released to her cohort, with
// where she stands on each and the one to do next. Counts are "x of y required
// done" per module: no score and no percentage of the programme.

import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { ModuleSection } from "@/components/workbook/ModuleSection";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { workbookHome } from "@/lib/workbook/state";
import { participant } from "./load";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workbook"))("meta.home") };
}

export default async function LearnPage() {
  const userId = await participant("/programmes/learn");
  const home = await workbookHome(db, userId);
  const t = await getTranslations("workbook");
  return (
    <div>
      <PageHeader
        title={t("home.title")}
        subtitle={t("home.intro")}
        actions={
          <Link href="/programmes/notes" className="btn" style={{ minHeight: 44 }} data-tour="learn-notes">
            {t("home.notes")}
          </Link>
        }
      />
      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        {home.enrolments.length === 0 ? <EmptyState title={t("home.empty")} body={t("home.emptyBody")} /> : null}
        {home.enrolments.map((e) => (
          <div key={e.enrolmentId} data-enrolment-id={e.enrolmentId} style={{ display: "grid", gap: 12 }}>
            {home.enrolments.length > 1 ? (
              <p className="label" style={{ margin: 0 }}>
                {e.status === "active" || e.status === "paused" ? e.cohortLabel : t("home.earlier", { cohort: e.cohortLabel })}
              </p>
            ) : null}
            {e.modules.map((m) => (
              <ModuleSection key={m.moduleId} module={m} enrolment={e} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
