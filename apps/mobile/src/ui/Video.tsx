// A video: played from the downloaded file, or from the internet while it is not
// on the phone. Captions are drawn from the words the server sends; the
// written text is there for who cannot watch.

import { useState } from "react";
import { Text, View } from "react-native";
import { useEventListener } from "expo";
import { useVideoPlayer, VideoView, type VideoSource } from "expo-video";
import type { PlayResponse } from "@gml/shared/api-contracts/app/media";
import type { VersionResponse } from "@gml/shared/api-contracts/app/versions";
import type { Block, Text as Words } from "@gml/shared/workbook";
import { fromHere, type Place } from "../core/store";
import type { Open } from "../native/app";
import { uriOf } from "../native/files";
import { Button, H, P, s } from "./kit";
import { Download } from "./parts";
import type { App } from "./useApp";

type Medium = VersionResponse["media"][number];
type Shown = Extract<Medium, { available: true }>;
const pick = <T,>(by: Partial<Record<"en" | "hi" | "bo", T>> | null, lang: "en" | "hi" | "bo") => by?.[lang] ?? by?.en;

/** The player of a workbook's video and of an RTT lesson's. */
export function Player({ source, cues, startAt, onSeen, onFail }: { source: VideoSource; cues?: { start: number; end: number; text: string }[]; startAt: number; onSeen: (seconds: number) => void; onFail: () => void }) {
  const [at, setAt] = useState(startAt);
  const player = useVideoPlayer(source, (p) => {
    p.timeUpdateEventInterval = 0.5;
    p.currentTime = startAt;
    // From the internet: she has just pressed play.
    if (typeof source !== "string") p.play();
  });
  useEventListener(player, "timeUpdate", ({ currentTime }) => {
    setAt(currentTime);
    // Her place, kept every quarter of a minute.
    if (Math.floor(currentTime / 15) !== Math.floor(at / 15)) onSeen(Math.floor(currentTime));
  });
  useEventListener(player, "sourceLoad", ({ duration }) => {
    if (fromHere(startAt, duration) !== startAt) player.currentTime = 0;
  });
  useEventListener(player, "playToEnd", () => onSeen(Math.floor(player.duration)));
  useEventListener(player, "statusChange", ({ status }) => status === "error" && onFail());
  const cue = cues?.find((c) => at >= c.start && at < c.end);
  return (
    <View style={{ gap: 8 }}>
      <VideoView player={player} nativeControls contentFit="contain" style={{ width: "100%", aspectRatio: 16 / 9 }} />
      {cue ? (
        <Text accessibilityLiveRegion="none" style={s.p}>
          {cue.text}
        </Text>
      ) : null}
    </View>
  );
}

export function Video({ app, open, block, medium, place, reviewed, writable }: { app: App; open: Open; block: Extract<Block, { type: "video" }>; medium: Medium | undefined; place: Place; reviewed?: readonly string[]; writable: boolean }) {
  const { t } = app;
  const [captions, setCaptions] = useState(true);
  const [transcript, setTranscript] = useState(false);
  /** The address of one that is played from the internet, held for the screen only. `n` counts the tries. */
  const [online, setOnline] = useState<{ n: number; url: string | null; asking?: boolean }>({ n: 0, url: null });
  const title = app.say(block.title as Words, reviewed);
  if (!medium?.available)
    return (
      <View style={{ gap: 8 }}>
        <H small>{title}</H>
        <P soft>{t("activity.unavailable")}</P>
      </View>
    );
  const shown: Shown = medium;
  const file = open.downloads.ready(block.mediaId);
  const startAt = open.account.store.resume(place).video?.[block.mediaId] ?? 0;
  const cues = pick(shown.captions, app.locale);
  const written = pick(shown.transcript, app.locale);
  const mayPlay = !file && !app.lock;
  const source: VideoSource = file && !app.lock ? uriOf(open.account.user.id, file) : mayPlay && online.url ? { uri: online.url, contentType: "hls" } : null;
  const play = async () => {
    const n = online.n + 1;
    setOnline({ n, url: null, asking: true });
    const r = await open.account.api.call("GET", `media/${block.mediaId}/play`);
    setOnline({ n, url: r.status === 200 ? (r.body as PlayResponse).url : null });
  };
  return (
    <View style={{ gap: 8 }}>
      <H small>{title}</H>
      {source ? (
        <Player
          key={file ?? online.n}
          source={source}
          cues={captions ? cues : undefined}
          startAt={startAt}
          onSeen={(seconds) => writable && open.account.store.position(place, { video: { [block.mediaId]: seconds } })}
          onFail={() => setOnline(({ n }) => ({ n, url: null }))}
        />
      ) : (
        <P soft>{t(app.lock ? "content.expired" : shown.offlineAllowed ? "video.download" : "video.online")}</P>
      )}
      {mayPlay && !online.url ? (
        <>
          {online.n && !online.asking ? <P bad>{t("video.playFailed")}</P> : null}
          <Button kind="primary" title={t("video.play")} label={`${t("video.play")}: ${title}`} disabled={!app.online || online.asking} onPress={() => void play()} />
        </>
      ) : null}
      {shown.offlineAllowed ? <Download app={app} open={open} mediaId={block.mediaId} /> : null}
      {source && cues ? <Button title={`${t("video.captions")}: ${captions ? "✓" : t("video.captionsOff")}`} onPress={() => setCaptions(!captions)} /> : null}
      {written ? <Button title={`${t("video.transcript")} ${transcript ? "−" : "+"}`} onPress={() => setTranscript(!transcript)} /> : null}
      {written && transcript ? <P>{written}</P> : null}
      {shown.attribution ? <P soft>{shown.attribution}</P> : null}
    </View>
  );
}
