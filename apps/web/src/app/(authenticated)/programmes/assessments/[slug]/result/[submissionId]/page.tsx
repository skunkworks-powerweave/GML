// /programmes/assessments/[slug]/result/[submissionId]: one result of a programme quiz (spec 174, D9).

import ResultPage, { generateMetadata } from "../../../../../quizzes/[slug]/result/[submissionId]/page";

export const dynamic = "force-dynamic";
export { generateMetadata };

export default function AssessmentResultPage(props: { params: Promise<{ slug: string; submissionId: string }> }) {
  return ResultPage({ ...props, assessment: true });
}
