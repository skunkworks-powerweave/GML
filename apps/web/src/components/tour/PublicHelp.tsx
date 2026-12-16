// The short explanation on the pages a person meets before signing in, or when
// refused: these need two or three lines, not a walkthrough.

import { useTranslations } from "next-intl";

const LINES = { login: 3, forgot: 2, reset: 2, request: 2, gate: 2, forbidden: 2 } as const;

export function PublicHelp({ page }: { page: keyof typeof LINES }) {
  const t = useTranslations("help.client.public");
  return (
    <details data-public-help style={{ maxWidth: 420, margin: "16px auto", padding: "0 16px", fontSize: 14, textAlign: "left" }}>
      <summary style={{ cursor: "pointer", fontWeight: 600, minHeight: 32 }}>{t("summary")}</summary>
      <ul style={{ margin: "8px 0 0", paddingLeft: 18, display: "grid", gap: 6 }}>
        {Array.from({ length: LINES[page] }, (_, i) => (
          <li key={i}>{t(`${page}.${i + 1}`)}</li>
        ))}
      </ul>
    </details>
  );
}
