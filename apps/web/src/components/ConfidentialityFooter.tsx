// SM-6 enforcement: every protected route renders this footer.
// Frontend prototype declares the policy on multiple pages — we centralize it.
// The watermark variant (user · timestamp) is added by HlsPlayer + PDFViewer
// when they ship; this footer is the document-level disclosure.
//
// In the user's language (home.chrome.footer.*): the notice and the "Viewed by"
// stamp are one message each, so a language that puts the name elsewhere can.

import { getTranslations } from "next-intl/server";
import { Icon } from "@/components/nav/Icon";

type FooterProps = {
  user?: { name?: string | null; email?: string | null } | null;
  compact?: boolean;
};

export async function ConfidentialityFooter({ user, compact = false }: FooterProps) {
  const t = await getTranslations("home.chrome.footer");
  const stamp = user?.name ?? user?.email ?? t("anonymous");
  const tags = {
    strong: (chunks: React.ReactNode) => <strong style={{ color: "var(--ink)", fontWeight: 600 }}>{chunks}</strong>,
    code: (chunks: React.ReactNode) => <code style={{ fontFamily: "var(--mono)", fontSize: "0.92em" }}>{chunks}</code>,
  };
  return (
    <footer
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 10,
        // Compact (the phone): the right padding clears the help button
        // floating at the screen's right edge (MobileHelpFAB, 14px + 44px).
        // The desktop shell puts this in the content column, which sets the
        // side gutter.
        padding: compact ? "12px 72px 12px 16px" : "16px 0 20px",
        borderTop: "1px solid var(--line)",
        background: compact ? "var(--paper)" : "transparent",
        fontSize: compact ? 11.5 : 12.5,
        color: "var(--slate-2)",
        lineHeight: 1.5,
      }}
    >
      <Icon name="shield" size={16} stroke={1.6} className="gml-footer-icon" />
      <span>{t.rich("full", { ...tags, stamp })}</span>
    </footer>
  );
}
