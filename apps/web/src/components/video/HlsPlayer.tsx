"use client";

// HLS video player with watermark overlay (SM-4 deterrence) and signed-URL refresh.
//
// WHICH ENGINE PLAYS (see playbackPath). hls.js, wherever it can run -- every
// browser with Media Source Extensions, iOS 17.1+ included -- and the
// browser's native HLS only where it cannot (iOS before 17.1). The player used
// to go native whenever canPlayType("application/vnd.apple.mpegurl") was
// non-empty, and current desktop and Android Chrome answer "maybe". The
// playlist is same-origin (/api/media/playlist/<id>), every segment line in it
// a signed Storage URL on another origin, and Chrome's native player failed
// the stream with MEDIA_ERR_SRC_NOT_SUPPORTED: no transcoded video played in
// Chrome, and the message that followed blamed the connection. hls.js fetches
// segments with CORS, which Storage answers (Access-Control-Allow-Origin: *);
// tests/behaviour/hls-source-selection.test.ts runs this choice.
//
// Spec 132 (Workflow Run 11 frontend-parity) — adds the speed + quality
// control row that the JSX prototype (LMS GML Frontend/videos.jsx lines
// 169-191) renders below the video. The prototype has 0.75× / 1× / 1.5×
// speed buttons + a 480p quality chip + a CC chip; we ship 1× / 1.25× /
// 1.5× / 2× (the four most-asked speeds from the demo dataset) and a
// quality dropdown with only Auto + 480p because spec 041 dropped the
// 720p ladder. The 720p row is rendered disabled with a tooltip so an
// operator who reads the source sees *why* it's gone.
//
// Speed controls live on `video.playbackRate` directly — hls.js streams
// that through to the underlying MediaSource without re-fetching the
// segment, so changing speed is instant and works on both the hls.js
// path and the Safari native-HLS path.
//
// Quality controls live on `hls.currentLevel`: -1 = auto-select per
// ABR algorithm, otherwise the index of a rendition. The transcoder writes a
// 240p / 360p / 480p ladder (apps/worker/src/encode.ts), so the menu is built
// from the renditions the stream actually offers once hls.js has parsed it --
// "480p" used to set currentLevel = 0, which in a ladder is 240p. A video
// transcoded before the ladder has one rendition and no master playlist, so
// hls.js knows nothing of its size and the menu offers only Auto (which is
// that rendition). 720p stays a disabled option: 480p is the ceiling (SM-4).

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  attachHls,
  attachNative,
  createPlaybackRecovery,
  type FailReason,
  type HlsLike,
  type PlaybackRecovery,
} from "@/lib/video/playback-recovery";

type Level = { width: number; height: number };

/**
 * Why the player shows a message instead of the picture: a reason the recovery
 * policy gave up for, a browser that can play HLS neither way ("unsupported":
 * it is the browser, not the connection), or hls.js failing to load. The
 * words are video.client.player.*, in the viewer's language.
 */
type PlayerFailure = { reason: FailReason | "unsupported" } | { reason: "load"; detail: string };

/**
 * A rendition's label: its SHORT side, so a portrait 480x854 rung is "480p".
 * Null when the stream does not say how big it is. hls.js takes a level's size
 * only from a master playlist's RESOLUTION, and a bare media playlist (every
 * video transcoded before the ladder) is one level of size 0x0 -- which this
 * used to label "0p".
 */
function label(l: Level): string | null {
  const short = Math.min(l.width || l.height, l.height || l.width);
  return short > 0 ? `${short}p` : null;
}

/** The quality menu's rendition entries, in the stream's own order (lowest first). */
export function renditionOptions(levels: Level[]): string[] {
  return levels.map(label).filter((l): l is string => l !== null);
}

/** hls.currentLevel for a menu choice: -1 for Auto, else that rendition's index. */
export function levelIndexFor(levels: Level[], choice: string): number {
  if (choice === "auto") return -1;
  return levels.findIndex((l) => label(l) === choice);
}

