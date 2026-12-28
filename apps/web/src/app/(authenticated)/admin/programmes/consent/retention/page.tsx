// /admin/programmes/consent/retention — when each original consent form is
// due for deletion (spec 172, AP-G): the dry run. Counts by state, then every
// original still stored, due first, with when her participation ended and the
// date after which the original goes (lib/consent-retention.ts).
//
// With the legal gate off (CONSENT_ORIGINAL_DELETION unset, as shipped) it is a
// report and nothing else, for everyone. With the gate on, a super admin also
// gets one form that sends the due rows shown, at most 100, with a
// confirmation. Programme admins read it. Viewing is not audited: names and
// dates, no form contents, as on the consent queue.

import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { SubmitButton } from "@/components/SubmitButton";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { consentRetention, DELETION_BATCH_MAX, originalDeletionEnabled, type RetentionState } from "@/lib/consent-retention";
import { requireRole } from "@/lib/guards";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { todayInProgramme } from "@/lib/teaching/records";
import { deleteOriginalsAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("admin"))("consent.retention.metaTitle") };
}

const ERRORS = new Set(["gate_closed", "confirm", "forbidden", "none"]);
const STATES: readonly RetentionState[] = ["due", "not_yet", "participating", "never_enrolled"];
/** RetentionState → its key under consent.retention.state and .counts. */
const KEY: Record<RetentionState, string> = { due: "due", not_yet: "notYet", participating: "participating", never_enrolled: "neverEnrolled" };

export default async function ConsentRetentionPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const sp = await searchParams;
  const t = await getTranslations("admin");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const day = (iso: string) => new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE });

  const rows = await consentRetention(db, todayInProgramme());
  const count = (s: RetentionState) => rows.filter((r) => r.state === s).length;
  const gateOn = originalDeletionEnabled();
  const deletable = gateOn && session.user.role === "super_admin" ? rows.filter((r) => r.state === "due").slice(0, DELETION_BATCH_MAX) : [];
  const done = sp.done === "deleted" ? sp.done : null;
  const error = sp.error && ERRORS.has(sp.error) ? sp.error : null;

  return (
    <div>
      <div className="page-header">
        <Link href="/admin/programmes/consent" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>{t("consent.title")}</Link>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("consent.retention.title")}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("consent.retention.intro")}</p>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        <p data-retention-gate={gateOn ? "on" : "off"} style={{ margin: 0, fontSize: 13 }}>
          {t(gateOn ? "consent.retention.gateOn" : "consent.retention.gateOff")}
        </p>
        {done ? <p role="status" style={{ margin: 0, fontSize: 12, color: "var(--lichen)" }}>{t(`consent.retention.done.${done}`)}</p> : null}
        {error ? <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--rust)" }}>{t(`consent.retention.error.${error}`)}</p> : null}
        <section data-tour="retention-summary" className="card card-hi" style={{ padding: "12px 14px", display: "grid", gap: 6 }}>
          <h2 style={{ fontWeight: 600, fontSize: 13, margin: 0 }}>{t("consent.retention.summary", { due: count("due") })}</h2>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: "var(--ink-2)" }}>
            {STATES.map((s) => (
              <li key={s} data-retention-count={s}>{t(`consent.retention.counts.${KEY[s]}`, { count: count(s) })}</li>
            ))}
          </ul>
        </section>
        {rows.length ? (
          <div data-tour="retention-table" className="card" style={{ overflowX: "auto" }} tabIndex={0}>
            <table className="t">
              <thead>
                <tr>
                  <th>{t("consent.retention.columns.participant")}</th>
                  <th>{t("consent.retention.columns.programme")}</th>
                  <th>{t("consent.retention.columns.status")}</th>
                  <th>{t("consent.retention.columns.ended")}</th>
                  <th>{t("consent.retention.columns.deleteAfter")}</th>
                  <th>{t("consent.retention.columns.state")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.consentId} data-consent-id={r.consentId} data-state={r.state}>
                    <td>{r.participant}</td>
                    <td>{r.programme ?? t("consent.general")}</td>
                    <td>{t(`consent.status.${r.status}`)}</td>
                    <td>{r.endedOn ? day(r.endedOn) : null}</td>
                    <td>{r.deleteAfter ? day(r.deleteAfter) : null}</td>
                    <td>
                      {r.state === "not_yet" && r.deleteAfter
                        ? t("consent.retention.state.notYet", { date: day(r.deleteAfter) })
                        : t(`consent.retention.state.${KEY[r.state]}`)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {deletable.length ? (
          <form data-tour="retention-delete" action={deleteOriginalsAction} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            {deletable.map((r) => (
              <input key={r.consentId} type="hidden" name="consentId" value={r.consentId} />
            ))}
            <label style={{ fontSize: 12, display: "inline-flex", gap: 4, alignItems: "center" }}>
              <input type="checkbox" name="confirm" value="yes" required />
              {t("consent.retention.confirm")}
            </label>
            <SubmitButton action="originalsDelete" className="btn btn-sm">{t("consent.retention.delete", { count: deletable.length })}</SubmitButton>
          </form>
        ) : null}
      </div>
    </div>
  );
}
