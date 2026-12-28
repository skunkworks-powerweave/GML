// /quizzes/[slug] — multiple-choice quiz runner.
// Revives spec 079 (dropped in Phase 8) per the Workflow Run 10 frontend-parity
// audit. Server component loads the quiz, then hands its questions to the
// <QuizRunner> client component. Submit handler is a Server Action that has the
// attempt graded and kept as a `quiz_submissions` row, audits `quiz.submit`, and
// redirects to /quizzes/[slug]/result/[submissionId]. What starting and
// submitting check and record is in lib/quizzes/, which the phone app's routes
// run too. A programme quiz is served under /programmes/assessments/[slug],
// which draws this page (spec 174).
//
// JSX prototype reference: LMS GML Frontend/forms.jsx::QuizRunner (lines 157-266).

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { quizzes } from "@gml/db/schema";
import { auth } from "@/auth";
import { recordAudit } from "@/lib/audit";
import { getDeviceType } from "@/lib/device";
import { QuizRunner } from "@/components/quiz/QuizRunner";
import { MobileQuizRunner } from "@/components/quiz/MobileQuizRunner";
import { PracticeRunner } from "@/components/quiz/PracticeRunner";
import { QuizLink } from "@/components/quiz/QuizLink";
import { quizAddress } from "@/lib/quizzes/address";
import { startAttempt } from "@/lib/quizzes/start";
import { quizShownTo } from "@/lib/quizzes/scope";
import { submitAttempt } from "@/lib/quizzes/submit";
import { placeQuiz } from "./place";
import { checkPracticeAnswer } from "./practice-action";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("rtt");
  return { title: t("quiz.metaTitle") };
}

/**
 * The audit row for an attempt closed because its time ran out, by either
 * path. entity_type is the table's name, as quiz.created and
 * quiz.schema.update write it; this row said 'quiz', so an export filtered
 * by entity type found one set or the other, never both (W3-23).
 */
function auditExpired(quiz: { id: string; timeLimitSeconds: number | null }, slug: string): void {
  void recordAudit({
    action: "quiz.attempt.expired",
    entityType: "quizzes",
    entityId: quiz.id,
    metadata: { quizSlug: slug, limitSeconds: quiz.timeLimitSeconds },
  });
}

// ---------------------------------------------------------------------------
// Server action — wired into <QuizRunner> via the `submitAction` prop.
// Computes percentage-correct, inserts the submission, fires audit, redirects.
// ---------------------------------------------------------------------------

export async function submitQuizAttempt(
  slug: string,
  // The attempt the runner was rendered for (quiz_attempts.id). See the
  // transaction in lib/quizzes/submit.ts for why a submit names it.
  attemptId: string,
  answers: Array<{ questionId: string; selectedIndex: number | null }>,
): Promise<void> {
  "use server";

  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  // Load the quiz by slug. Whether this learner may still submit it, the
  // scoring and the one transaction that records it: lib/quizzes/submit.ts.
  const [quiz] = await db
    .select()
    .from(quizzes)
    .where(eq(quizzes.slug, slug))
    .limit(1);
  const result = await submitAttempt(db, { id: userId, role: session.user.role }, quiz, attemptId, answers);
  // Where a login is sent is told by what it may open, not by the quiz: a stranger is not to learn that it exists.
  if (!quiz || result.kind === "gone") {
    redirect(`${session.user.role === "member" ? "/programmes/assessments" : "/quizzes"}/${slug}?error=not_found`);
  }
  // A programme quiz's people are kept within /programmes/assessments.
  const to = (path: string) => quizAddress(quiz, path);
  // Made into a practice quiz while she was answering: nothing is stored, and its page starts it as practice.
  if (result.kind === "practice") redirect(to(`/quizzes/${slug}`));

  // Refusals land on the history page, NOT back on the runner. Rendering the
  // runner opens a fresh attempt with the full limit, and after a time_expired
  // the still-mounted runner submitted the same answers into it on its next
  // tick -- scored. The history page says why, shows past scores, and starts
  // nothing until the learner chooses "Take quiz again".
  if (result.kind === "time_expired") auditExpired(quiz, slug);
  if (result.kind !== "submitted") redirect(to(`/quizzes/${slug}/history?error=${result.kind}`));
  const { submissionId, score, passed, questionCount, answeredCount } = result;

  void recordAudit({
    action: "quiz.submit",
    entityType: "quiz_submission",
    entityId: submissionId,
    metadata: {
      quizSlug: slug,
      score,
      passed,
      questionCount,
      // Spec 146 — emit `answeredCount` so the audit trail can
      // distinguish "answered X / N correctly" from "skipped N - X".
      answeredCount,
    },
  });

  redirect(to(`/quizzes/${slug}/result/${submissionId}`));
}

// ---------------------------------------------------------------------------
// Page.
// ---------------------------------------------------------------------------

