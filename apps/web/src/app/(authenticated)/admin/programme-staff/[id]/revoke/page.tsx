// /admin/programme-staff/[id]/revoke -- end one programme role now, with a
// reason (spec 172, RT-16). Reached from the Revoke link beside a live role in
// /admin/data/programme-staff. Says first how many session duties from today on
// the database will remove; ./actions.ts revokes and audits in one transaction.

import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import { db } from "@gml/db";
import { cohorts, programmeStaff, programmes, sessionStaff, users } from "@gml/db/schema";
import { toIstDate } from "@/admin/dates";
import { requireRole } from "@/lib/guards";
import { uuidOrNotFound } from "@/lib/ids";
import { revokeProgrammeRoleAction } from "./actions";
import { tabName } from "@/lib/tab-name";

export const generateMetadata = tabName("revoke");

export const dynamic = "force-dynamic";

const DONE = ["revoked"];
const ERRORS = ["reason", "alreadyRevoked", "notFound", "failed"];

export default async function RevokeProgrammeRolePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ done?: string | string[]; error?: string | string[] }>;
}) {
  await requireRole(["programme_admin", "super_admin"]);
  const id = uuidOrNotFound((await params).id);
  const sp = await searchParams;
  const t = await getTranslations("admin.programmeStaffRevoke");
  const tRole = await getTranslations("repo.teacher.staffRole");

  const [role] = await db
    .select({
      staffRole: programmeStaff.staffRole,
      validFrom: programmeStaff.validFrom,
      validTo: programmeStaff.validTo,
      revokedAt: programmeStaff.revokedAt,
      revokeReason: programmeStaff.revokeReason,
      name: users.name,
      email: users.email,
      programme: programmes.name,
      cohort: cohorts.label,
    })
    .from(programmeStaff)
    .innerJoin(users, eq(users.id, programmeStaff.userId))
    .innerJoin(programmes, eq(programmes.id, programmeStaff.programmeId))
    .leftJoin(cohorts, eq(cohorts.id, programmeStaff.cohortId))
    .where(eq(programmeStaff.id, id))
    .limit(1);
  if (!role) notFound();
  const [duties] = await db
    .select({ n: count() })
    .from(sessionStaff)
    .where(
      and(
        eq(sessionStaff.programmeStaffId, id),
        isNull(sessionStaff.removedAt),
        sql`public.session_day(${sessionStaff.rttSessionId}) >= public.ist_today()`,
      ),
    );

  // ?done= and ?error= are looked up in fixed lists: nothing from the URL is shown.
  const done = typeof sp.done === "string" && DONE.includes(sp.done) ? sp.done : null;
  const error = typeof sp.error === "string" && ERRORS.includes(sp.error) ? sp.error : null;
  const holder = role.name ? `${role.name} <${role.email}>` : role.email;

  return (
    <div style={{ padding: "24px 28px", maxWidth: 760, display: "grid", gap: 16 }}>
      <header>
        <div className="label">{t("eyebrow")}</div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26, marginTop: 4 }}>{holder}</h1>
        <p style={{ fontSize: 13, color: "var(--ink-3)", marginTop: 6 }}>
          {t("summary", {
            role: tRole.has(role.staffRole) ? tRole(role.staffRole) : role.staffRole,
            programme: role.cohort ? `${role.programme} · ${role.cohort}` : role.programme,
            validFrom: role.validFrom,
            validTo: role.validTo ?? "—",
          })}
        </p>
        <p style={{ fontSize: 12, marginTop: 6 }}>
          <Link href="/admin/data/programme-staff" style={{ color: "var(--indigo)" }}>{t("dataTable")}</Link>
        </p>
      </header>
      {error ? (
        <p role="alert" style={{ color: "var(--danger, #b91c1c)", fontSize: 13 }}>{t(`errors.${error}`)}</p>
      ) : done ? (
        <p role="status" style={{ color: "var(--ok-ink, #047857)", fontSize: 13 }}>{t(`done.${done}`)}</p>
      ) : null}
      {role.revokedAt ? (
        <section className="card card-hi" style={{ padding: 14 }}>
          <h2 style={{ fontWeight: 600, fontSize: 14 }}>{t("revokedTitle")}</h2>
          <p style={{ fontSize: 13, marginTop: 6 }}>{t("revokedOn", { date: toIstDate(role.revokedAt), reason: role.revokeReason ?? "—" })}</p>
        </section>
      ) : (
        <section className="card card-hi" style={{ padding: 14 }}>
          <h2 style={{ fontWeight: 600, fontSize: 14 }}>{t("title")}</h2>
          <p style={{ fontSize: 12, color: "var(--ink-3)", margin: "4px 0 12px" }}>{t("effects", { duties: duties?.n ?? 0 })}</p>
          <form data-tour="role-revoke" action={revokeProgrammeRoleAction} style={{ display: "grid", gap: 12 }}>
            <input type="hidden" name="programmeStaffId" value={id} />
            <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
              {t("reason")}
              <textarea name="reason" required maxLength={240} rows={3} style={{ padding: "8px 10px", fontSize: 13 }} />
            </label>
            <div>
              <button type="submit" className="btn btn-sm">{t("submit")}</button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
