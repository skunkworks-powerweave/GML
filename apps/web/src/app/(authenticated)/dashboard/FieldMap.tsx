// FieldMapSection — schematic SVG of Ladakh with one dot per real school.
// Clicking a dot deep-links to /repo/school/[id]. Coordinates are derived from
// a hash of the school code so the layout is stable across renders without
// requiring a geo column on the schools table.
//
// Its own module (it was the tail of dashboard/page.tsx) so it can be rendered
// on its own; tests/behaviour/ui-field-map.test.ts does.
//
// THE DISTRICT IS THE SCHOOL'S, from its zone. It used to be guessed from the
// code ("GMS-K", "GPS-K", "GHS-K" = Kargil), but a code names the place, not
// the district: GMS-KHA (Khaltsi) is in Leh, and five of the six Kargil
// schools do not start with a K. And a dot was placed by the hash anywhere
// across the map, whatever the KARGIL | LEH halves drawn under it said. Now a
// dot takes its district's colour and sits in its district's half; a district
// the map does not draw takes neither colour and may sit anywhere.
//
// Its copy, the district names included, is home.dashboard.fieldMap.* in the
// viewer's language. School names and codes are data, shown as stored.

import { getTranslations } from "next-intl/server";

export type FieldMapSchool = { id: string; code: string; name: string; districtCode: string | null };

// x ranges either side of the divider at x = 280 (Kargil is west of Leh).
// `label` is the district's name key under home.dashboard.fieldMap.
const DISTRICTS: Record<string, { label: string; color: string; x0: number; span: number }> = {
  KGL: { label: "kargil", color: "var(--saffron)", x0: 60, span: 200 },
  LEH: { label: "leh", color: "var(--indigo)", x0: 300, span: 160 },
};
const ELSEWHERE = { color: "var(--ink-3)", x0: 60, span: 400 };

export async function FieldMapSection({ schools }: { schools: FieldMapSchool[] }) {
  const t = await getTranslations("home.dashboard.fieldMap");
  // Stable hash → 0..1 mapping so dots stay put across renders.
  const placed = schools.map((s) => {
    let h = 0;
    for (let i = 0; i < s.code.length; i++) h = (h * 31 + s.code.charCodeAt(i)) >>> 0;
    const d = (s.districtCode ? DISTRICTS[s.districtCode] : undefined) ?? ELSEWHERE;
    const x = d.x0 + (h % d.span);
    const y = 30 + ((h >>> 8) % 140);
    return { ...s, x, y, color: d.color };
  });
  return (
    <article className="card card-hi" data-tour="home-map">
      <header style={{ padding: "18px 20px 12px" }}>
        <h2 style={{ fontFamily: "var(--serif)", fontSize: 21, fontWeight: 500, color: "var(--navy)" }}>
          {t("title")}
        </h2>
        <div style={{ fontSize: 13, color: "var(--slate-2)", marginTop: 2 }}>
          {t("summary", { count: schools.length })}
        </div>
      </header>
      <div style={{ padding: 14 }}>
        {schools.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--ink-3)" }}>{t("empty")}</div>
        ) : (
          <div style={{ position: "relative", borderRadius: 10, overflow: "hidden", background: "var(--sand)", maxWidth: 676, margin: "0 auto" }}>
            {/* Capped: full width at 1440 it drew 1034x397. The sand box is
                capped with it (676 = 260 x 520/200), so the contours reach
                its edges instead of stopping short of flat flanks. */}
            <svg viewBox="0 0 520 200" style={{ width: "100%", maxHeight: 260, display: "block" }}>
              {[0, 1, 2, 3].map((i) => (
                <path
                  key={i}
                  d={`M0 ${30 + i * 40} Q ${130 + i * 4} ${15 + i * 40} ${260 + i * 2} ${38 + i * 40} T 520 ${25 + i * 40}`}
                  fill="none"
                  stroke="#E1D6C4"
                  strokeWidth="1.2"
                />
              ))}
              <text x="170" y="192" fill="#6E5B3E" fontFamily="var(--sans)" fontSize="12" letterSpacing="0.3em" textAnchor="middle">
                {t("kargilMap")}
              </text>
              <text x="400" y="192" fill="#6E5B3E" fontFamily="var(--sans)" fontSize="12" letterSpacing="0.3em" textAnchor="middle">
                {t("lehMap")}
              </text>
              <line x1="280" y1="20" x2="280" y2="180" stroke="#C9B89C" strokeDasharray="4 5" />
              {placed.map((m) => (
                <a key={m.id} href={`/repo/school/${m.id}`}>
                  <g style={{ cursor: "pointer" }}>
                    <circle cx={m.x} cy={m.y} r="7" fill={m.color} stroke="#ffffff" strokeWidth="2.5" />
                    {/* ONE string child. `{m.name} ({m.code})` is four children,
                        and React's server renderer writes a <title> only for a
                        single string: the served HTML had <title></title>, the
                        client rendered the text, and every admin load failed
                        hydration (React error #418). */}
                    <title>{`${m.name} (${m.code})`}</title>
                  </g>
                </a>
              ))}
            </svg>
          </div>
        )}
      </div>
      {/* What the two colours mean, under the map. */}
      <div style={{ display: "flex", gap: 12, padding: "0 14px 14px", fontSize: 12.5, color: "var(--ink-3)" }}>
        {Object.values(DISTRICTS).map((d) => (
          <span key={d.label} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <span className="dot" style={{ width: 9, height: 9, background: d.color }} />
            {t(d.label)}
          </span>
        ))}
      </div>
    </article>
  );
}