export default async function QuizRunnerPage({
  params,
  searchParams,
  assessment = false,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ error?: string }>;
  /** Drawn for /programmes/assessments/[slug]. */
  assessment?: boolean;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const { slug } = await params;
  const t = await getTranslations("rtt");

  const [quiz] = await db
    .select()
    .from(quizzes)
    .where(eq(quizzes.slug, slug))
    .limit(1);

  const actor = { id: session.user.id, role: session.user.role };
  // submitQuizAttempt sends a learner here with ?error=not_found when the
  // quiz was switched off (or removed), or is no longer hers, while she was
  // answering it. This check used to run last, and lost her answers to a bare
  // "page not found". Say what happened; serve nothing else. It is drawn the
  // same for a quiz that was never there and for one that is not hers.
  const lost = (await searchParams)?.error === "not_found";
  if (lost && !(quiz?.active && (quiz.programmeId || !assessment) && (await quizShownTo(db, actor, quiz)))) {
    return (
      <main>
        <p
          role="alert"
          data-testid="quiz-error"
          style={{
            margin: "12px 16px 0",
            padding: "10px 12px",
            border: "1px solid var(--saffron)",
            background: "var(--saffron-soft)",
            borderRadius: "var(--r-2, 8px)",
            fontSize: 13,
            lineHeight: 1.5,
          }}
        >
          {t("quiz.gone")}
        </p>
        <div className="page-header">
          <Link href={assessment ? "/programmes/assessments" : "/dashboard"} className="btn btn-sm" style={{ textDecoration: "none" }}>
            {t(assessment ? "quiz.backAssessments" : "quiz.backDashboard")}
          </Link>
        </div>
      </main>
    );
  }
  if (quiz && (quiz.programmeId || assessment)) {
    const access = await placeQuiz(actor, quiz, assessment, `/quizzes/${slug}`);
    // Completed: her results only.
    if (access === "results") redirect(quizAddress(quiz, `/quizzes/${slug}/history`));
  }

  // Whether there is anything to show her, the open attempt and the time left
  // on it: lib/quizzes/start.ts.
  const started = await startAttempt(db, actor, quiz);
  if (!quiz || started.kind === "gone") notFound();

  // No tries or no time left: no runner; the history page says why.
  if (started.kind === "time_expired" && started.closedNow) auditExpired(quiz, slug);
  if (started.kind === "practice") {
    return (
      <main data-tour="quiz-runner">
        <div className="page-header" style={{ paddingBottom: 0 }}>
          <QuizLink quiz={quiz} href="/dashboard" className="btn btn-sm btn-ghost" style={{ marginBottom: 6, textDecoration: "none" }}>
            {t(quiz.programmeId ? "quiz.backAssessments" : "quiz.backDashboard")}
          </QuizLink>
        </div>
        <PracticeRunner slug={slug} title={quiz.title} versionId={started.versionId} questions={started.questions} checkAction={checkPracticeAnswer} />
      </main>
    );
  }
  if (started.kind !== "ready") redirect(quizAddress(quiz, `/quizzes/${slug}/history?error=${started.kind}`));
  const { attempt, questions } = started;

  // Spec 134 — device-aware runner. Mobile gets the full-screen
  // one-question-per-screen layout from mobile-runners.jsx::MobQuiz.
  // Same grading contract (submitQuizAttempt) — drop-in replacement.
  const device = await getDeviceType();

  // Spec 159 — optional per-quiz time-limit. The schema field is NULLABLE
  // and the legacy seed quizzes all carry NULL, so this prop is opt-in
  // and existing learners see no change. When set, the runner renders
  // a countdown banner and auto-submits at 00:00.
  // The countdown the runner renders: seconds REMAINING on the open attempt,
  // not the quiz's full limit (lib/quizzes/start.ts).
  const timeLimitSeconds = started.remainingSeconds;

  // WHERE A REFUSED SUBMIT IS EXPLAINED. This page no longer carries error
  // banners for an active quiz: refused attempts (out of time, no attempts
  // left, already submitted) go to the history page, which explains them
  // without opening a new attempt, and a quiz that has gone is explained by
  // the inactive-quiz branch above. See the redirects in submitQuizAttempt.

  // Keyed by the attempt: a different attempt is a different runner, with
  // fresh selections and a fresh clock. Without the key React kept the old
  // runner's state -- answers and a countdown already at zero -- across a
  // re-render that brought a new attempt.
  const runnerKey = attempt?.id ?? "no-attempt";
  // And the attempt its submit closes (see submitQuizAttempt). None is "",
  // which the action refuses as attempt_closed.
  const attemptId = attempt?.id ?? "";

  if (device === "mobile") {
    return (
      <main data-tour="quiz-runner">
        <MobileQuizRunner
          key={runnerKey}
          slug={slug}
          title={quiz.title}
          questions={questions}
          timeLimitSeconds={timeLimitSeconds}
          attemptId={attemptId}
          userId={session.user.id}
          serverNowMs={attempt?.serverNowMs ?? null}
          submitAction={submitQuizAttempt}
        />
      </main>
    );
  }

  return (
    <main data-tour="quiz-runner">
      <div className="page-header" style={{ paddingBottom: 0 }}>
        <QuizLink
          quiz={quiz}
          href="/dashboard"
          className="btn btn-sm btn-ghost"
          style={{ marginBottom: 6, textDecoration: "none" }}
        >
          {t(quiz.programmeId ? "quiz.backAssessments" : "quiz.backDashboard")}
        </QuizLink>
      </div>
      <QuizRunner
        key={runnerKey}
        slug={slug}
        title={quiz.title}
        questions={questions}
        timeLimitSeconds={timeLimitSeconds}
        attemptId={attemptId}
        userId={session.user.id}
        serverNowMs={attempt?.serverNowMs ?? null}
        submitAction={submitQuizAttempt}
      />
    </main>
  );
}
