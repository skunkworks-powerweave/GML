// How long the phone may show what it holds without contact (plan F10). The
// server says how long, as a span between two of its own times; the phone only
// measures. Its wall clock is not believed backwards: turned back, reading stops
// until the next contact. What she wrote is never locked by this.
//
// shortcut: while the app is closed only the wall clock counts. Somebody who
// turns it back to where it was before every opening is charged only for the
// time the app is open, and can read for longer than allowed. Seeing that needs
// the time since the phone started, which no allowed package gives. Add it if
// that matters: the material is teaching material, and access ends at the next
// contact all the same.

/** `mono` counts from the start of this run of the app (`run` names it) and cannot be set. */
export type Moment = { wall: number; mono: number; run: string };
export type Clock = { allow: number; elapsed: number; wall: number; mono: number; run: string; turnedBack: boolean };

/** A network clock correcting itself by less than this is not somebody turning it back. */
const SLACK_MS = 5 * 60_000;

export const contact = (serverTime: string, offlineUntil: string, at: Moment): Clock => ({
  allow: Math.max(0, Date.parse(offlineUntil) - Date.parse(serverTime)),
  elapsed: 0,
  turnedBack: false,
  ...at,
});

/** The clock as of now. Keep what it returns: it remembers the latest time seen. */
export function tick(clock: Clock, at: Moment): Clock {
  const byWall = Math.max(0, at.wall - clock.wall);
  const byMono = at.run === clock.run ? Math.max(0, at.mono - clock.mono) : 0;
  return {
    allow: clock.allow,
    elapsed: clock.elapsed + Math.max(byWall, byMono),
    wall: Math.max(clock.wall, at.wall),
    mono: at.mono,
    run: at.run,
    turnedBack: clock.turnedBack || at.wall < clock.wall - SLACK_MS,
  };
}

/** Why content is locked, or null while it may be shown. */
export const locked = (clock: Clock): "clock" | "expired" | null => (clock.turnedBack ? "clock" : clock.elapsed > clock.allow ? "expired" : null);

/** When the offline period ends, by the phone's own clock: for "available until". */
export const until = (clock: Clock): number => clock.wall + Math.max(0, clock.allow - clock.elapsed);
