// A row of figures ("12 classes · 248 students · 3 waiting"). The figures are
// the caller's, computed on the server; this only lays them out. On a phone
// the tiles reflow (auto-fit, each at most the row's width), so nothing is
// pushed off screen. A tile with an href is a link to the list behind it.

import type { ReactNode } from "react";
import Link from "next/link";

export type Stat = { label: ReactNode; value: ReactNode; hint?: ReactNode; href?: string; tone?: "default" | "attention" };

const TILE = {
  display: "grid",
  gap: 4,
  height: "100%",
  padding: "14px 16px",
  background: "var(--card)",
  border: "1px solid var(--line)",
  borderRadius: 12,
  color: "inherit",
  textDecoration: "none",
} as const;

export function StatStrip({ items, label }: { items: Stat[]; label?: string }) {
  return (
    <ul
      aria-label={label}
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 160px), 1fr))",
        gap: 12,
        margin: 0,
        padding: 0,
        listStyle: "none",
      }}
    >
      {items.map((s, i) => {
        const body = (
          <>
            <span style={{ fontSize: 13, color: "var(--ink-3)" }}>{s.label}</span>
            <span
              style={{
                fontSize: 26,
                fontWeight: 600,
                lineHeight: 1.1,
                fontVariantNumeric: "tabular-nums",
                color: s.tone === "attention" ? "var(--amber-text)" : "var(--navy)",
              }}
            >
              {s.value}
            </span>
            {s.hint ? <span style={{ fontSize: 12, color: "var(--ink-4)" }}>{s.hint}</span> : null}
          </>
        );
        return (
          <li key={i} style={{ minWidth: 0 }}>
            {s.href ? (
              <Link href={s.href} style={TILE}>
                {body}
              </Link>
            ) : (
              <div style={TILE}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
