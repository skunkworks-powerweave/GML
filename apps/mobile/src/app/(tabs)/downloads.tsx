// Downloads and sync: what is waiting, when GML was last heard from, whole modules, the videos, and RTT by subject.

import { useEffect, useState } from "react";
import { Switch, View } from "react-native";
import { useRouter } from "expo-router";
import type { Text } from "@gml/shared/workbook";
import { moduleMedia, spaceByModule, when } from "../../core/words";
import { Button, Card, H, P, Row, Screen } from "../../ui/kit";
import { Banners, Download, megabytes, Unsent, whyFailed } from "../../ui/parts";
import { months, useApp } from "../../ui/useApp";

export default function Downloads() {
  const app = useApp();
  const { t, open } = app;
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  useEffect(() => {
    if (app.online) void open?.downloads.learn();
  }, [app.online]);
  if (!open) return null;
  const { store } = open.account;
  const sync = async () => {
    setBusy(true);
    await open.runner.now();
    setBusy(false);
  };
  const last = store.lastContact();
  const wifiOnly = store.setting<boolean>("wifiOnly") ?? true;
  const titles = store.mediaTitles();
  const videos = store.media().filter((m) => m.kind === "video" && m.offlineAllowed && !m.item);
  const rtt = store.rttMedia();
  const subjects = [...new Map(rtt.map((m) => [m.subjectId, m.subjectName]))];
  const used = store.files().reduce((sum, f) => sum + (f.done ? f.bytes : 0), 0);
  const keepable = new Set(store.media().filter((m) => m.offlineAllowed && m.download).map((m) => m.id));
  const modules = moduleMedia(store).filter((m) => m.media.some((id) => keepable.has(id)));

  return (
    <Screen onRefresh={() => void sync()} refreshing={busy}>
      <Banners app={app} />
      <P>{t(app.online ? "sync.online" : "sync.offline")}</P>
      <P soft>{last ? t("sync.last", { date: when(last, months(t)) }) : t("sync.never")}</P>
      <P>{t("sync.count", { count: store.unsent() })}</P>
      <Button kind="primary" title={t(busy ? "sync.busy" : "sync.now")} disabled={busy || !app.online} onPress={() => void sync()} />
      <Unsent app={app} open={open} />

      <Row>
        <Switch accessibilityLabel={t("sync.wifiOnly")} value={wifiOnly} onValueChange={(v) => (store.set("wifiOnly", v), void open.downloads.resume())} />
        <P>{t("sync.wifiOnly")}</P>
      </Row>

      {modules.length ? <H>{t("sync.modules")}</H> : null}
      {modules.map((m) => {
        const title = app.say(m.title as Text, m.reviewed);
        const { ids, bytes } = open.downloads.missing(m.media);
        const failed = m.media.map((id) => open.downloads.state(id)).find((s) => s.is === "failed");
        const get = t("download.module", { size: megabytes(bytes) });
        return (
          <Card key={m.id}>
            <H small>{title}</H>
            {failed?.is === "failed" ? <P bad>{t(whyFailed(failed.error))}</P> : null}
            {open.downloads.waiting(m.media) ? (
              <Row>
                <P live>{t("sync.size", { size: megabytes(bytes) })}</P>
                <Button title={t("download.stop")} label={`${t("download.stop")}: ${title}`} onPress={() => open.downloads.halt(m.media)} />
              </Row>
            ) : ids.length ? (
              <Button kind="primary" title={get} label={`${get}: ${title}`} onPress={() => void open.downloads.all(m.media)} />
            ) : (
              <P soft>{t("download.moduleDone")}</P>
            )}
          </Card>
        );
      })}

      {videos.length || !rtt.length ? <H>{t("sync.videos")}</H> : null}
      {!videos.length && !rtt.length ? <P soft>{t("sync.noVideos")}</P> : null}
      {videos.map((m) => {
        const title = titles.get(m.id);
        return (
          <Card key={m.id}>
            <View>
              <H small>{title?.title ?? t("sync.videos")}</H>
              {title ? <P soft>{app.say(title.activity)}</P> : null}
            </View>
            <Download app={app} open={open} mediaId={m.id} />
          </Card>
        );
      })}
      {rtt.length ? <H>{t("rtt.programme")}</H> : null}
      {subjects.map(([id, name]) => (
        <View key={id} style={{ gap: 8 }}>
          <H small>{name}</H>
          {rtt
            .filter((m) => m.subjectId === id)
            .map((m) => {
              // Download says the size only while there is something to start.
              const size = m.download && !["none", "paused", "failed"].includes(open.downloads.state(m.id).is) ? t("sync.size", { size: megabytes(m.download.bytes) }) : null;
              return (
                <Card key={m.itemId}>
                  <Button
                    title={t("block.open", { title: m.title })}
                    onPress={() =>
                      router.push(
                        m.item === "reading"
                          ? { pathname: "/reading/[subject]/[reading]", params: { subject: id, reading: m.itemId } }
                          : { pathname: "/lesson/[subject]/[lesson]", params: { subject: id, lesson: m.itemId } },
                      )
                    }
                  />
                  <P soft>{[t(m.item === "reading" ? "download.reading" : "download.video"), size].filter(Boolean).join(" · ")}</P>
                  <Download app={app} open={open} mediaId={m.id} />
                </Card>
              );
            })}
        </View>
      ))}
      {used ? <P soft>{t("sync.used", { size: megabytes(used) })}</P> : null}
      {spaceByModule(store).map((m) => (
        <P key={m.id} soft>
          {t("sync.usedBy", { module: app.say(m.title as Text, m.reviewed), size: megabytes(m.bytes) })}
        </P>
      ))}
    </Screen>
  );
}
