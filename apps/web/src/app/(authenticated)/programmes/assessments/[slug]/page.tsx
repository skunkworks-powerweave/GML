// /programmes/assessments/[slug]: the quiz runner for a programme quiz (spec 174, D9).

import RunnerPage, { generateMetadata } from "../../../quizzes/[slug]/page";

export const dynamic = "force-dynamic";
export { generateMetadata };

export default function AssessmentPage(props: { params: Promise<{ slug: string }>; searchParams?: Promise<{ error?: string }> }) {
  return RunnerPage({ ...props, assessment: true });
}
