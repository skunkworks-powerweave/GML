"use client";

// The onboarding upload (spec 172, AP-I): choose the cohort and a CSV, send it
// as text (as the data tables' import does), and read the per-row report,
// which can be downloaded as a CSV. The sample downloads here too. A file over
// the row limit is refused before it is sent; the server checks it again.

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import Papa from "papaparse";
import { CSV_EXPORT_OPTIONS } from "@/admin/csv-safety";
import { onboardAction } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";

type OnboardingResult = Awaited<ReturnType<typeof onboardAction>>;

const field: React.CSSProperties = {
  padding: "8px 10px",
  border: "1px solid var(--line-2)",
  borderRadius: "var(--r-2, 8px)",
  background: "var(--card-hi)",
  fontSize: 13,
  width: "100%",
};
const labelText: React.CSSProperties = { fontSize: 11, color: "var(--ink-2)", fontWeight: 500, textTransform: "uppercase", letterSpacing: "0.04em" };

/** Save `text` as a file, from the browser: nothing is fetched. */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function OnboardingForm({ cohorts, sample, maxRows }: { cohorts: Array<{ id: string; label: string }>; sample: string; maxRows: number }) {
  const t = useTranslations("admin.client.onboarding");
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [cohortId, setCohortId] = useState("");
  const [csv, setCsv] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<OnboardingResult | null>(null);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    setResult(null);
    setProblem(null);
    const file = e.target.files?.[0];
    if (!file) return setCsv(null);
    const text = await file.text();
    const rows = Papa.parse(text, { skipEmptyLines: true }).data.length - 1;
    if (rows > maxRows) {
      setCsv(null);
      if (fileInput.current) fileInput.current.value = "";
      return setProblem(t("limit", { max: maxRows }));
    }
    setCsv(text);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!csv || !cohortId || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const r = await onboardAction(cohortId, csv);
      setResult(r);
      if (r.error) setProblem(r.error);
      // The file is done with, so the next click cannot send it again.
      setCsv(null);
      if (fileInput.current) fileInput.current.value = "";
      router.refresh();
    } catch {
      setProblem(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  function downloadReport() {
    if (!result) return;
    const header = [t("report.line"), t("report.name"), t("report.email"), t("report.outcome"), t("report.message")];
    const body = result.rows.map((r) => [String(r.line), r.fullName, r.email ?? "", t(`outcome.${r.outcome}`), r.message ?? ""]);
    download("onboarding-report.csv", Papa.unparse([header, ...body], CSV_EXPORT_OPTIONS));
  }

  const c = result?.counts;
  return (
    <section className="card" style={{ padding: 14, display: "grid", gap: 10 }}>
      <form data-tour="onboarding-upload" onSubmit={onSubmit} style={{ display: "grid", gap: 10 }}>
        <label style={{ display: "grid", gap: 4 }}>
          <span style={labelText}>{t("cohort")}</span>
          <select name="cohortId" required value={cohortId} onChange={(e) => setCohortId(e.target.value)} style={field}>
            <option value="" disabled>{t("chooseCohort")}</option>
            {cohorts.map((o) => (
              <option key={o.id} value={o.id}>{o.label}</option>
            ))}
          </select>
        </label>
        <label style={{ display: "grid", gap: 4 }}>
          <span style={labelText}>{t("file")}</span>
          <input ref={fileInput} type="file" name="file" accept=".csv,text/csv" required onChange={onPick} style={field} />
          <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{t("limit", { max: maxRows })}</span>
        </label>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <SubmitButton action="onboard" className="btn btn-sm btn-primary" disabled={!csv || !cohortId || busy}>
            {busy ? t("sending") : t("submit")}
          </SubmitButton>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => download("onboarding-sample.csv", sample)}>
            {t("sampleDownload")}
          </button>
        </div>
      </form>
      {problem ? <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--rust)" }}>{problem}</p> : null}
      {result && c && result.rows.length ? (
        <div data-testid="onboarding-report" style={{ display: "grid", gap: 8 }}>
          <p role="status" style={{ margin: 0, fontSize: 13 }}>
            {t("summary", {
              created: c.created_login + c.created_profile,
              linked: c.linked,
              enrolled: c.enrolled,
              unchanged: c.unchanged,
              errors: c.error,
            })}
          </p>
          <div style={{ overflowX: "auto" }}>
            <table className="t">
              <thead>
                <tr>
                  <th>{t("report.line")}</th>
                  <th>{t("report.name")}</th>
                  <th>{t("report.email")}</th>
                  <th>{t("report.outcome")}</th>
                  <th>{t("report.message")}</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.line} data-outcome={r.outcome}>
                    <td>{r.line}</td>
                    <td>{r.fullName}</td>
                    <td>{r.email}</td>
                    <td>{t(`outcome.${r.outcome}`)}</td>
                    <td>{r.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <button type="button" className="btn btn-sm btn-ghost" onClick={downloadReport}>{t("report.download")}</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
