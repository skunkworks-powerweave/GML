// Times on screen are on the programme's clock (India) and say so, whatever zone the server or the
// phone is set to. Stored times stay as they are.

/** i18n-ignore: an IANA time zone id */
export const IST = "Asia/Kolkata";

/** A date and time in the reader's language, e.g. "17 Dec 2026, 3:00 pm IST". */
export function dateTimeIst(at: Date | string, locale: string): string {
  return `${new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", timeZone: IST })} IST`;
}

/** "2026-12-17 14:05 IST" (with seconds for logs) for admin tables and watermarks. India has no summer time. */
export function stampIst(at: Date | string | null | undefined, seconds = false): string {
  if (!at) return "—";
  const ms = new Date(at).getTime();
  if (Number.isNaN(ms)) return String(at);
  return `${new Date(ms + 330 * 60_000).toISOString().slice(0, seconds ? 19 : 16).replace("T", " ")} IST`;
}
