"use server";

// Link a login to an ASCEND participant's profile (spec 172, AS-06). A
// compare-and-set, as admin/users/link.ts is for teachers: the claim is
// `WHERE user_id IS NULL`, so a participant linked a moment ago by another
// administrator (or in another tab) is not re-pointed. The login is checked
// again here, never taken from the page's list: it must exist, be active and
// not deleted, and be a member's or a teacher's (an admin's, an observer's or
// a mentor's is refused). The link and its audit row commit together; the
// unique index ascend_participants_user_uq stops one login holding two
// profiles. The result goes back as a fixed code (?done= / ?error=), never as
// text from the URL. Linking lets a login into ASCEND, so it is a super admin's
// (spec 175, D2).
//
// And the one-time code of that login (spec 175): lib/ascend/sign-in-codes.ts
// decides who may, and the code is in this action's answer and nowhere else.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { getLocale } from "next-intl/server";
import { db } from "@gml/db";
import { ascendParticipants, users } from "@gml/db/schema";
import { ASCEND_LOGIN_ROLES } from "@/admin/entities/ascend-participants";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { cancelCode, issueCode, type IssueError } from "@/lib/ascend/sign-in-codes";
import { onlySuperAdmin } from "@/lib/ascend/super-admin-only";
import { giveUsername } from "@/lib/ascend/username";
import { recordAuditTx } from "@/lib/audit";
import { requireRole } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";

export async function linkLoginAction(formData: FormData): Promise<void> {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const participantId = formData.get("participantId");
  if (!isUuid(participantId)) redirect("/admin/programmes");
  const page = `/admin/programmes/participants/${participantId}`;
  if (!(await onlySuperAdmin(session.user, "participant_login", participantId))) redirect(`${page}?error=super_admin_only`);
  const userId = formData.get("userId");
  if (!isUuid(userId)) redirect(`${page}?error=invalid`);

  let outcome: string;
  try {
    outcome = await db.transaction(async (tx) => {
      // FOR SHARE: a role change or deactivation waits for this commit, so what is checked here holds.
      const [login] = await tx
        .select({ role: users.role, active: users.active, deletedAt: users.deletedAt })
        .from(users)
        .where(eq(users.id, userId))
        .for("share");
      if (!login || !login.active || login.deletedAt || !ASCEND_LOGIN_ROLES.includes(login.role)) return "error=bad_login";
      const claimed = await tx
        .update(ascendParticipants)
        .set({ userId, updatedAt: new Date() })
        .where(and(eq(ascendParticipants.id, participantId), isNull(ascendParticipants.userId)))
        .returning({ id: ascendParticipants.id });
      if (!claimed.length) {
        const [exists] = await tx.select({ id: ascendParticipants.id }).from(ascendParticipants).where(eq(ascendParticipants.id, participantId));
        // A participant who is gone: the page answers 404.
        return exists ? "error=already_linked" : "error=not_found";
      }
      await recordAuditTx(tx, {
        action: "ascend_participant.login_linked",
        entityType: "ascend_participant",
        entityId: participantId,
        userId: session.user.id,
        metadata: { linkedUserId: userId },
      });
      await giveUsername(tx, participantId);
      return "done=linked";
    });
  } catch (err) {
    if ((err as { constraint?: string } | null)?.constraint === "ascend_participants_user_uq") {
      outcome = "error=login_taken";
    } else {
      console.error("[ascend_participant] linking a login failed", err);
      outcome = "error=failed";
    }
  }
  revalidatePath(page);
  redirect(`${page}?${outcome}`);
}

export type SignInCodeState = {
  given?: { username: string; code: string; until: string };
  cancelled?: true;
  error?: IssueError | "none";
};

/** Give a first code, renew the sign-in, or cancel the open code: `what` says which. */
export async function signInCodeAction(_prev: SignInCodeState, formData: FormData): Promise<SignInCodeState> {
  const { user } = await requireRole(["programme_admin", "super_admin"]);
  const participantId = formData.get("participantId");
  if (!isUuid(participantId)) return { error: "no_login" };
  const what = formData.get("what");
  let state: SignInCodeState;
  if (what === "cancel") {
    const r = await cancelCode(user, participantId);
    state = r === "cancelled" ? { cancelled: true } : { error: r };
  } else {
    const r = await issueCode(user, participantId, what === "renewal" ? "renewal" : "first");
    if (r.ok) {
      const { expiresAt, ...given } = r.issued;
      const intl = INTL_LOCALE[(await getLocale()) as Locale];
      state = { given: { ...given, until: expiresAt.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE }) } };
    } else state = { error: r.error };
  }
  revalidatePath(`/admin/programmes/participants/${participantId}`);
  return state;
}
