// /programmes/profile -- an ASCEND participant's own profile, read-only
// (spec 172, R5: AS-08). Her own ascend_participants row, found by user_id; no
// id comes from the URL. The designation describes her and grants nothing.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { auth } from "@/auth";
import { myParticipant } from "@/lib/programmes/participant";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("programmes"))("profile.metaTitle") };
}

export default async function ProfilePage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const me = await myParticipant(db, session.user.id);
  if (!me) notFound();
  const t = await getTranslations("programmes.profile");

  const place =
    me.institutionKind === "school" ? me.school : me.institutionKind === "institution" ? me.institutionName : t("notApplicable");
  const designation = [me.designation, me.designationDetail].filter(Boolean).join(" · ");
  const rows: Array<[string, string | number | null | undefined]> = [
    ["name", me.fullName],
    ...(me.hindiName ? ([["hindiName", me.hindiName]] as Array<[string, string]>) : []),
    ["phone", me.phone],
    ["institution", place],
    ["zone", me.zone],
    ["district", me.district],
    ["state", me.state],
    ["designation", designation],
    ["roleJoinedYear", me.roleJoinedYear],
    ["expectedRetirementYear", me.expectedRetirementYear],
    ["leadershipYears", me.leadershipYears],
    ["trainingLanguage", me.trainingLanguage ? t(`language.${me.trainingLanguage}`) : null],
  ];

  return (
    <div>
      <div className="page-header">
        <p style={{ fontSize: 12 }}>
          <Link href="/programmes">{t("back")}</Link>
        </p>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("title")}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("intro")}</p>
      </div>
      <div className="page-body">
        <dl className="card" style={{ margin: 0, padding: 14, display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
          {rows.map(([key, value]) => (
            <div key={key} data-field={key}>
              <dt className="label">{t(`fields.${key}`)}</dt>
              <dd style={{ margin: 0, fontSize: 14, overflowWrap: "anywhere" }}>{value === null || value === undefined || value === "" ? t("notGiven") : value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
