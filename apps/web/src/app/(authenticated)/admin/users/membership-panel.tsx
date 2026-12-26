"use client";

// Programme membership of one account, for the Super Admin (MEL M1): where the
// account stands in RTT and ASCEND, and the Yes/No "Is this user an ASCEND
// participant?" form. The server decides everything again (membership-actions.ts);
// this only offers what will be accepted.

import { startTransition, useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { setAscendMembershipAction } from "./membership-actions";
import type { UserActionState } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";

export type PanelSummary = {
  rtt: { teacherId: string | null; enrolmentStatus: string | null };
  ascend: null | {
    participantId: string;
    enrolment: null | { status: string; cohortId: string; cohortLabel: string };
    consent: string;
    baseline: string;
    endline: string;
  };
};
type Props = {
  userId: string;
  /** Who the account belongs to: the question before saving names them. */
  name: string;
  roleLabel: string;
  eligible: boolean;
  summary: PanelSummary;
  cohorts: { id: string; label: string }[];
  profiles: { id: string; name: string }[];
};

const control: React.CSSProperties = { padding: "6px 8px", border: "1px solid var(--line-2)", borderRadius: 6, background: "var(--card-hi)", fontSize: 12 };

export function MembershipPanel({ userId, name, roleLabel, eligible, summary, cohorts, profiles }: Props) {
  const t = useTranslations("mel.client.membership");
  const [state, action, pending] = useActionState<UserActionState | undefined, FormData>(setAscendMembershipAction, undefined);
  const open = summary.ascend?.enrolment && ["active", "paused"].includes(summary.ascend.enrolment.status);
  const [answer, setAnswer] = useState<"yes" | "no">(open ? "yes" : "no");
  const a = summary.ascend;
  // Her own cohort, never simply the first of the list: after a withdrawal that would put her into another one.
  const own = cohorts.find((c) => c.id === a?.enrolment?.cohortId)?.id ?? "";
  const [cohortId, setCohortId] = useState(own);
  const cohort = answer === "yes" ? cohorts.find((c) => c.id === cohortId)?.label : a?.enrolment?.cohortLabel;

  return (
    <section aria-label={t("heading")} data-testid="membership-panel" style={{ borderTop: "1px solid var(--line)", paddingTop: 10, display: "grid", gap: 8 }}>
      <h3 className="label" style={{ margin: 0 }}>
        {t("heading")}
      </h3>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 2, fontSize: 12.5 }}>
        <li>{t("accountType", { role: roleLabel })}</li>
        <li data-testid="membership-rtt">
          <strong>{t("rtt")}</strong>:{" "}
          {summary.rtt.teacherId
            ? summary.rtt.enrolmentStatus
              ? t("rttIn", { status: t(`enrolmentStatus.${summary.rtt.enrolmentStatus}`) })
              : t("rttLinkedNoEnrolment")
            : t("rttNone")}
        </li>
        <li data-testid="membership-ascend">
          <strong>{t("ascend")}</strong>:{" "}
          {a ? (a.enrolment ? t("ascendIn", { cohort: a.enrolment.cohortLabel, status: t(`enrolmentStatus.${a.enrolment.status}`) }) : t("ascendProfileOnly")) : t("ascendNone")}
        </li>
        {a ? (
          <li data-testid="membership-progress" style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
            <span>{t("consent", { state: t(`consentState.${a.consent}`) })}</span>
            <span>{t("baseline", { state: t(`surveyState.${a.baseline}`) })}</span>
            <span>{t("endline", { state: t(`surveyState.${a.endline}`) })}</span>
          </li>
        ) : null}
      </ul>
      <p style={{ margin: 0, fontSize: 11.5, color: "var(--ink-3)" }}>{t("rttNote")}</p>

      {eligible || a ? (
        <form
          key={String(!!open)}
          action={action}
          // React empties a form after its action: "Yes" was shown again while "No" was meant, and a typed reason was lost.
          // Sent like this it stays as it is; a saved change (the key) begins a new one.
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            startTransition(() => action(data));
          }}
          style={{ display: "grid", gap: 8 }}
          data-testid="membership-form"
        >
          <input type="hidden" name="userId" value={userId} />
          <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center" }}>
            <legend style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>{t("question")}</legend>
            <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
              <input type="radio" name="answer" value="yes" checked={answer === "yes"} onChange={() => setAnswer("yes")} />
              {t("yes")}
            </label>
            <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
              <input type="radio" name="answer" value="no" checked={answer === "no"} onChange={() => setAnswer("no")} />
              {t("no")}
            </label>
          </fieldset>

          {answer === "yes" ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "end" }}>
              {cohorts.length ? (
                <label style={{ display: "grid", gap: 3, fontSize: 12 }}>
                  {t("cohort")}
                  <select name="cohortId" required value={cohortId} onChange={(e) => setCohortId(e.target.value)} style={control}>
                    <option value="" disabled>
                      {t("chooseCohort")}
                    </option>
                    {cohorts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <span role="status" style={{ fontSize: 12 }}>
                  {t("noCohorts")}
                </span>
              )}
              {!a ? (
                <label style={{ display: "grid", gap: 3, fontSize: 12, maxWidth: 320 }}>
                  {t("profile")}
                  <select name="linkProfileId" defaultValue="" style={control}>
                    <option value="">{t("profileCreate")}</option>
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
          ) : (
            <div style={{ display: "grid", gap: 6, maxWidth: 520 }}>
              <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("withdrawNote")}</p>
              <label style={{ display: "grid", gap: 3, fontSize: 12 }}>
                {t("reason")}
                <input name="reason" maxLength={240} style={control} autoComplete="off" />
              </label>
              <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>
                <input type="checkbox" name="confirm" />
                {t("confirmWithdraw")}
              </label>
            </div>
          )}
          {answer === "yes" && !a ? <p style={{ margin: 0, fontSize: 11.5, color: "var(--ink-3)" }}>{t("profileHelp")}</p> : null}
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <SubmitButton action={answer === "yes" ? "ascendAdd" : "ascendWithdraw"} who={cohort ? `${name}, ${cohort}` : name} disabled={pending || (answer === "yes" && !cohorts.length)} style={{ ...control, cursor: "pointer" }}>
              {pending ? t("saving") : t("save")}
            </SubmitButton>
            {state?.error ? (
              <span role="alert" style={{ fontSize: 12, color: "var(--danger, #b91c1c)" }}>
                {state.error}
              </span>
            ) : state?.ok ? (
              <span role="status" style={{ fontSize: 12, color: "var(--ok-ink, #047857)" }}>
                {state.ok}
              </span>
            ) : null}
          </div>
        </form>
      ) : (
        <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{t("notEligible")}</span>
      )}
    </section>
  );
}
