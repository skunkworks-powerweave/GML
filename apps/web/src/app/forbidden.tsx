import type { Metadata } from "next";
import Forbidden from "./forbidden/page";

export const metadata: Metadata = { robots: { index: false } };

/** What forbidden() renders, with status 403: the same page, in its role-refusal wording. */
export default function ForbiddenStatus() {
  return <Forbidden />;
}
