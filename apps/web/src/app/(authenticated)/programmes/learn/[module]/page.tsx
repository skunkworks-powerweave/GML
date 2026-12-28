// /programmes/learn/[module] -- one module of her workbook (spec 174). The
// address holds the module's code; only her own activities are looked through,
// so a code of anything else is the 404 page.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { contentText, TAP } from "@/components/workbook/content";
import { ModuleSection } from "@/components/workbook/ModuleSection";
import { PageHeader } from "@/components/ui/PageHeader";
import { workbookHome } from "@/lib/workbook/state";
import { isCode, participant } from "../load";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workbook"))("meta.home") };
}

export default async function ModulePage({ params }: { params: Promise<{ module: string }> }) {
  const userId = await participant("/programmes/learn");
  const { module } = await params;
  const home = await workbookHome(db, userId);
  const found = home.enrolments.flatMap((e) => e.modules.filter((m) => isCode(m.code, module)).map((m) => ({ enrolment: e, module: m })));
  if (!found.length) notFound();
  const t = await getTranslations("workbook");
  const first = found[0]!.module;
  const { say } = contentText(await getLocale(), first.reviewed);
  return (
    <div>
      <PageHeader
        eyebrow={
          <Link href="/programmes/learn" style={TAP} data-tour="learn-back">
            {t("home.back")}
          </Link>
        }
        title={say(first.title)}
      />
      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        {first.outcomes.length ? (
          <section className="card" style={{ padding: 14 }} data-tour="learn-outcomes">
            <h2 style={{ margin: 0, fontSize: 17 }}>{t("module.outcomes")}</h2>
            <ul style={{ margin: "8px 0 0", paddingLeft: 18, listStyle: "disc" }}>
              {first.outcomes.map((o, i) => (
                <li key={i}>{say(o)}</li>
              ))}
            </ul>
          </section>
        ) : null}
        {found.map((f) => (
          <ModuleSection key={f.enrolment.enrolmentId} module={f.module} enrolment={f.enrolment} grouped cohort={found.length > 1 ? f.enrolment.cohortLabel : undefined} />
        ))}
      </div>
    </div>
  );
}
