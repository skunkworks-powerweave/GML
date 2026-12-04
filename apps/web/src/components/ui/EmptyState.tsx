// What a list shows when it has nothing in it: an icon, a title, one line of
// help and, when the user can act on it, the action. Every string is the
// caller's translated text.

import type { ReactNode } from "react";
import { Icon } from "@/components/nav/Icon";

export function EmptyState({
  icon = "inbox",
  title,
  body,
  action,
}: {
  icon?: string;
  title: ReactNode;
  body?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="status"
      style={{
        display: "grid",
        justifyItems: "center",
        gap: 8,
        padding: "32px 20px",
        textAlign: "center",
        border: "1px dashed var(--line-2)",
        borderRadius: 12,
        background: "var(--card)",
      }}
    >
      <span
        aria-hidden
        style={{ display: "grid", placeItems: "center", width: 44, height: 44, borderRadius: 10, background: "var(--teal-tint-2)", color: "var(--teal-deep)" }}
      >
        <Icon name={icon} size={20} stroke={1.8} />
      </span>
      <div style={{ fontSize: 16, fontWeight: 600, color: "var(--ink)" }}>{title}</div>
      {body ? <div style={{ fontSize: 14, color: "var(--ink-3)", maxWidth: 460 }}>{body}</div> : null}
      {action ? <div style={{ marginTop: 6 }}>{action}</div> : null}
    </div>
  );
}
