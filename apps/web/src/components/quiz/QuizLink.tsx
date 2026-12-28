// A link of the quiz pages: the pages of a programme quiz link within
// /programmes/assessments, which is where its people can go (lib/quizzes/address.ts).

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { quizAddress } from "@/lib/quizzes/address";

type Props = {
  quiz: { programmeId: string | null };
  href: string;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  tabIndex?: number;
  "aria-label"?: string;
  "aria-hidden"?: "true";
  "data-testid"?: string;
};

export function QuizLink({ quiz, href, ...rest }: Props) {
  return <Link {...rest} href={quizAddress(quiz, href)} />;
}
