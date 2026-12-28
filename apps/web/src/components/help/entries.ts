"use server";

// The help articles, fetched by the help panel when it first opens.
//
// They are most of the help namespace -- every article, in Devanagari or
// Tibetan at three bytes a character -- and most visits never open the panel,
// so they are not part of the strings every page hands the browser
// (clientMessages in i18n/config). useHelpEntries asks for them once per
// language and keeps them.

import { loadMessages, normalizeLocale } from "@/i18n/config";
import { whatsappPhoneForUsers } from "@/lib/env";

export type HelpEntryText = { title: string; short: string; long?: string };

/**
 * Every help article in `locale` (English wherever one is not translated). Without WhatsApp on this
 * deployment, the one about sending videos over it is left out: the number it speaks of does not exist.
 */
export async function helpEntries(locale: string): Promise<Record<string, HelpEntryText>> {
  const help = loadMessages(normalizeLocale(locale)).help as { entries?: Record<string, HelpEntryText> };
  const { whatsapp_ingest, ...rest } = help.entries ?? {};
  return whatsapp_ingest && whatsappPhoneForUsers() ? { ...rest, whatsapp_ingest } : rest;
}
