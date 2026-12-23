"use server";

// Approve the questions as the next version, from the approval screen. What is
// wrong is refused here too; approveQuiz does the rest (lib/quizzes/versions.ts).

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { quizzes } from "@gml/db/schema";
import type { FormState } from "@/app/(authenticated)/admin/grading/_ui/action-form";
import { requireRole } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import { blocking } from "@/lib/quizzes/checks";
import { approveQuiz } from "@/lib/quizzes/versions";
import { problemsNow } from "./problems";

export async function approveQuizAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const t = await getTranslations("adminData");
  const quizId = String(formData.get("quizId") ?? "");
  const [quiz] = isUuid(quizId) ? await db.select().from(quizzes).where(eq(quizzes.id, quizId)).limit(1) : [];
  if (!quiz) return { ok: false, message: t("quizzes.approve.refused.not_found") };
  const practice = formData.get("practice") === "on";
  const wrong = blocking((await problemsNow(quiz, practice)).problems);
  if (wrong.length) return { ok: false, message: wrong.map((p) => t(`client.problems.${p.code}`, { n: p.question ?? 0 })).join(" ") };
  const actor = { id: session!.user!.id, role: session!.user!.role };
  const done = await approveQuiz(db, actor, quiz.id, String(formData.get("note") ?? ""), practice, String(formData.get("seen") ?? ""));
  if (done.kind !== "approved") return { ok: false, message: t(`quizzes.approve.refused.${done.kind}`) };
  revalidatePath(`/admin/quizzes/${quiz.id}`);
  revalidatePath(`/admin/quizzes/${quiz.id}/approve`);
  return { ok: true, message: t(quiz.active ? "quizzes.approve.done" : "quizzes.approve.doneOff", { n: done.versionNo }) };
}
