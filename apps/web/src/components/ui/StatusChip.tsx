// A status chip in the design's five tones. Status is always text + colour:
// the label is the caller's own translated string, never a colour alone.
// The tones map onto the .chip classes in globals.css.

import type { ReactNode } from "react";

export type ChipTone = "neutral" | "teal" | "green" | "amber" | "red";

const TONE_CLASS: Record<ChipTone, string> = {
  neutral: "chip",
  teal: "chip chip-indigo",
  green: "chip chip-lichen",
  amber: "chip chip-saffron",
  red: "chip chip-rust",
};

/** The className for a tone, for markup that cannot use the component. */
export function chipClass(tone: ChipTone): string {
  return TONE_CLASS[tone];
}

export function StatusChip({ tone = "neutral", children, title }: { tone?: ChipTone; children: ReactNode; title?: string }) {
  return (
    <span className={TONE_CLASS[tone]} title={title}>
      {children}
    </span>
  );
}
