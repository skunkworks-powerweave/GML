// /admin/certifications/[id]/revoke -- revoke one certification, with a reason
// (spec 172 RT-15, BD-4). Reached from the Revoke link beside a certification in
// /admin/data/certifications. The form posts to ./actions.ts, which revokes it
// and audits `certification.revoked` in one transaction and comes back here
// with ?done= or ?error= (fixed codes, listed below, never text). What the
// database then does to the programme roles and session duties that rest on the
// certification is said before the administrator confirms.

import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@gml/db";
import { CERTIFICATION_KINDS, certifications, programmeStaff, sessionStaff, teachers, users } from "@gml/db/schema";
import { toIstDate } from "@/admin/dates";
import { requireRole } from "@/lib/guards";
import { uuidOrNotFound } from "@/lib/ids";
import { revokeCertificationAction } from "./actions";
import { tabName } from "@/lib/tab-name";

export const generateMetadata = tabName("revoke");

export const dynamic = "force-dynamic";

const DONE = ["revoked"];
const ERRORS = ["reason", "alreadyRevoked", "notFound", "failed"];

const labelText: React.CSSProperties = {
  fontSize: 11,
  color: "var(--ink-2)",
  fontWeight: 500,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
};
const field: React.CSSProperties = {
  padding: "8px 10px",
  border: "1px solid var(--line-2)",
  borderRadius: "var(--r-2, 8px)",
  background: "var(--card-hi)",
  fontSize: 13,
  width: "100%",
};

export default async function RevokeCertificationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ done?: string | string[]; error?: string | string[] }>;
}) {
  await requireRole(["programme_admin", "super_admin"]);
  const id = uuidOrNotFound((await params).id);
  const sp = await searchParams;
  const t = await getTranslations("admin.certificationRevoke");

  const [cert] = await db
    .select({
      kind: certifications.kind,
      certifiedOn: certifications.certifiedOn,
      validUntil: certifications.validUntil,
      revokedAt: certifications.revokedAt,
      revokeReason: certifications.revokeReason,
      holderName: users.name,
      holderEmail: users.email,
      teacherName: teachers.fullName,
    })
    .from(certifications)
    .innerJoin(users, eq(users.id, certifications.userId))
    .leftJoin(teachers, eq(teachers.id, certifications.teacherId))
    .where(eq(certifications.id, id))
    .limit(1);
  if (!cert) notFound();

  // What revoking would end: the live roles on it, and those people's duties from today on.
  const roles = await db
    .select({ id: programmeStaff.id })
    .from(programmeStaff)
    .where(and(eq(programmeStaff.certificationId, id), isNull(programmeStaff.revokedAt)));
  const [duties] = roles.length
    ? await db
        .select({ n: count() })
        .from(sessionStaff)
        .where(
          and(
            inArray(sessionStaff.programmeStaffId, roles.map((r) => r.id)),
            isNull(sessionStaff.removedAt),
            sql`public.session_day(${sessionStaff.rttSessionId}) >= public.ist_today()`,
          ),
        )
    : [{ n: 0 }];

  // ?done= and ?error= are looked up in fixed lists: nothing from the URL is shown.
  const done = typeof sp.done === "string" && DONE.includes(sp.done) ? sp.done : null;
  const error = typeof sp.error === "string" && ERRORS.includes(sp.error) ? sp.error : null;
  const holder = cert.holderName ? `${cert.holderName} <${cert.holderEmail}>` : cert.holderEmail;
  const kind = (CERTIFICATION_KINDS as readonly string[]).includes(cert.kind) ? t(`kind.${cert.kind}`) : cert.kind;

  return (
    <div style={{ padding: "24px 28px", maxWidth: 760, display: "grid", gap: 16 }}>
      <header>
        <div className="label">{t("eyebrow")}</div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26, marginTop: 4 }}>{holder}</h1>
        <p style={{ fontSize: 13, color: "var(--ink-3)", marginTop: 6, lineHeight: 1.5 }}>
          {t("summary", {
            kind,
            certifiedOn: cert.certifiedOn,
            teacher: cert.teacherName ?? "—",
            validUntil: cert.validUntil ?? "—",
          })}
        </p>
        <p style={{ fontSize: 12, marginTop: 6 }}>
          <Link href="/admin/data/certifications" style={{ color: "var(--indigo)" }}>
            {t("dataTable")}
          </Link>
        </p>
      </header>

      {error ? (
        <p role="alert" style={{ color: "var(--danger, #b91c1c)", fontSize: 13 }}>
          {t(`errors.${error}`)}
        </p>
      ) : done ? (
        <p role="status" style={{ color: "var(--ok-ink, #047857)", fontSize: 13 }}>
          {t(`done.${done}`)}
        </p>
      ) : null}

      {cert.revokedAt ? (
        <section className="card card-hi" style={{ padding: 14 }}>
          <h2 style={{ fontWeight: 600, fontSize: 14 }}>{t("revokedTitle")}</h2>
          <p style={{ fontSize: 13, marginTop: 6 }}>
            {t("revokedOn", { date: toIstDate(cert.revokedAt), reason: cert.revokeReason ?? "—" })}
          </p>
        </section>
      ) : (
        <section className="card card-hi" style={{ padding: 14 }}>
          <h2 style={{ fontWeight: 600, fontSize: 14 }}>{t("title")}</h2>
          <p style={{ fontSize: 12, color: "var(--ink-3)", margin: "4px 0 12px" }}>
            {t("effects", { roles: roles.length, duties: duties?.n ?? 0 })}
          </p>
          <form data-tour="certification-revoke" action={revokeCertificationAction} style={{ display: "grid", gap: 12 }}>
            <input type="hidden" name="certificationId" value={id} />
            <label style={{ display: "grid", gap: 4 }}>
              <span style={labelText}>{t("reason")}</span>
              <textarea name="reason" required maxLength={240} rows={3} style={field} />
              <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{t("reasonHelp")}</span>
            </label>
            <div>
              <button type="submit" className="btn btn-sm">
                {t("submit")}
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
