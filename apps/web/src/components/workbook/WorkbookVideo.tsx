"use client";

// A video in the workbook (spec 174, WP 2.2; plan D5, D6, E4): the shared player
// with captions on and a switch, chapters, the transcript and "Read instead"
// beside it. Nothing starts by itself and watching it ticks nothing. A record
// that may no longer be shown leaves a sentence and no address of any file.

import { useRef, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { HlsPlayer } from "@/components/video/HlsPlayer";
import { contentText, TYPED } from "./content";
import type { PlayerMediaLine } from "./Player";

/** Each language in its own words, English first. */
const LANGUAGES = [
  ["en", "English"],
  ["hi", "हिन्दी"],
  ["bo", "བོད་ཡིག"],
] as const;

export function WorkbookVideo({
  mediaId,
  title,
  media,
  locale,
  reviewed,
  unavailable,
  watermark,
  startAt,
  onPosition,
  onRead,
}: {
  mediaId: string;
  title: ReactNode;
  media: PlayerMediaLine | undefined;
  locale: string;
  reviewed?: readonly string[];
  /** What to say instead of the video. */
  unavailable: ReactNode;
  watermark?: string;
  startAt?: number;
  onPosition?: (seconds: number) => void;
  /** Goes to the reading version; without one, "Read instead" opens the transcript. */
  onRead?: () => void;
}) {
  const t = useTranslations("workbook.client");
  const transcript = useRef<HTMLDetailsElement>(null);
  const video = media?.available ? media.videoSubmissionId : null;
  const tracks = LANGUAGES.filter(([lang]) => video && media?.captions?.[lang]?.length).map(([lang, label]) => ({ lang, label, src: `/api/media/captions/${mediaId}?lang=${lang}` }));
  const words = video ? media?.transcript : null;
  const lang = words?.[locale as "en"] ? (locale as "en") : words?.en ? "en" : null;
  // The rights record says what is a demo, never the title.
  const demo = video && /\bDEMO\b/.test(`${media?.licence ?? ""} ${media?.attribution ?? ""}`);

  return (
    <section className="card" data-video={mediaId} style={{ padding: 12, display: "grid", gap: 8, minWidth: 0 }}>
      <h3 style={{ margin: 0, fontSize: 16 }}>{title}</h3>
      {demo ? <p style={{ margin: 0, fontWeight: 600 }}>{t("demoMedia")}</p> : null}
      {video ? (
        <HlsPlayer
          src={`/api/media/playlist/${video}`}
          videoId={video}
          watermark={watermark ?? t("previewMark")}
          captions={tracks.length ? { label: t("captions"), off: t("captionsOff"), tracks } : undefined}
          chapters={media?.chapters?.length ? { label: t("chapters"), list: media.chapters.map((c) => ({ start: c.start, title: contentText(locale, reviewed).plain(c.title) })) } : undefined}
          startAt={startAt}
          onPosition={onPosition}
        />
      ) : (
        unavailable
      )}
      {onRead || lang ? (
        <button
          type="button"
          className="btn"
          style={{ minHeight: 44, justifySelf: "start" }}
          onClick={() => {
            if (onRead) return onRead();
            if (!transcript.current) return;
            transcript.current.open = true;
            transcript.current.querySelector("summary")?.focus();
          }}
        >
          {t("readInstead")}
        </button>
      ) : null}
      {lang ? (
        <details ref={transcript}>
          <summary style={{ padding: "12px 0", cursor: "pointer" }}>{t("transcript")}</summary>
          <div lang={lang} style={TYPED}>
            {words![lang]}
          </div>
        </details>
      ) : null}
      {video && watermark ? <p style={{ margin: 0, fontSize: 13, color: "var(--ink-3)" }}>{t("videoRecorded")}</p> : null}
      {media?.attribution ? <p style={{ margin: 0, fontSize: 13, color: "var(--ink-3)" }}>{media.attribution}</p> : null}
    </section>
  );
}
