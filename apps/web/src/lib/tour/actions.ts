"use server";

// What the Help panel asks for: this page's tour, what else it may offer, and
// where a tester's feedback goes.

import { createHash } from "node:crypto";
import { z } from "zod";
import { getLocale } from "next-intl/server";
import { db } from "@gml/db";
import { auth } from "@/auth";
import { rateLimit } from "@/lib/rate-limit";
import { saveFeedback, feedbackOn, FEEDBACK_KINDS } from "@/lib/uat/feedback";
import { guideList, type GuideKey } from "@/lib/uat/guides";
import { enrolmentStatuses } from "@/lib/workbook/access";
import { reviewingCohorts } from "@/lib/workbook/review";
import { tourForPath } from "./registry";

/** Names a person's saved tour progress on a shared device without naming them. */
const ownerKey = (userId: string, role: string) => createHash("sha256").update(`${userId}:${role}`).digest("hex").slice(0, 16);

export type PageTourData = { id: string; v: number; steps: Array<{ target: string; title: string; body: string }> };

export async function pageTour(pathname: string): Promise<PageTourData | null> {
  const session = await auth();
  if (!session?.user?.id || typeof pathname !== "string" || pathname.length > 300) return null;
  const tour = tourForPath(pathname);
  const role = session.user.role;
  if (!tour || (tour.roles && !tour.roles.includes(role))) return null;
  const locale = await getLocale();
  const lang = locale === "hi" || locale === "bo" ? locale : "en";
  const steps = tour.steps
    .filter((s) => !s.roles || s.roles.includes(role))
    .map((s) => ({ target: s.target, title: s[lang][0], body: s[lang][1] }));
  return steps.length ? { id: tour.id, v: tour.v ?? 1, steps } : null;
}

export async function helpConfig(): Promise<{ owner: string; feedback: boolean; guides: GuideKey[] } | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  const [trainer, participant] = await Promise.all([
    reviewingCohorts(db as never, session.user.id).then((c) => c.length > 0, () => false),
    enrolmentStatuses(db, session.user.id).then((s) => s.length > 0, () => false),
  ]);
  return { owner: ownerKey(session.user.id, session.user.role), feedback: feedbackOn(), guides: guideList(session.user.role, { trainer, participant }) };
}

const Feedback = z.object({
  kind: z.enum(FEEDBACK_KINDS),
  comment: z.string().trim().max(1000),
  testId: z.string().trim().max(12).regex(/^[0-9A-Za-z.\- ]*$/),
  pathname: z.string().max(300),
  device: z.enum(["phone", "tablet", "computer"]),
});

export async function sendUatFeedback(input: z.input<typeof Feedback>): Promise<{ ok: boolean }> {
  const session = await auth();
  if (!session?.user?.id || !feedbackOn()) return { ok: false };
  const parsed = Feedback.safeParse(input);
  if (!parsed.success) return { ok: false };
  const limited = await rateLimit({ bucket: "uat-feedback", id: session.user.id, limit: 20, windowMs: 60 * 60_000 });
  if (!limited.ok) return { ok: false };
  const { pathname, ...rest } = parsed.data;
  // The screen's route, never the address itself: an address carries record ids.
  const screen = tourForPath(pathname)?.route ?? `/${pathname.split("/")[1] ?? ""}`.replace(/[^a-z0-9/_-]/gi, "").slice(0, 40);
  await saveFeedback({ ...rest, screen, role: session.user.role, account: session.user.email ?? session.user.id });
  return { ok: true };
}
