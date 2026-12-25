"use client";

// The list of people for one cohort (spec 175): choose the cohort and the file, check it (nothing about anybody is
// saved), read the state of each line, and, for a super admin, apply exactly what was checked. Rows with an existing
// login and rows on paper are ticked one by one; a held row is released alone, after proof of identity. The file stays in
// the browser between the steps and is sent again with each.

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import Papa from "papaparse";
import { CSV_EXPORT_OPTIONS } from "@/admin/csv-safety";
import { applyListAction, checkListAction } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";

type Check = Awaited<ReturnType<typeof checkListAction>>;
type Result = Awaited<ReturnType<typeof applyListAction>>;
type Row = Check["rows"][number];
type Release = NonNullable<Parameters<typeof applyListAction>[0]["release"]>;

const field: React.CSSProperties = {
  padding: "8px 10px",
  border: "1px solid var(--line-2)",
  borderRadius: "var(--r-2, 8px)",
  background: "var(--card-hi)",
  fontSize: 13,
  width: "100%",
};
const labelText: React.CSSProperties = { fontSize: 11, color: "var(--ink-2)", fontWeight: 500, textTransform: "uppercase", letterSpacing: "0.04em" };
const STATES = ["new", "existing", "paper", "held", "unchanged", "refused"] as const;
const PROOFS = ["document", "department", "call"] as const;

