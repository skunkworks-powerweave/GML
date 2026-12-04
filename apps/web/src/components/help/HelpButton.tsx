"use client";

// The help system's visible entry point in the desktop top bar.
//
// HelpPanel (spec 122) was mounted on every authenticated page with no control
// that opened it: its only trigger was the `?` keyboard shortcut, which nobody
// is told about until the panel is already open, and which does not exist on
// a phone at all. The four components built to open it (HelpTip, HelpDot,
// HelpHeadbtn, useHelpShortcut) had zero call sites. This button, and the
// mobile FAB beside the bottom tabs, are the two ways in.
//
// No state and no hooks: a click dispatches the shared `gml:open-help` event
// that HelpPanel listens for, opening the browse view (topic null).

import { openHelp } from "./HelpPanel";
import { Icon } from "@/components/nav/Icon";

export function HelpButton({ label }: { label: string }) {
  return (
    <button
      type="button"
      onClick={() => openHelp(null)}
      aria-label={label}
      title={label}
      data-help-open=""
      // The Goldenmile "LMS Guide" control: the teal-tint button that opens
      // the Guide. Icon only, so what it is called ("Help") is all it says.
      style={{
        width: 38,
        height: 38,
        borderRadius: 9,
        border: "1px solid #cfe3e3",
        background: "var(--teal-tint-2)",
        color: "var(--teal-deep)",
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        lineHeight: 1,
        padding: 0,
      }}
    >
      <Icon name="help" size={18} stroke={1.7} />
    </button>
  );
}
