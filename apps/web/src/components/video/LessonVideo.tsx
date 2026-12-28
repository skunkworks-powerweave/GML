"use client";

// The lesson's video, starting where she was on any device (WP 7.3). Her place
// is kept as the workbook keeps it, the furthest point: sent when she pauses or
// leaves the page, and once for each minute of new video, not with every second.

import { startTransition, useCallback, useEffect, useRef, type ComponentProps } from "react";
import { HlsPlayer } from "./HlsPlayer";

type Props = Omit<ComponentProps<typeof HlsPlayer>, "onPosition"> & { save: (seconds: number) => Promise<void> };

export function LessonVideo({ save, startAt, ...player }: Props) {
  const furthest = useRef(startAt ?? 0);
  const sent = useRef(startAt ?? 0);
  const send = useCallback(() => {
    const at = Math.floor(furthest.current);
    if (at <= sent.current) return;
    sent.current = at;
    // It answers nothing. One that failed goes again with the next place.
    startTransition(() => save(at).catch(() => void (sent.current = 0)));
  }, [save]);
  useEffect(() => {
    const hidden = () => {
      if (document.hidden) send();
    };
    window.addEventListener("pagehide", send);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", send);
      document.removeEventListener("visibilitychange", hidden);
      send();
    };
  }, [send]);
  return (
    // The video's own pause handler has told the place by the time the event reaches this one.
    <div onPause={send}>
      <HlsPlayer
        {...player}
        startAt={startAt}
        onPosition={(seconds) => {
          furthest.current = Math.max(furthest.current, seconds);
          if (furthest.current - sent.current >= 60) send();
        }}
      />
    </div>
  );
}
