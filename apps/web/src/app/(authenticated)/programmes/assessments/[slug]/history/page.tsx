// /programmes/assessments/[slug]/history: her attempts at a programme quiz (spec 174, D9).

import HistoryPage, { generateMetadata } from "../../../../quizzes/[slug]/history/page";

export const dynamic = "force-dynamic";
export { generateMetadata };

export default function AssessmentHistoryPage(props: { params: Promise<{ slug: string }>; searchParams?: Promise<{ error?: string }> }) {
  return HistoryPage({ ...props, assessment: true });
}
