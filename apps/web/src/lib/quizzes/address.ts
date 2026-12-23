// Where a quiz lives. A programme quiz is under /programmes/assessments,
// because an ASCEND login cannot open /quizzes (proxy.ts); "Back to dashboard"
// there goes to her list of assessments.
export function quizAddress(quiz: { programmeId: string | null }, href: string): string {
  if (!quiz.programmeId) return href;
  return href === "/dashboard" ? "/programmes/assessments" : href.replace(/^\/quizzes\//, "/programmes/assessments/");
}
