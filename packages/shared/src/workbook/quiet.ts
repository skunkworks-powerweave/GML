/** 07:00 in India after `now`, or null when a phone may be disturbed now: a push from the server and a reminder of the phone itself. */
export function quietUntil(now: Date): Date | null {
  const offset = 330 * 60_000;
  const india = new Date(now.getTime() + offset);
  const hour = india.getUTCHours();
  if (hour >= 7 && hour < 21) return null;
  const day = india.getUTCDate() + (hour >= 21 ? 1 : 0);
  return new Date(Date.UTC(india.getUTCFullYear(), india.getUTCMonth(), day, 7) - offset);
}
