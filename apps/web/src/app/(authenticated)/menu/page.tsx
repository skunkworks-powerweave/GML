// /menu — the role's whole navigation. On a phone the tab bar holds five or
// six destinations and there is no sidebar, so everything else (a mentee's
// pairing and forms, the review queue, Forms & quizzes, the repository pages)
// had no mobile route (FR-28). It is also "More" for the two roles whose
// sidebar the Goldenmile design cut down to a few destinations (teacher,
// super_admin): every page they had in the menu is still listed here. The
// same items and labels as NAV_BY_ROLE: each item's and section's own key.

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { auth } from "@/auth";
import { navFor } from "@/config/nav";
import { actorIsParticipant, actorTrainingContext } from "@/lib/guards";
import { enrolmentStatuses } from "@/lib/workbook/access";
import { reviewingCohorts } from "@/lib/workbook/review";
import { Icon } from "@/components/nav/Icon";
import type { RoleName } from "@gml/shared/auth/roles";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("menu") };
}

export default async function MenuPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const role = session.user.role as RoleName;
  const tNav = await getTranslations("nav");
  const tSection = await getTranslations("navSection");
  const training = await actorTrainingContext(session.user.id).then((ctx) => ctx.staffIds.length > 0, () => false);
  const programmes = await actorIsParticipant(session.user.id).catch(() => false);
  const learning = await enrolmentStatuses(db, session.user.id).then((s) => s.length > 0, () => false);
  const reviews = await reviewingCohorts(db as never, session.user.id).then((c) => c.length > 0, () => false);
  const sections = navFor(role, { training, programmes, learning, reviews });

  return (
    <div>
      <div className="page-header">
        <h1 style={{ fontFamily: "var(--serif)", fontWeight: 500, fontSize: 30, lineHeight: 1.15, color: "var(--navy)" }}>{tNav("menu")}</h1>
      </div>
      <div className="page-body" style={{ display: "flex", flexDirection: "column", gap: 22, maxWidth: 760 }} data-tour="menu-list">
        {sections.map((section) => {
          const sectionLabel = tSection(section.section);
          return (
            <nav key={section.section} aria-label={sectionLabel}>
              <div className="label" style={{ marginBottom: 8 }}>{sectionLabel}</div>
              <ul className="card" style={{ listStyle: "none", margin: 0, padding: 0, overflow: "hidden" }}>
                {section.items.map((item, i) => {
                  return (
                    <li key={item.id} style={{ borderTop: i === 0 ? "none" : "1px solid var(--paper-2)" }}>
                      <Link
                        href={item.href}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 12,
                          minHeight: 52,
                          padding: "0 14px",
                          color: "var(--ink)",
                          textDecoration: "none",
                          fontSize: 15,
                          fontWeight: 500,
                        }}
                      >
                        <span
                          aria-hidden="true"
                          style={{
                            display: "grid",
                            placeItems: "center",
                            flex: "none",
                            width: 32,
                            height: 32,
                            borderRadius: 8,
                            background: "var(--teal-tint-2)",
                            color: "var(--teal-deep)",
                          }}
                        >
                          <Icon name={item.icon} size={18} stroke={1.7} />
                        </span>
                        <span style={{ flex: 1 }}>{tNav(item.labelKey)}</span>
                        <span aria-hidden="true" style={{ display: "inline-flex", color: "var(--slate-3)" }}>
                          <Icon name="chevRight" size={16} stroke={1.8} />
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          );
        })}
      </div>
    </div>
  );
}
