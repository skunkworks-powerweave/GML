// A page's title block: optional eyebrow, the Newsreader title, a subtitle
// and an actions slot that drops below the title on a phone. The side
// padding is .page-header's (0 on a phone, 32px on a desktop). Every string
// is the caller's translated text.

import type { ReactNode } from "react";

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="page-header">
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 16 }}>
        <div style={{ flex: "1 1 280px", minWidth: 0 }}>
          {eyebrow ? <div className="label" style={{ marginBottom: 6 }}>{eyebrow}</div> : null}
          <h1
            style={{
              margin: 0,
              fontFamily: "var(--serif)",
              fontWeight: 500,
              fontSize: "clamp(26px, 5vw, 32px)",
              lineHeight: 1.15,
              letterSpacing: "-0.01em",
              color: "var(--navy)",
              textWrap: "balance",
            }}
          >
            {title}
          </h1>
          {subtitle ? <p style={{ margin: "8px 0 0", fontSize: 15, color: "var(--ink-3)", maxWidth: 720 }}>{subtitle}</p> : null}
        </div>
        {actions ? <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>{actions}</div> : null}
      </div>
    </div>
  );
}
