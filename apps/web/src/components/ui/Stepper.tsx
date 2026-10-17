// A step indicator: Plan → Attendance → Video → Approval, an observation
// cycle's stages, and the like. Presentational only: which step is done,
// current or not needed is the caller's, computed from server data. Every
// label is the caller's translated string.
//
// It wraps (flex-wrap) so four steps fit a 360px phone, and the current step
// carries aria-current="step" so a screen reader hears where the user is.

import type { ReactNode } from "react";

export type StepState = "done" | "active" | "todo" | "skipped";

export type Step = { label: ReactNode; state: StepState; hint?: ReactNode };

export function Stepper({ steps, label }: { steps: Step[]; label: string }) {
  return (
    <ol className="stepper stepper-cards" aria-label={label} style={{ flexWrap: "wrap", listStyle: "none", margin: 0, padding: 0, rowGap: 8 }}>
      {steps.map((s, i) => (
        <li
          key={i}
          className={s.state === "done" ? "step done" : s.state === "active" ? "step active" : "step"}
          aria-current={s.state === "active" ? "step" : undefined}
          style={s.state === "skipped" ? { color: "var(--ink-4)" } : undefined}
        >
          <span className="num" aria-hidden style={s.state === "skipped" ? { borderStyle: "dashed" } : undefined}>
            {s.state === "done" ? "✓" : i + 1}
          </span>
          <span style={{ display: "grid", lineHeight: 1.25, textDecoration: s.state === "skipped" ? "line-through" : undefined }}>
            <span>{s.label}</span>
            {s.hint ? <span style={{ fontSize: 12, fontWeight: 400, color: "var(--ink-4)", textDecoration: "none" }}>{s.hint}</span> : null}
          </span>
          {i < steps.length - 1 ? (
            <span className="sep" aria-hidden style={{ marginLeft: 4 }}>
              —
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
