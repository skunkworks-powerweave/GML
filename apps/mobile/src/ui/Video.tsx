// A video: played from the downloaded file only. Captions are drawn from the
// words the server sends; the written text is there for who cannot watch.

import { useState } from "react";
import { Text, View } from "react-native";
import { useEventListener } from "expo";
import { useVideoPlayer, VideoView } from "expo-video";
import type { VersionResponse } from "@gml/shared/api-contracts/app/versions";
import type { Block, Text as Words } from "@gml/shared/workbook";
import type { Place } from "../core/store";
import type { Open } from "../native/app";
import { uriOf } from "../native/files";
import { Button, H, P, s } from "./kit";
import { Download } from "./parts";
import type { App } from "./useApp";

type Medium = VersionResponse["media"][number];
type Shown = Extract<Medium, { available: true }>;
const pick = <T,>(by: Partial<Record<"en" | "hi" | "bo", T>> | null, lang: "en" | "hi" | "bo") => by?.[lang] ?? by?.en;

function Player({ uri, cues, startAt, onSeen }: { uri: string; cues?: { start: number; end: number; text: string }[]; startAt: number; onSeen: (seconds: number) => void }) {
  const [at, setAt] = useState(startAt);
  const player = useVideoPlayer(uri, (p) => {
    p.timeUpdateEventInterval = 0.5;
    p.currentTime = startAt;
  });
  useEventListener(player, "timeUpdate", ({ currentTime }) => {
    setAt(currentTime);
    // Her place, kept every quarter of a minute.
    if (Math.floor(currentTime / 15) !== Math.floor(at / 15)) onSeen(Math.floor(currentTime));
  });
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
  return (
    <View style={{ gap: 8 }}>
      <H small>{title}</H>
      {file && !app.lock ? (
        <Player
          key={file}
          uri={uriOf(open.account.user.id, file)}
          cues={captions ? cues : undefined}
          startAt={startAt}
          onSeen={(seconds) => writable && open.account.store.position(place, { video: { [block.mediaId]: seconds } })}
        />
      ) : (
        <P soft>{t(app.lock ? "content.expired" : shown.offlineAllowed ? "video.download" : "video.website")}</P>
      )}
      <Download app={app} open={open} mediaId={block.mediaId} />
      {file && cues ? <Button title={`${t("video.captions")}: ${captions ? "✓" : t("video.captionsOff")}`} onPress={() => setCaptions(!captions)} /> : null}
      {written ? <Button title={`${t("video.transcript")} ${transcript ? "−" : "+"}`} onPress={() => setTranscript(!transcript)} /> : null}
      {written && transcript ? <P>{written}</P> : null}
      {shown.attribution ? <P soft>{shown.attribution}</P> : null}
    </View>
  );
}
