import { useSyncExternalStore } from "react";
import { textFor, type Text } from "@gml/shared/workbook";
import { locked } from "../core/offline";
import { translator } from "../i18n";
import { locale, moment, open, snapshot, subscribe } from "../native/app";
import { network } from "../native/network";

/** What every screen needs, drawn again when anything changes. */
export function useApp() {
  useSyncExternalStore(subscribe, snapshot);
  const now = open();
  const lang = locale();
  const t = translator(lang);
  const clock = now?.account.store.clock(moment());
  return {
    t,
    locale: lang,
    open: now,
    online: network.online,
    /** Why content may not be shown: her account is off, or the offline period is over, or the clock was turned back. */
    lock: now?.runner.blocked === "locked" ? ("account" as const) : clock ? locked(clock) : null,
    clock,
    /** Content in her language where it has been reviewed, else English. */
    say: (text: Text, reviewed?: readonly string[]) => textFor(text, lang, reviewed).text,
  };
}
export type App = ReturnType<typeof useApp>;
export const months = (t: App["t"]) => t("months").split(",");
