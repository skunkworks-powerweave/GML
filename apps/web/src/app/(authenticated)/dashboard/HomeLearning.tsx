// The two cards under Home's to-do band for someone who learns: her sessions in
// the next fortnight and the feedback she was most recently given. Presentational:
// lib/learning/home.ts decides what is shown and whose it is.

import Link from "next/link";
import type { getTranslations } from "next-intl/server";
import type { HomeFeedback, HomeSession } from "@/lib/learning/home";

type Translate = Awaited<ReturnType<typeof getTranslations>>;

export function HomeLearning({ t, sessions, feedback, when }: { t: Translate; sessions: HomeSession[]; feedback: HomeFeedback[]; when: (d: Date) => string }) {
  return (
    <section data-home-learning className="grid grid-cols-1 gap-[18px] md:grid-cols-2">
      <article className="card" data-home-sessions data-tour="home-sessions">
        <header style={{ padding: "16px 18px 8px" }}>
          <h2 style={{ fontFamily: "var(--serif)", fontSize: 18, fontWeight: 500, color: "var(--navy)" }}>{t("learning.sessionsHeading")}</h2>
        </header>
        <div style={{ padding: "0 18px 16px", display: "grid", gap: 8 }}>
          {sessions.length === 0 ? (
            <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("learning.noSessions")}</p>
          ) : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
              {sessions.map((s) => (
                <li key={s.id} style={{ display: "grid", gap: 2 }}>
                  <Link href={s.href} style={{ fontSize: 14, fontWeight: 500, color: "var(--teal-deep)", overflowWrap: "anywhere" }}>
                    {s.title}
                  </Link>
                  <span style={{ fontSize: 12, color: "var(--ink-3)" }}>
                    {when(s.at)} · {s.where}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </article>
      <article className="card" data-home-feedback data-tour="home-feedback">
        <header style={{ padding: "16px 18px 8px" }}>
          <h2 style={{ fontFamily: "var(--serif)", fontSize: 18, fontWeight: 500, color: "var(--navy)" }}>{t("learning.feedbackHeading")}</h2>
        </header>
        <div style={{ padding: "0 18px 16px", display: "grid", gap: 10 }}>
          {feedback.length === 0 ? (
            <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("learning.noFeedback")}</p>
          ) : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
              {feedback.map((f) => (
                <li key={f.id} style={{ display: "grid", gap: 3 }}>
                  <span style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
                    <Link href={f.href} style={{ fontSize: 14, fontWeight: 500, color: "var(--teal-deep)", overflowWrap: "anywhere" }}>
                      {f.title}
                    </Link>
                    <span className="chip" data-status={f.status}>
                      {t(`learning.status.${f.status}`)}
                    </span>
                  </span>
                  {f.feedback ? (
                    <span style={{ fontSize: 12.5, color: "var(--ink-2)", overflowWrap: "anywhere", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{f.feedback}</span>
                  ) : null}
                  <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{when(f.decidedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </article>
      <p className="md:col-span-2" style={{ margin: 0 }}>
        <Link data-tour="home-record" href="/record" style={{ fontSize: 14, fontWeight: 500, color: "var(--teal-deep)" }}>
          {t("learning.record")} →
        </Link>
      </p>
    </section>
  );
}
