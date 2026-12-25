"use client";

// The Google Forms preview: choose a file, see what each row is. Nothing is
// stored (./actions.ts). Works without JavaScript too; with it, a file over the
// limit is refused before it is sent (Next itself refuses a body over 1 MB).

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { checkQuizFileAction } from "./actions";

export function QuizFileForm({ cohortId, maxKb }: { cohortId: string; maxKb: number }) {
  const t = useTranslations("workbookAdmin.client.quizFile");
  const [state, action, busy] = useActionState(checkQuizFileAction, undefined);
  const [tooBig, setTooBig] = useState(false);
  const error = tooBig ? t("tooBig", { max: maxKb }) : state && "error" in state ? state.error : null;
  const control = { minHeight: 44, maxWidth: "100%" } as const;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <form action={action} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "end" }}>
        <input type="hidden" name="cohortId" value={cohortId} />
        <label style={{ display: "grid", gap: 3, fontSize: 12, minWidth: 0 }}>
          {t("file")}
          <input
            type="file"
            name="file"
            accept=".csv,text/csv"
            style={control}
            onChange={(e) => {
              const big = (e.target.files?.[0]?.size ?? 0) > maxKb * 1024;
              setTooBig(big);
              if (big) e.target.value = "";
            }}
          />
        </label>
        <button type="submit" name="intent" value="file" className="btn btn-primary" disabled={busy} style={control}>
          {t("check")}
        </button>
        <button type="submit" name="intent" value="sample" className="btn" disabled={busy} style={control}>
          {t("checkSample")}
        </button>
      </form>
      {error ? (
        <p role="alert" style={{ margin: 0, fontSize: 13, color: "var(--rust)" }}>
          {error}
        </p>
      ) : null}
      {state && "lines" in state && !tooBig ? (
        <section aria-live="polite" data-file-result style={{ display: "grid", gap: 8 }}>
          <h3 style={{ fontSize: 13, fontWeight: 600 }}>{t(state.sample ? "resultSample" : "result")}</h3>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, fontSize: 13 }}>
            {Object.entries(state.counts).map(([kind, n]) => (
              <li key={kind} data-count={kind}>
                {t(`kind.${kind}`)}: {n}
              </li>
            ))}
          </ul>
          <div style={{ overflowX: "auto" }} tabIndex={0} role="region" aria-label={t("result")}>
            <table className="t">
              <thead>
                <tr>
                  {(["line", "typed", "person", "time", "points", "what"] as const).map((k) => (
                    <th key={k} scope="col">
                      {t(k)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {state.lines.map((l) => (
                  <tr key={l.line} data-line={l.line} data-kind={l.kind}>
                    <td className="mono">{l.line}</td>
                    <td>{l.typed || "—"}</td>
                    <td>{l.name ?? "—"}</td>
                    <td className="mono">{l.time || "—"}</td>
                    <td className="mono">{l.points ?? "—"}</td>
                    <td>{t(`kind.${l.kind}`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {state.pending.length ? (
            <div>
              <h4 style={{ fontSize: 13, fontWeight: 600 }}>{t("pending")}</h4>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
                {state.pending.map((p, i) => (
                  <li key={i}>
                    {p.name} ({p.username ?? t("noUsername")})
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
