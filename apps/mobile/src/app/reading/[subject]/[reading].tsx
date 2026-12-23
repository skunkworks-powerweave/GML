// A reading's PDF inside the app (plan F10), with who reads it and the day over
// every page, as the website marks it. Nothing here shares it, opens it elsewhere
// or prints it. A downloaded one is read from its file; any other is fetched into
// the app's cache and is there only while this screen is open.

import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import PdfRendererView from "react-native-pdf-renderer";
import { readPdf } from "../../../core/downloads";
import { stamp } from "../../../core/words";
import { readCache, uriOf } from "../../../native/files";
import { colors, H, P, s } from "../../../ui/kit";
import { Banners, Download } from "../../../ui/parts";
import { months, useApp } from "../../../ui/useApp";

export default function ReadingScreen() {
  const { subject, reading } = useLocalSearchParams<{ subject: string; reading: string }>();
  const app = useApp();
  const { t, open, online } = app;
  const [read, setRead] = useState<Awaited<ReturnType<typeof readPdf>> | null>(null);
  const [broken, setBroken] = useState(false);
  /** There when its record says it may be kept. */
  const medium = open?.account.store.rttMedia().find((m) => m.item === "reading" && m.itemId === reading);
  const file = medium ? open!.downloads.ready(medium.id) : null;
  const cached = read && "uri" in read ? read.uri : null;
  const ask = Boolean(open) && !app.lock && !file && !cached && online;

  useEffect(() => {
    if (online) void open?.downloads.learn();
  }, [online]);
  useEffect(() => {
    let current = true;
    if (ask) {
      setRead(null);
      void readPdf(open!.account.api, reading, readCache, () => current).then((r) => current && setRead(r));
    }
    return () => {
      current = false;
    };
  }, [reading, ask]);
  // Gone when the screen closes.
  useEffect(() => () => readCache.clear(), []);

  if (!open) return null;
  const kept = app.lock ? null : open.account.rtt.subject(subject);
  const title = app.lock ? null : (kept?.readings.find((r) => r.id === reading)?.title ?? medium?.title);
  const source = app.lock ? null : (cached ?? (file ? uriOf(open.account.user.id, file) : null));
  const why = app.lock
    ? "content.expired"
    : source
      ? broken
        ? "rtt.pdfFailed"
        : null
      : read && "why" in read && read.why !== "offline"
        ? read.why === "gone"
          ? "activity.unavailable"
          : "error.unavailable"
        : online
          ? "sync.busy"
          : "rtt.notOnPhone";
  const mark = stamp(open.account.user, new Date(), months(t));
  return (
    <View style={s.screen}>
      <Stack.Screen options={{ title: kept?.name ?? medium?.subjectName ?? "" }} />
      {/* Scrolls by itself, so that large text never pushes the pages off the screen. */}
      <ScrollView style={own.head} contentContainerStyle={own.headContent}>
        <Banners app={app} />
        {title ? <H small>{title}</H> : null}
        {why ? <P live>{t(why)}</P> : null}
        {medium && !app.lock ? <Download app={app} open={open} mediaId={medium.id} /> : null}
      </ScrollView>
      {source && !broken ? (
        <View style={s.grow}>
          <PdfRendererView key={source} source={source} style={s.grow} onError={() => setBroken(true)} />
          {/* Over the pages, and touches go through it. */}
          <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={own.marks}>
            {[0, 1, 2, 3].map((n) => (
              <Text key={n} allowFontScaling={false} style={own.mark}>
                {mark}
              </Text>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const own = StyleSheet.create({
  head: { flexGrow: 0, maxHeight: "40%" },
  headContent: { padding: 16, gap: 12 },
  marks: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, justifyContent: "space-evenly", overflow: "hidden" },
  mark: { fontSize: 15, color: colors.ink, opacity: 0.2, textAlign: "center", transform: [{ rotate: "-24deg" }] },
});