export type PlaybackPath = "hls.js" | "native" | "unsupported";

/**
 * The engine for this browser: hls.js whenever Hls.isSupported(), else native
 * HLS when the element claims it (canPlayType's answer, "" for no), else none.
 * A native "maybe" never outranks hls.js -- Chrome says "maybe" and then
 * cannot play the stream.
 */
export function playbackPath(hlsSupported: boolean, nativeHls: string): PlaybackPath {
  if (hlsSupported) return "hls.js";
  return nativeHls !== "" ? "native" : "unsupported";
}

/**
 * Whether this browser has a MediaSource of any kind -- hls.js's own first
 * test (ManagedMediaSource is iOS 17.1+'s). Without one hls.js cannot run, so
 * its bundle is not fetched: an older iPhone on a 2G link starts its native
 * player at once instead of first downloading a library it cannot use.
 */
function hasMediaSource(): boolean {
  const g = globalThis as Record<string, unknown>;
  return Boolean(g.ManagedMediaSource || g.MediaSource || g.WebKitMediaSource);
}

/**
 * hls.js empties every text track of the video when it loads a playlist, also tracks it did not make: captions of ours
 * that arrived before the playlist, or were there when a link was signed again, were gone. With captions of our own the
 * part of it that handles captions inside the stream is left out.
 */
export const hlsConfig = (ownCaptions: boolean) => ({
  // Low-bandwidth-friendly defaults
  maxBufferLength: 30,
  backBufferLength: 30,
  lowLatencyMode: false,
  ...(ownCaptions ? { timelineController: undefined } : {}),
});

type HlsPlayerProps = {
  /** Pre-signed master playlist URL — /api/media/<token>. Refresh from server before expiry. */
  src: string;
  /**
   * Called when playback fails in a way that a freshly-signed playlist would
   * fix. OPTIONAL, AND IT DEFAULTS TO SOMETHING THAT WORKS -- the only call
   * site never passed one, so every expiry was terminal: a mentor who paused a
   * 40-minute lesson video and came back found a dead player and the message
   * "Playback error: networkError". `src` already points at
   * /api/media/playlist/<id>, which re-signs every segment on each request, so
   * the default simply re-requests it past the browser cache. A page can still
   * override this, but it can no longer forget it.
   */
  onRefresh?: () => Promise<string>;
  /** Watermark text (e.g. "Dr. Anjali Bhatt · 2026-05-20 16:48"). Required for SM-4 compliance. */
  watermark: string;
  /** Poster URL (signed). Optional. */
  poster?: string;
  /** Track ID for audit; emitted on play/pause events. */
  videoId?: string;
  /** WebVTT caption tracks and the words of the switch. The first is on to start with. */
  captions?: { label: string; off: string; tracks: { lang: string; label: string; src: string }[] };
  chapters?: { label: string; list: { start: number; title: string }[] };
  /** Where to start the first time, in seconds. It does not start playing. */
  startAt?: number;
  /** Told where the viewer is: at most every few seconds while it plays, and on pause. */
  onPosition?: (seconds: number) => void;
};

const POSITION_MS = 5000;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

// Speed presets — match the prototype set with one tweak: drop the
// 0.75× option (rarely used on lesson video) and add 1.25× + 2× to
// cover the mentor "skim ahead" workflow.
const SPEED_PRESETS = [1, 1.25, 1.5, 2] as const;

