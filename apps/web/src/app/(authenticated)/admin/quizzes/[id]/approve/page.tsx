// /admin/quizzes/[id]/approve -- what is wrong, what was edited since the last
// version, the questions with their right answers, and the approval (spec 174,
// D9). Administrators only.

import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { quizAttempts, quizVersions, quizzes, users } from "@gml/db/schema";
import { SubmitButton } from "@/components/SubmitButton";
import { PageHeader } from "@/components/ui/PageHeader";
import { ActionForm } from "@/app/(authenticated)/admin/grading/_ui/action-form";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireRole } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import { dateTimeIst } from "@/lib/ist";
import { rightIndexes } from "@/lib/quizzes/answers";
import { blocking, changesSince } from "@/lib/quizzes/checks";
import { SUBMIT_GRACE_SECONDS } from "@/lib/quizzes/submit";
import { shownAs } from "@/lib/quizzes/versions";
import { changesText } from "../changes-text";
import { approveQuizAction } from "./actions";
import { problemsNow } from "./problems";
import { tabName } from "@/lib/tab-name";

export const generateMetadata = tabName("approve");

export const dynamic = "force-dynamic";

const CARD = { padding: 14, display: "grid", gap: 10, minWidth: 0, overflowWrap: "anywhere" } as const;
const H2 = { margin: 0, fontWeight: 600, fontSize: 15 } as const;
const NOTE = { margin: 0, fontSize: 12, color: "var(--ink-3)" } as const;

export default async function ApproveQuizPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const { id } = await params;
  const [quiz] = isUuid(id) ? await db.select().from(quizzes).where(eq(quizzes.id, id)).limit(1) : [];
  if (!quiz) notFound();
  const t = await getTranslations("adminData");
  const locale = INTL_LOCALE[(await getLocale()) as Locale];
  const { questions, newest, problems } = await problemsNow(quiz, quiz.practice);
  const wrong = blocking(problems);
  const next = (newest?.versionNo ?? 0) + 1;
  const [me] = await db.select({ name: users.name }).from(users).where(eq(users.id, session!.user!.id)).limit(1);
  // Who has it open now, those whose time is over aside. An approval does not change what they are asked and scored by,
  // except that an attempt begun before the first one starts again (lib/quizzes/start.ts).
  const open = await db.$count(
    quizAttempts,
    and(
      eq(quizAttempts.quizId, quiz.id),
      isNull(quizAttempts.closedAt),
      newest ? isNotNull(quizAttempts.versionId) : undefined,
      quiz.timeLimitSeconds == null ? undefined : sql`now() - ${quizAttempts.startedAt} <= make_interval(secs => ${quiz.timeLimitSeconds + SUBMIT_GRACE_SECONDS})`,
    ),
  );
  const history = await db
    .select({ versionNo: quizVersions.versionNo, note: quizVersions.note, at: quizVersions.approvedAt, by: users.name })
    .from(quizVersions)
    .innerJoin(users, eq(users.id, quizVersions.approvedByUserId))
    .where(eq(quizVersions.quizId, quiz.id))
    .orderBy(desc(quizVersions.versionNo));

  return (
    <div>
      <PageHeader
        eyebrow={
          <Link href={`/admin/quizzes/${quiz.id}`} style={{ display: "inline-block", minHeight: 44, paddingTop: 12 }}>
            {t("quizzes.approve.back")}
          </Link>
        }
        title={t("quizzes.approve.title", { quiz: quiz.title })}
        subtitle={t("quizzes.approve.intro")}
      />
      <div className="page-body" style={{ display: "grid", gap: 14 }}>
        <section className="card" style={CARD} data-tour="approve-check">
          <h2 style={H2}>{t("quizzes.approve.check")}</h2>
          {problems.length ? (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {problems.map((p) => (
                <li key={`${p.code}${p.question ?? ""}`}>{t(`client.problems.${p.code}`, { n: p.question ?? 0 })}</li>
              ))}
            </ul>
          ) : (
            <p style={{ margin: 0 }}>{t("quizzes.approve.nothingWrong")}</p>
          )}
          {newest ? (
            <p style={{ margin: 0 }}>
              {t("quizzes.approve.keeps", { n: newest.versionNo })} {changesText(t, newest.versionNo, changesSince(newest, quiz.passThreshold, questions))}
            </p>
          ) : null}
          {open ? (
            <p style={{ margin: 0 }} data-testid="approve-open">
              {t(newest ? "quizzes.approve.openKeep" : "quizzes.approve.openRestart", { count: open })}
            </p>
          ) : null}
        </section>

        <section className="card" style={CARD} data-tour="approve-questions">
          <h2 style={H2}>{t("quizzes.approve.questions", { percent: quiz.passThreshold })}</h2>
          <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 10 }}>
            {questions.map((q) => (
              <li key={q.id}>
                <strong>{q.prompt}</strong>
                <div style={NOTE}>{t("quizzes.approve.marks", { count: q.marks })}</div>
                <ul style={{ margin: "4px 0", paddingLeft: 18 }}>
                  {q.options.map((o, i) => (
                    <li key={i}>
                      {o}
                      {rightIndexes(q).includes(i) ? <strong> ({t("quizzes.approve.right")})</strong> : null}
                    </li>
                  ))}
                </ul>
                {q.explanation ? <div style={NOTE}>{t("quizzes.approve.explanation", { text: q.explanation })}</div> : null}
              </li>
            ))}
          </ol>
        </section>

        <section className="card" style={CARD} data-tour="approve-form">
          <h2 style={H2}>{t("quizzes.approve.button", { n: next })}</h2>
          <ActionForm action={approveQuizAction}>
            <input type="hidden" name="quizId" value={quiz.id} />
            <input type="hidden" name="seen" value={shownAs(quiz.passThreshold, questions)} />
            <div style={{ display: "grid", gap: 10 }}>
              {quiz.rttSubjectId ? null : (
                // Remounted after an approval, so that the box shows what the quiz now is.
                <label key={String(quiz.practice)} style={{ display: "flex", gap: 8, alignItems: "center", minHeight: 44, fontSize: 13 }}>
                  <input type="checkbox" name="practice" defaultChecked={quiz.practice} style={{ width: 20, height: 20 }} />
                  {t("quizzes.approve.practice")}
                </label>
              )}
              <label style={{ display: "grid", gap: 3, fontSize: 12 }}>
                {t("quizzes.approve.note")}
                <textarea name="note" rows={2} maxLength={500} style={{ minHeight: 44, width: "100%" }} />
              </label>
              <p style={NOTE}>{t("quizzes.approve.recorded", { name: me?.name ?? "—", date: dateTimeIst(new Date(), locale) })}</p>
              <div>
                <SubmitButton className="btn btn-primary" style={{ minHeight: 44 }} disabled={wrong.length > 0}>
                  {t("quizzes.approve.button", { n: next })}
                </SubmitButton>
              </div>
            </div>
          </ActionForm>
        </section>

        {history.length ? (
          <section className="card" style={CARD} data-tour="approve-history">
            <h2 style={H2}>{t("quizzes.approve.history")}</h2>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {history.map((v) => (
                <li key={v.versionNo}>
                  {t("quizzes.approve.version", { n: v.versionNo, date: dateTimeIst(v.at, locale), name: v.by ?? "—" })}
                  {v.note ? <div style={NOTE}>{v.note}</div> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
