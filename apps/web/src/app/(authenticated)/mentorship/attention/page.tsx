// /mentorship/attention -- a mentor's mentees who need a word: nobody has
// started, or nothing for 30 days. Her own active mentees only
// (lib/learning/attention.ts); it is under /mentorship, so the section password
// is asked by the layout. A mentor only: any other role gets a 404 (the
// administrators have the whole programme on /rtt/progress). No scores.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { auth } from "@/auth";
import { actorFrom } from "@/lib/authz";
import { INTL_LOCALE, normalizeLocale } from "@/i18n/config";
import { IDLE_DAYS, menteeAttention } from "@/lib/learning/attention";
import { ProgressBar } from "@/components/ui/ProgressBar";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("mentorship"))("attention.metaTitle") };
}

export default async function MenteeAttentionPage() {
  const session = await auth();
  const actor = actorFrom(session);
  if (!actor) redirect("/login");
  const rows = await menteeAttention(db, actor);
  if (!rows) notFound();

  const t = await getTranslations("mentorship");
  const intl = INTL_LOCALE[normalizeLocale(await getLocale())];
  const day = (d: Date) => d.toLocaleDateString(intl, { dateStyle: "medium" });

  return (
    <div>
      <div className="page-header">
        <Link href="/mentorship" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>{t("attention.back")}</Link>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("attention.title")}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("attention.intro", { days: IDLE_DAYS })}</p>
      </div>
      <div className="page-body" data-attention>
        {rows.length === 0 ? (
          <p style={{ color: "var(--ink-3)" }}>{t("attention.none")}</p>
        ) : (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 12 }}>
            {rows.map((r) => (
              <li key={r.pairingId} className="card" data-mentee={r.teacherId} data-flags={r.flags.join(" ")} style={{ padding: 14, display: "grid", gap: 6 }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
                  <Link href={`/mentorship/${r.pairingId}`} style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{r.name}</Link>
                  {r.flags.includes("never_started") ? <span className="chip chip-saffron">{t("attention.neverStarted")}</span> : null}
                  {r.flags.includes("idle") ? <span className="chip chip-saffron">{t("attention.idle", { days: IDLE_DAYS })}</span> : null}
                  {!r.hasLogin ? <span className="chip">{t("attention.noLogin")}</span> : null}
                </div>
                {r.hasLogin ? (
                  <>
                    <div style={{ fontSize: 12.5, color: "var(--ink-3)" }}>
                      {r.lastActivity ? t("attention.lastActive", { date: day(r.lastActivity) }) : t("attention.noActivity")}
                    </div>
                    {r.lessonsTotal > 0 ? (
                      <div style={{ maxWidth: 360 }}>
                        <ProgressBar
                          done={r.lessonsDone}
                          total={r.lessonsTotal}
                          label={t("attention.barLabel", { name: r.name })}
                          text={t("attention.lessonsDone", { done: r.lessonsDone, total: r.lessonsTotal })}
                        />
                      </div>
                    ) : (
                      <div style={{ fontSize: 12.5, color: "var(--ink-3)" }}>{t("attention.noLessons")}</div>
                    )}
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
