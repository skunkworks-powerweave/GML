// The app's wording. hi and bo are drafts that nobody has checked (me.draft says
// so on the screen); what bo does not have yet is shown in English. The words of
// plan F9 are kept as written there.

import bo from "./bo.json";
import en from "./en.json";
import hi from "./hi.json";

export type Key = keyof typeof en;
export const LOCALES = ["en", "hi", "bo"] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_NAMES: Record<Locale, string> = { en: "English", hi: "हिन्दी", bo: "བོད་ཡིག" };

const WORDS: Record<Locale, Partial<Record<Key, string>>> = { en, hi, bo };

export type Translate = (key: Key, vars?: Record<string, string | number>) => string;
export const translator =
  (locale: Locale): Translate =>
  (key, vars) =>
    (WORDS[locale][key] ?? en[key]).replace(/\{(\w+)\}/g, (all, name: string) => String(vars?.[name] ?? all));
