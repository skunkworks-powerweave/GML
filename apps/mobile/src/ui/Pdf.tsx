// A PDF inside the app (plan F10), with who reads it and the day over every page,
// as the website marks it. Nothing here shares it, opens it elsewhere or prints
// it. A downloaded one is read from its file; any other is fetched into the app's
// cache and is there only while its screen is open.

import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import PdfRendererView from "react-native-pdf-renderer";
import { readPdf } from "../core/downloads";
import { stamp } from "../core/words";
import type { Open } from "../native/app";
import { readCache, uriOf } from "../native/files";
import { Button, colors, H, P, s } from "./kit";
import { Banners, Download } from "./parts";
import { months, type App } from "./useApp";

/** `path`: where the server has it. `kept`: its rights record, when that says it may stay on the phone. */
export function Pdf({ app, open, path, kept, title }: { app: App; open: Open; path: string; kept?: string; title?: string }) {
  const { t, online } = app;
  const [read, setRead] = useState<Awaited<ReturnType<typeof readPdf>> | null>(null);
  const [broken, setBroken] = useState(false);
  const [tries, setTries] = useState(0);
  const file = kept ? open.downloads.ready(kept) : null;
  const cached = read && "uri" in read ? read.uri : null;
  const ask = !app.lock && !file && !cached && online;

  useEffect(() => {
    let current = true;
    if (ask) {
      setRead(null);
      void readPdf(open.account.api, path, readCache, () => current).then((r) => current && setRead(r));
    }
    return () => {
      current = false;
    };
  }, [path, ask, tries]);
  // Gone when the screen closes.
  useEffect(() => () => readCache.clear(), []);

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
      {/* Scrolls by itself, so that large text never pushes the pages off the screen. */}
      <ScrollView style={own.head} contentContainerStyle={own.headContent}>
        <Banners app={app} />
        {title && !app.lock ? <H small>{title}</H> : null}
        {why ? <P live>{t(why)}</P> : null}
        {why === "error.unavailable" ? <Button title={t("practice.again")} onPress={() => setTries(tries + 1)} /> : null}
        {kept && !app.lock ? <Download app={app} open={open} mediaId={kept} /> : null}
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
