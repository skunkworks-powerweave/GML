"use client";

// The lifecycle of one observation cycle: each step opens to show who did it and when. Native
// <details> elements, so it works with the keyboard and without a script; the two buttons only open
// or close them all. The words come from the server, already translated; nothing here fetches.

import { useId, useRef } from "react";

export type TimelineItem = {
  key: string;
  label: string;
  stateKey: "done" | "current" | "todo" | "attention";
  stateLabel: string;
  when: string;
  who: string | null;
  extra: string | null;
};

const MARK: Record<TimelineItem["stateKey"], string> = { done: "✓", current: "●", todo: "○", attention: "!" };

export function CycleTimeline({ items, label, expandAll, collapseAll }: { items: TimelineItem[]; label: string; expandAll: string; collapseAll: string }) {
  const list = useRef<HTMLOListElement>(null);
  const id = useId();
  const setAll = (open: boolean) => list.current?.querySelectorAll("details").forEach((d) => ((d as HTMLDetailsElement).open = open));
  return (
    <div data-timeline>
      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAll(true)} aria-controls={id}>{expandAll}</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAll(false)} aria-controls={id}>{collapseAll}</button>
      </div>
      <ol id={id} ref={list} aria-label={label} style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
        {items.map((it) => (
          <li key={it.key} data-step={it.key} data-state={it.stateKey} aria-current={it.stateKey === "current" ? "step" : undefined}>
            <details className="card" style={{ padding: "8px 12px" }} open={it.stateKey === "current" || it.stateKey === "attention"}>
              <summary style={{ cursor: "pointer", display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
                <span aria-hidden="true" style={{ width: 16, display: "inline-block", textAlign: "center" }}>{MARK[it.stateKey]}</span>
                <span style={{ fontWeight: 600 }}>{it.label}</span>
                <span className={it.stateKey === "attention" ? "chip chip-saffron" : it.stateKey === "done" ? "chip chip-lichen" : "chip"}>{it.stateLabel}</span>
              </summary>
              <div style={{ fontSize: 12.5, color: "var(--ink-3)", display: "grid", gap: 2, marginTop: 6, paddingLeft: 24 }}>
                <span>{it.when}</span>
                {it.who ? <span>{it.who}</span> : null}
                {it.extra ? <span>{it.extra}</span> : null}
              </div>
            </details>
          </li>
        ))}
      </ol>
    </div>
  );
}
