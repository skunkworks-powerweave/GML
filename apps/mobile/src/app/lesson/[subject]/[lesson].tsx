// One RTT lesson (F16 R3). Its text is drawn as the website draws it: plain
// text with the author's line breaks, never as markup, and nothing in it opens.
// Its video plays here: from the downloaded file, else from the internet.

import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useEventListener } from "expo";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useVideoPlayer, VideoView, type VideoSource } from "expo-video";
import type { RttPlayResponse } from "@gml/shared/api-contracts/app/rtt-media";
import { errorOf } from "../../../core/api";
import type { Open } from "../../../native/app";
import { uriOf } from "../../../native/files";
import { Button, H, P, Row, s, Screen } from "../../../ui/kit";
import { Banners, Download } from "../../../ui/parts";
import { RttTick } from "../../../ui/RttTick";
import { useApp, type App } from "../../../ui/useApp";
import { missing, useOpened } from "../../../ui/useOpened";

const pick = <T,>(by: Partial<Record<"en" | "hi" | "bo", T>> | null | undefined, lang: "en" | "hi" | "bo") => by?.[lang] ?? by?.en;

// shortcut: the player of ui/Video.tsx again, which plays a block of the workbook and keeps its place its own way; make
// them one when that file is next changed.
function Player({ source, cues, startAt, onSeen, onFail }: { source: VideoSource; cues?: { start: number; end: number; text: string }[]; startAt: number; onSeen: (seconds: number) => void; onFail: () => void }) {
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

function LessonVideo({ app, open, lessonId, title }: { app: App; open: Open; lessonId: string; title: string }) {
  const { t } = app;
  const [captions, setCaptions] = useState(true);
  const [transcript, setTranscript] = useState(false);
  /** What was answered when she pressed play, held for the screen only. `n` counts the tries. */
  const [online, setOnline] = useState<{ n: number; play: RttPlayResponse | null; asking?: boolean; gone?: boolean }>({ n: 0, play: null });
  const { store } = open.account;
  /** There when its record says it may be kept. */
  const medium = store.rttMedia().find((m) => m.item === "lesson" && m.itemId === lessonId);
  const file = medium ? open.downloads.ready(medium.id) : null;
  const words = file ? open.downloads.words(medium!.id) : online.play;
  const source: VideoSource = app.lock ? null : file ? uriOf(open.account.user.id, file) : online.play ? { uri: online.play.url, contentType: "hls" } : null;
  const startAt = store.placeOf(lessonId, Math.max(medium?.seconds ?? 0, online.play?.seconds ?? 0), medium?.duration ?? online.play?.duration ?? null);
  const cues = pick(words?.captions, app.locale);
  const written = pick(words?.transcript, app.locale);
  const play = async () => {
    const n = online.n + 1;
    setOnline({ n, play: null, asking: true });
    const r = await open.account.api.call("GET", `rtt/lessons/${lessonId}/play`);
    const gone = r.status === 404 || (r.status === 403 && errorOf(r.body) === "withdrawn");
    setOnline({ n, play: r.status === 200 ? (r.body as RttPlayResponse) : null, gone });
    // What was taken away leaves the phone now, not at the next contact.
    if (gone) void open.downloads.learn();
  };
  return (
    <View style={{ gap: 8 }}>
      {source ? (
        <Player key={file ?? online.n} source={source} cues={captions ? cues : undefined} startAt={startAt} onSeen={(seconds) => store.placeRtt(lessonId, seconds)} onFail={() => setOnline(({ n }) => ({ n, play: null }))} />
      ) : app.lock || online.gone || !app.online ? (
        <P soft>{t(app.lock ? "content.expired" : online.gone ? "activity.unavailable" : medium ? "video.download" : "video.online")}</P>
      ) : null}
      {!file && !app.lock && !online.play && !online.gone ? (
        <>
          {online.n && !online.asking ? <P bad>{t("video.playFailed")}</P> : null}
          <Button kind="primary" title={t("video.play")} label={`${t("video.play")}: ${title}`} disabled={!app.online || online.asking} onPress={() => void play()} />
        </>
      ) : null}
      {medium ? <Download app={app} open={open} mediaId={medium.id} /> : null}
      {source && cues ? <Button title={`${t("video.captions")}: ${captions ? "✓" : t("video.captionsOff")}`} onPress={() => setCaptions(!captions)} /> : null}
      {written ? <Button title={`${t("video.transcript")} ${transcript ? "−" : "+"}`} onPress={() => setTranscript(!transcript)} /> : null}
      {written && transcript ? <P>{written}</P> : null}
    </View>
  );
}

export default function LessonScreen() {
  const { subject, lesson } = useLocalSearchParams<{ subject: string; lesson: string }>();
  const app = useApp();
  const router = useRouter();
  const { t, open, online } = app;
  const got = useOpened(open, online, `${subject}/${lesson}`, (rtt) => rtt.openLesson(subject, lesson));
  useEffect(() => {
    if (online) void open?.downloads.learn();
  }, [online]);
  if (!open) return null;
  const view = app.lock ? null : open.account.rtt.lesson(subject, lesson);
  const kept = view?.kept;
  // A video that may be kept is hers to watch also where the lesson's text is not on the phone.
  const medium = app.lock ? undefined : open.account.store.rttMedia().find((m) => m.item === "lesson" && m.itemId === lesson);
  const video = kept?.video || medium ? <LessonVideo key={lesson} app={app} open={open} lessonId={lesson} title={view?.title ?? medium!.title} /> : null;
  const to = (id: string) => router.replace({ pathname: "/lesson/[subject]/[lesson]", params: { subject, lesson: id } });
  return (
    <Screen>
      <Stack.Screen options={{ title: view?.subjectName ?? medium?.subjectName ?? "" }} />
      <Banners app={app} />
      <P soft>{t("rtt.programme")}</P>
      {!view ? (
        // The whole subject gone says so (F14 row 11).
        app.lock ? null : medium ? (
          <>
            <H>{medium.title}</H>
            {video}
          </>
        ) : (
          <P live>{t(missing(got, open.account.rtt.subject(subject) ? "rtt.lessonGone" : "rtt.gone"))}</P>
        )
      ) : (
        <>
          <H>{view.title}</H>
          <P soft>{`${t("rtt.module", { number: view.moduleSequence, title: view.moduleTitle })} · ${t("rtt.position", { number: view.position, total: view.total })}`}</P>
          {video}
          {!kept ? <P live>{t(missing(got, "rtt.lessonGone"))}</P> : kept.body ? <P>{kept.body}</P> : <P soft>{t("rtt.noBody")}</P>}
          <RttTick app={app} open={open} item="lesson" id={lesson} title={view.title} done={view.done} can={Boolean(open.account.rtt.home()?.subjects.find((s) => s.id === subject)?.progress)} />
          <Row>
            {view.previousId ? <Button title={t("rtt.previous")} onPress={() => to(view.previousId!)} /> : null}
            {view.nextId ? <Button kind="primary" title={t("activity.next")} onPress={() => to(view.nextId!)} /> : null}
          </Row>
          <Button title={t("rtt.backToSubject")} onPress={() => router.dismissTo({ pathname: "/subject/[subject]", params: { subject } })} />
        </>
      )}
    </Screen>
  );
}
