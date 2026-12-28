// A count out of a total, as a bar and in words. Presentational only: what is
// being counted (lessons marked done by the learner, never a blended score) is
// the caller's, from lib/learning/progress.ts. Both strings are the caller's
// translated text; the bar is never the only way to read the number.
//
// The width is floored, so a bar is full only when `done` equals `total`
// (99.6% never shows as 100%). With nothing to count it draws nothing: the
// caller says "No lessons yet" instead of an empty bar.

export function ProgressBar({ done, total, label, text }: { done: number; total: number; label: string; text: string }) {
  if (total <= 0) return null;
  const clamped = Math.min(Math.max(done, 0), total);
  const pct = Math.floor((clamped * 100) / total);
  return (
    <div style={{ display: "grid", gap: 4 }}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={clamped}
        aria-valuetext={text}
        style={{ height: 6, borderRadius: 3, background: "var(--paper-2)", overflow: "hidden" }}
      >
        <div style={{ width: `${pct}%`, height: "100%", background: clamped === total ? "var(--lichen)" : "var(--teal)" }} />
      </div>
      <span style={{ fontSize: 11.5, color: "var(--ink-3)" }}>{text}</span>
    </div>
  );
}