export function HlsPlayer({ src, onRefresh, watermark, poster, videoId, captions, chapters, startAt, onPosition }: HlsPlayerProps) {
  const t = useTranslations("video.client");
  const tAction = useTranslations("action");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // Where the viewer was when the stream died. A refresh swaps the source,
  // which resets currentTime to 0, so without this a re-sign at minute 38 of a
  // 40-minute lesson silently restarted it from the beginning -- worse, on a
  // Ladakh connection, than the error it replaced.
  const resumeAtRef = useRef<number>(0);
  const hlsRef = useRef<{ destroy: () => void; currentLevel?: number; levels?: Level[] } | null>(null);
  // The renditions of the current stream, once hls.js has read its playlist.
  const [levels, setLevels] = useState<Level[]>([]);
  const recoveryRef = useRef<PlaybackRecovery>(createPlaybackRecovery());
  const [currentSrc, setCurrentSrc] = useState(src);

  // Re-request the same server route, past the HTTP cache. The route mints new
  // signed segment URLs on every call, so this is a re-sign.
  const refreshSrc = useCallback(async (): Promise<string> => {
    if (onRefresh) return onRefresh();
    const base = src.split("#")[0]!;
    return `${base}${base.includes("?") ? "&" : "?"}r=${Date.now()}`;
  }, [onRefresh, src]);
  // Why playback has given up, when it has. A signed-out viewer is also
  // offered sign-in, which comes back to this video.
  const [failure, setFailure] = useState<PlayerFailure | null>(null);
  const [playbackRate, setPlaybackRateState] = useState<number>(1);
  const [quality, setQuality] = useState<string>("auto");
  const [caption, setCaption] = useState<string | null>(captions?.tracks[0]?.lang ?? null);
  const startedRef = useRef(false);
  const saidAtRef = useRef(0);

  const captioned = Boolean(captions);
  function showCaption(video: HTMLVideoElement | null) {
    if (!captions) return;
    for (const track of Array.from(video?.textTracks ?? [])) track.mode = track.language === caption ? "showing" : "disabled";
  }
  useEffect(() => showCaption(videoRef.current), [caption, currentSrc]); // eslint-disable-line react-hooks/exhaustive-deps

  function loaded(video: HTMLVideoElement) {
    // Once: after a re-sign the effect below puts her back. Not within the last seconds: there is nothing left to see.
    if (!startedRef.current && startAt && video.currentTime < 1 && startAt < video.duration - 5) video.currentTime = startAt;
    startedRef.current = true;
    showCaption(video);
  }

  function say(video: HTMLVideoElement, now: boolean) {
    if (!onPosition || !(video.currentTime >= 1) || (!now && Date.now() - saidAtRef.current < POSITION_MS)) return;
    saidAtRef.current = Date.now();
    onPosition(Math.floor(video.currentTime));
  }

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    let detach: (() => void) | undefined;

    // Restore the position a refresh interrupted. Fires once per source load;
    // resumeAtRef is cleared so an ordinary replay is not hijacked.
    const onLoaded = () => {
      if (resumeAtRef.current > 0) {
        video.currentTime = resumeAtRef.current;
        resumeAtRef.current = 0;
        void video.play().catch(() => undefined);
      }
    };
    video.addEventListener("loadedmetadata", onLoaded);

    // What happens when playback dies is lib/video/playback-recovery.ts, on
    // both branches: bounded re-signs with backoff, and a message saying why
    // when a re-sign cannot help (signed out, no access, output missing). It
    // used to re-sign on EVERY fatal error, forever, and show nothing. The
    // policy lives in a ref, so its budget survives the effect re-run that
    // each new source causes.
    const hooks = {
      src: currentSrc,
      refreshSrc,
      onSource: setCurrentSrc,
      onFail: (reason: FailReason) => {
        if (cancelled) return;
        setFailure({ reason });
      },
      resumeAt: resumeAtRef,
      policy: recoveryRef.current,
    };

    const nativeHls = video.canPlayType("application/vnd.apple.mpegurl");
    // Where hls.js cannot run the choice is made now, without its bundle.
    // Native is iOS before 17.1 here; this branch once had no error handling
    // at all, and iOS is a primary target (field mentors watch on phones).
    const withoutHlsJs = (path: PlaybackPath) => {
      if (path === "native") detach = attachNative(video, hooks);
      else setFailure({ reason: "unsupported" });
    };
    if (!hasMediaSource()) {
      withoutHlsJs(playbackPath(false, nativeHls));
    } else {
      // Lazy-load hls.js so it doesn't bloat first paint.
      // Spec 156 (Run 14 audit-closure MEDIUM): chain a .catch so a
      // bundle-load failure surfaces as a user-visible error instead of a
      // silent black <video> element. Otherwise the dynamic import rejects,
      // nothing renders, and the user has no idea why the player is dead.
      import("hls.js")
        .then(({ default: Hls }) => {
          if (cancelled) return;
          const path = playbackPath(Hls.isSupported(), nativeHls);
          if (path !== "hls.js") {
            withoutHlsJs(path);
            return;
          }
          const hls = new Hls(hlsConfig(captioned));
          // The renditions this stream offers, for the quality menu.
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            setLevels(hls.levels.map((l) => ({ width: l.width, height: l.height })));
          });
          hlsRef.current = hls;
          detach = attachHls(video, hls as unknown as HlsLike, Hls.Events.ERROR, hooks);
        })
        .catch((err) => {
          if (!cancelled) setFailure({ reason: "load", detail: String(err) });
        });
    }

    return () => {
      cancelled = true;
      video.removeEventListener("loadedmetadata", onLoaded);
      detach?.();
      hlsRef.current = null;
    };
  }, [currentSrc, refreshSrc, captioned]);

  // Apply playbackRate every time it changes. hls.js + native HLS both
  // honour the property without re-loading the stream.
  function applyPlaybackRate(rate: number) {
    setPlaybackRateState(rate);
    const v = videoRef.current;
    if (v) v.playbackRate = rate;
  }

  // Apply quality change. -1 = auto (ABR), otherwise the chosen rendition. On
  // native HLS (iOS before 17.1) hlsRef is null and the menu offers only Auto:
  // Safari switches renditions by itself and exposes no way to pin one.
  function applyQuality(next: string) {
    setQuality(next);
    const hls = hlsRef.current;
    if (!hls) return;
    hls.currentLevel = levelIndexFor(levels, next);
  }

  // Emit audit events (the server records `video.play`/`video.pause`)
  function logEvent(kind: "play" | "pause" | "ended") {
    if (!videoId) return;
    void fetch(`/api/videos/${encodeURIComponent(videoId)}/event`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, t: videoRef.current?.currentTime ?? 0 }),
      keepalive: true,
    }).catch(() => undefined);
  }

  return (
    <div>
      <div
        style={{
          position: "relative",
          width: "100%",
          aspectRatio: "16 / 9",
          background: "#000",
          borderRadius: "var(--r-3)",
          overflow: "hidden",
        }}
      >
        {/* crossOrigin: a native player fetches media itself, and the segments
            are on Storage's origin, which answers CORS. The same-origin
            playlist route still gets its cookies ("anonymous" withholds them
            only cross-origin). hls.js plays from a blob: URL, unaffected. */}
        <video
          ref={videoRef}
          crossOrigin="anonymous"
          controls
          playsInline
          poster={poster}
          onLoadedMetadata={(e) => loaded(e.currentTarget)}
          onTimeUpdate={(e) => say(e.currentTarget, false)}
          onPlay={() => logEvent("play")}
          onPause={(e) => {
            logEvent("pause");
            if (onPosition) say(e.currentTarget, true);
          }}
          onEnded={() => logEvent("ended")}
          style={{
            width: "100%",
            height: "100%",
            background: "#000",
            // Block right-click on the <video> element itself
            pointerEvents: "auto",
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {captions?.tracks.map((c, i) => (
            <track key={c.lang} kind="captions" src={c.src} srcLang={c.lang} label={c.label} default={i === 0} />
          ))}
        </video>

        {/* Watermark overlay — user · timestamp burned into the viewport (SM-4 deterrence) */}
        <div
          aria-hidden
          style={{
            position: "absolute",
            right: 12,
            top: 12,
            padding: "4px 8px",
            background: "rgba(0, 0, 0, 0.45)",
            color: "rgba(255, 255, 255, 0.85)",
            fontFamily: "var(--mono)",
            fontSize: 10,
            letterSpacing: "0.05em",
            borderRadius: "var(--r-2)",
            mixBlendMode: "screen",
            pointerEvents: "none",
            userSelect: "none",
          }}
        >
          {watermark}
        </div>

        {/* role="alert": the message replaces the picture, so a screen reader
            must hear it; it is rendered once, when playback has given up. */}
        {failure ? (
          <div
            role="alert"
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--paper)",
              background: "rgba(0,0,0,0.7)",
              fontSize: 13,
              padding: 16,
              textAlign: "center",
            }}
          >
            <div>
              {failure.reason === "load"
                ? t("player.loadFailed", { error: failure.detail })
                : t(`player.failure.${failure.reason}`)}
              {failure.reason === "signed_out" ? (
                <>
                  {" "}
                  <a
                    href={`/login?from=${encodeURIComponent(videoId ? `/videos/${videoId}` : "/videos")}`}
                    style={{ color: "var(--paper)", textDecoration: "underline" }}
                  >
                    {tAction("signIn")}
                  </a>
                </>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {/* Player controls — speed + quality. JSX prototype lines 169-191.
          Both rows wrap: speed and quality side by side are ~400 px, wider
          than the player on a phone. */}
      <div
        className="player-controls"
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 8,
          marginTop: 10,
          fontSize: 12,
        }}
        data-testid="player-controls"
      >
        <span style={{ color: "var(--ink-3)", fontSize: 11 }}>{t("player.speed")}</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }} role="group" aria-label={t("player.speedGroup")}>
          {SPEED_PRESETS.map((rate) => {
            const isActive = playbackRate === rate;
            return (
              <button
                key={rate}
                type="button"
                onClick={() => applyPlaybackRate(rate)}
                className="btn btn-sm"
                aria-pressed={isActive}
                data-testid={`speed-${rate}x`}
                style={{
                  background: isActive ? "var(--ink)" : "transparent",
                  color: isActive ? "var(--paper)" : "var(--ink-2)",
                  borderColor: isActive ? "var(--ink)" : "var(--line)",
                }}
              >
                {rate}×
              </button>
            );
          })}
        </div>

        {captions?.tracks.length ? (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 4 }} role="group" aria-label={captions.label}>
            <span style={{ color: "var(--ink-3)", fontSize: 11 }}>{captions.label}</span>
            {[{ lang: null, label: captions.off }, ...captions.tracks].map((c) => {
              const isActive = caption === c.lang;
              return (
                <button
                  key={c.lang ?? "off"}
                  type="button"
                  onClick={() => setCaption(c.lang)}
                  className="btn btn-sm"
                  aria-pressed={isActive}
                  style={{
                    minHeight: 44,
                    background: isActive ? "var(--ink)" : "transparent",
                    color: isActive ? "var(--paper)" : "var(--ink-2)",
                    borderColor: isActive ? "var(--ink)" : "var(--line)",
                  }}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        ) : null}

        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
          <label htmlFor="hls-quality" style={{ color: "var(--ink-3)", fontSize: 11 }}>
            {t("player.quality")}
          </label>
          <select
            id="hls-quality"
            value={quality}
            onChange={(e) => applyQuality(e.target.value)}
            className="btn btn-sm"
            data-testid="quality-select"
            style={{ padding: "2px 6px" }}
          >
            <option value="auto">{t("player.auto")}</option>
            {renditionOptions(levels).map((label) => (
              <option key={label} value={label}>
                {label}
              </option>
            ))}
            <option value="720p" disabled title={t("player.notProduced")}>
              {t("player.notAvailable")}
            </option>
          </select>
        </div>
      </div>

      {chapters?.list.length ? (
        <nav aria-label={chapters.label} style={{ marginTop: 10 }}>
          <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: 6 }}>
            {chapters.list.map((c) => (
              <li key={c.start}>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ minHeight: 44, textAlign: "start" }}
                  onClick={() => {
                    if (videoRef.current) videoRef.current.currentTime = c.start;
                  }}
                >
                  {clock(c.start)} {c.title}
                </button>
              </li>
            ))}
          </ol>
        </nav>
      ) : null}
    </div>
  );
}
