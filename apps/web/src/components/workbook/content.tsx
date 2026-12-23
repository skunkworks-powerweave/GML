// Workbook content in the reader's language (CONTRACT.md): a language is shown
// only when the definition lists it as reviewed, otherwise English, marked with
// `lang`. Content is always text, never HTML.

import type { ReactNode } from "react";
import { textFor, type Text } from "@gml/shared/workbook";

export function contentText(locale: string, reviewed?: readonly string[]) {
  const plain = (t: Text) => textFor(t, locale, reviewed).text;
  const say = (t: Text): ReactNode => {
    const r = textFor(t, locale, reviewed);
    return r.lang === locale ? r.text : <span lang={r.lang}>{r.text}</span>;
  };
  return { plain, say };
}

/** A text link big enough to tap. */
export const TAP = { display: "inline-flex", alignItems: "center", minHeight: 44 } as const;

/** Text a person typed: its line breaks, and long words that must wrap. */
export const TYPED = { margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const;
