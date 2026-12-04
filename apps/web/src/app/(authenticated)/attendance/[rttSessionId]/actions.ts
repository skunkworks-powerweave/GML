"use server";

// Save the attendance marks taken of teachers at one RTT session.
//
// The page's form posts one radio group per teacher (status:<teacherId> =
// present / late / absent / excused) and one of two buttons: Save, or Mark
// all present, which also marks everyone left unmarked present. A webinar's
// sheet adds minutes:<enrolmentId>, whole minutes or empty for none. Who may, and
// what is written, is decided here, not by the form: GML administrators only
// (spec 172, AP-D; a trainer or an assistant reads the sheet, never saves it),
// teachers on the session's roster only, and each changed mark stamped with who
// took it and when (lib/rtt/attendance.ts markAttendance). The marks and their
// audit row commit together. The sheet's form posts here (./sheet-form.tsx,
// through useActionState), so it works with no client JavaScript on a slow
// link. A save redirects, saying how many marks changed; a refusal writes
// nothing and returns why, naming each row at fault, with every mark and
// minutes box as posted, so the sheet comes back as typed (UAT TR-D3).

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { ADMIN_ROLES } from "@gml/shared/auth/roles";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { recordAuditTx } from "@/lib/audit";
import { requireRole } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import { isAttendanceStatus, markAttendance } from "@/lib/rtt/attendance";
import { cohortRoster, cohortSession, markCohortAttendance } from "@/lib/training/attendance";
import type { AttendanceStatus } from "@/lib/rtt/progress";
import type { Db } from "@/lib/visibility";

const FIELD = "status:";
const MINUTES_FIELD = "minutes:";

/** A refused save: why, in her language, and each mark and minutes box as posted (field name to value). */
export type SheetState = { message: string; fields: Record<string, string> } | undefined;

export async function saveAttendanceAction(_prev: SheetState, formData: FormData): Promise<SheetState> {
  // Before anything of the post is read: anyone else, staffed or not, gets /forbidden.
  const session = await requireRole([...ADMIN_ROLES]);
  const sessionId = formData.get("rttSessionId");
  if (!isUuid(sessionId)) notFound();
  const back = `/attendance/${sessionId}`;
  const fields: Record<string, string> = {};
  for (const [key, value] of formData) if (typeof value === "string" && (key.startsWith(FIELD) || key.startsWith(MINUTES_FIELD))) fields[key] = value;
  const t = await getTranslations("rtt");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const refuse = (error: string, names: string[] = []): SheetState => ({
    message: t(`marking.error.${error}`, { names: new Intl.ListFormat(intl, { type: "conjunction" }).format(names) }),
    fields,
  });

  const marks = new Map<string, AttendanceStatus>();
  const minutes = new Map<string, number | null>();
  for (const [key, value] of formData.entries()) {
    if (key.startsWith(MINUTES_FIELD)) {
      // Whole minutes or nothing; how many is checked against the session (markCohortAttendance).
      const text = typeof value === "string" ? value.trim() : null;
      if (text === null || !isUuid(key.slice(MINUTES_FIELD.length)) || !/^\d{0,4}$/.test(text)) return refuse("invalid");
      minutes.set(key.slice(MINUTES_FIELD.length), text === "" ? null : Number(text));
      continue;
    }
    if (!key.startsWith(FIELD)) continue;
    // A teacher (an RTT session) or an enrolment (a cohort's session).
    const who = key.slice(FIELD.length);
    // The form offers these values only: anything else is a crafted post.
    if (!isUuid(who) || !isAttendanceStatus(value)) return refuse("invalid");
    marks.set(who, value);
  }
  const allPresent = formData.get("intent") === "all_present";

  // Nobody marks herself, an admin included: her own row is off her roster (lib/rtt/attendance.ts sessionRoster).
  // The rtt-attendance data table stays the admin's way to correct any row, her own too.
  const input = { sessionId, marks, minutes, fillPresent: allPresent, actorId: session.user.id, exceptUserId: session.user.id };
  const result = await db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const r = (await cohortSession(t, sessionId)) ? await markCohortAttendance(t, input) : await markAttendance(t, input);
    if (r.ok && r.changed > 0) {
      await recordAuditTx(tx, {
        action: "rtt.attendance.marked",
        entityType: "rtt_session",
        entityId: sessionId,
        userId: session.user.id,
        metadata: { changed: r.changed, counts: r.counts, allPresent, changes: r.changes },
      });
    }
    return r;
  });
  // After the transaction: notFound() and redirect() throw.
  if (!result.ok) {
    if (result.error === "not_found") notFound();
    if (result.error !== "minutes_not_attended") return refuse(result.error);
    // Named as her sheet names them (./page.tsx); an id on no row of it names nobody.
    const cohort = await cohortSession(db, sessionId);
    const roster = cohort ? await cohortRoster(db, cohort, "admin", session.user.id) : [];
    const names = roster.flatMap((r) => (result.rows.includes(r.enrolmentId) && r.who.name ? [r.who.name.en] : []));
    return names.length ? refuse(result.error, names) : refuse("invalid");
  }

  revalidatePath(back);
  revalidatePath("/attendance");
  redirect(`${back}?saved=${result.changed}`);
}