/** Save `text` as a file, from the browser: nothing is fetched. */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function OnboardingForm({ cohorts, sample, maxRows, mayApply }: { cohorts: Array<{ id: string; label: string }>; sample: string; maxRows: number; mayApply: boolean }) {
  const t = useTranslations("admin.client.onboarding");
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [cohortId, setCohortId] = useState("");
  const [csv, setCsv] = useState<string | null>(null);
  const [compare, setCompare] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [result, setResult] = useState<Result | null>(null);

  /** Another cohort or file: what was checked says nothing about it. */
  function forget() {
    setCheck(null);
    setTicked([]);
    setResult(null);
    setProblem(null);
  }

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    forget();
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

  async function onPickOther(e: React.ChangeEvent<HTMLInputElement>) {
    forget();
    setCompare((await e.target.files?.[0]?.text()) ?? "");
  }

  async function run(step: (file: string) => Promise<void>) {
    if (!csv || !cohortId || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await step(csv);
    } catch {
      setProblem(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  async function look(file: string) {
    const c = await checkListAction({ cohortId, csv: file, compare });
    setCheck(c);
    setTicked([]);
    if (c.error) setProblem(c.error);
  }

  const onCheck = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async (file) => {
      setResult(null);
      await look(file);
    });
  };

  /** Apply the list, or release one row; then check again, so the page shows what is left. */
  const apply = (release?: Release) =>
    run(async (file) => {
      const r = await applyListAction({ cohortId, csv: file, compare, fingerprint: check?.fingerprint ?? "", confirmed: ticked, release });
      setResult(r);
      if (r.error) return setProblem(r.error);
      router.refresh();
      await look(file);
    });

  function downloadReport() {
    if (!result) return;
    const header = [t("report.line"), t("report.name"), t("report.email"), t("report.outcome"), t("report.message")];
    const body = result.rows.map((r) => [String(r.line), r.fullName, r.email ?? "", t(`outcome.${r.outcome}`), r.message ?? ""]);
    download("onboarding-report.csv", Papa.unparse([header, ...body], CSV_EXPORT_OPTIONS));
  }

  const c = result?.counts;
  const toApply = (check?.counts.new ?? 0) + ticked.length;
  return (
    <section className="card" style={{ padding: 14, display: "grid", gap: 10 }}>
      <form data-tour="onboarding-upload" onSubmit={onCheck} style={{ display: "grid", gap: 10 }}>
        <label style={{ display: "grid", gap: 4 }}>
          <span style={labelText}>{t("cohort")}</span>
          <select name="cohortId" required value={cohortId} onChange={(e) => { forget(); setCohortId(e.target.value); }} style={field}>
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
        <label style={{ display: "grid", gap: 4 }}>
          <span style={labelText}>{t("compare")}</span>
          <input type="file" name="compare" accept=".csv,text/csv" onChange={onPickOther} style={field} />
          <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{t("compareHint")}</span>
        </label>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="submit" className="btn btn-sm btn-primary" disabled={!csv || !cohortId || busy}>{busy ? t("sending") : t("check")}</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => download("onboarding-sample.csv", sample)}>{t("sampleDownload")}</button>
        </div>
      </form>
      {problem ? <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--rust)" }}>{problem}</p> : null}

      {result && c && result.rows.length ? (
        <div data-testid="onboarding-report" style={{ display: "grid", gap: 8 }}>
          <p role="status" style={{ margin: 0, fontSize: 13 }}>
            {t("summary", { created: c.created_login + c.created_profile, linked: c.linked, enrolled: c.enrolled, unchanged: c.unchanged, waiting: c.waiting, errors: c.error })}
          </p>
          <div style={{ overflowX: "auto" }} tabIndex={0}>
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

      {check && check.rows.length ? (
        <div data-testid="onboarding-check" style={{ display: "grid", gap: 8 }}>
          <p role="status" style={{ margin: 0, fontSize: 13 }}>
            {t("checked", { rows: check.rows.length })}{" "}
            {STATES.filter((s) => check.counts[s]).map((s) => `${t(`state.${s}`)}: ${check.counts[s]}`).join(" · ")}
          </p>
          {check.fingerprint ? <p data-testid="onboarding-fingerprint" className="mono" style={{ margin: 0, fontSize: 12 }}>{t("fingerprint", { code: check.fingerprint.slice(0, 8) })}</p> : null}
          <div style={{ overflowX: "auto" }} tabIndex={0}>
            <table className="t">
              <thead>
                <tr>
                  <th>{t("report.line")}</th>
                  <th>{t("report.name")}</th>
                  <th>{t("report.email")}</th>
                  <th>{t("table.state")}</th>
                  <th>{t("table.why")}</th>
                  {mayApply ? <th>{t("table.confirm")}</th> : null}
                </tr>
              </thead>
              <tbody>
                {check.rows.map((r) => (
                  <tr key={r.line} data-state={r.state}>
                    <td>{r.line}</td>
                    <td>{r.fullName}</td>
                    <td>{r.email}</td>
                    <td>{t(`state.${r.state}`)}</td>
                    <td>{r.why.join(" ")}</td>
                    {mayApply ? (
                      <td>
                        {r.state === "existing" || r.state === "paper" ? (
                          <input
                            type="checkbox"
                            aria-label={t(r.state === "paper" ? "confirmPaper" : "confirmLogin", { name: r.fullName })}
                            checked={ticked.includes(r.key)}
                            onChange={(e) => setTicked(e.target.checked ? [...ticked, r.key] : ticked.filter((k) => k !== r.key))}
                          />
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!mayApply ? (
            <p data-testid="onboarding-not-you" style={{ margin: 0, fontSize: 13 }}>{t("notYou")}</p>
          ) : (
            <>
              <form onSubmit={(e) => { e.preventDefault(); void apply(); }}>
                <SubmitButton action="onboard" className="btn btn-sm btn-primary" disabled={!toApply || busy}>{t("apply", { count: toApply })}</SubmitButton>
              </form>
              {check.rows.filter((r) => r.state === "held").map((r) => (
                <ReleaseRow key={r.key} row={r} busy={busy} onRelease={(release) => void apply(release)} />
              ))}
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}

function ReleaseRow({ row, busy, onRelease }: { row: Row; busy: boolean; onRelease: (r: Release) => void }) {
  const t = useTranslations("admin.client.onboarding");
  return (
    <details data-testid="onboarding-release" style={{ border: "1px solid var(--line-2)", borderRadius: "var(--r-2, 8px)", padding: 10 }}>
      <summary style={{ cursor: "pointer", fontSize: 13 }}>{t("release.open", { name: row.fullName })}</summary>
      <form
        style={{ display: "grid", gap: 8, marginTop: 8 }}
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          onRelease({ key: row.key, proof: String(data.get("proof") ?? ""), seen: data.get("seen") === "yes", reason: String(data.get("reason") ?? "") });
        }}
      >
        <p style={{ margin: 0, fontSize: 13 }}>{row.why.join(" ")}</p>
        <label style={{ display: "grid", gap: 4 }}>
          <span style={labelText}>{t("release.proof")}</span>
          <select name="proof" required defaultValue="" style={field}>
            <option value="" disabled>{t("release.choose")}</option>
            {PROOFS.map((p) => <option key={p} value={p}>{t(`release.${p}`)}</option>)}
          </select>
        </label>
        <label style={{ display: "flex", gap: 8, fontSize: 13 }}>
          <input type="checkbox" name="seen" value="yes" required />
          {t("release.seen")}
        </label>
        <label style={{ display: "grid", gap: 4 }}>
          <span style={labelText}>{t("release.reason")}</span>
          <input name="reason" required minLength={5} maxLength={300} style={field} />
        </label>
        <div>
          <SubmitButton action="onboard" className="btn btn-sm btn-primary" disabled={busy}>{t("release.submit")}</SubmitButton>
        </div>
      </form>
    </details>
  );
}
