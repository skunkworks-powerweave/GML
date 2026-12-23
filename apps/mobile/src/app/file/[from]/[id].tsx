// One file: the PDF of an activity ("media"), or a picture or PDF that somebody
// handed in ("documents"), for its owner and for who reviews it. The server
// decides and records each opening, as on the website.

import { useEffect, useState } from "react";
import { Image } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { H, P, Screen } from "../../../ui/kit";
import { Banners } from "../../../ui/parts";
import { Pdf } from "../../../ui/Pdf";
import { useApp } from "../../../ui/useApp";

export default function FileScreen() {
  const { from, id, title, type } = useLocalSearchParams<{ from: "media" | "documents"; id: string; title: string; type?: string }>();
  const app = useApp();
  const { t, open, online } = app;
  const picture = type?.startsWith("image/") ?? false;
  /** undefined: not here yet; null: it did not come. */
  const [uri, setUri] = useState<string | null>();
  useEffect(() => {
    let current = true;
    if (picture && online) void open?.account.api.picture(`documents/${id}`).then((got) => current && setUri(got));
    return () => {
      current = false;
    };
  }, [id, picture, online]);
  if (!open) return null;
  if (!picture) {
    const kept = from === "media" && open.account.store.media().some((m) => m.id === id && m.offlineAllowed);
    return <Pdf app={app} open={open} path={from === "media" ? `media/${id}/file` : `documents/${id}`} kept={kept ? id : undefined} title={title} />;
  }
  return (
    <Screen>
      <Banners app={app} />
      <H small>{title}</H>
      {app.lock ? null : uri ? (
        <Image source={{ uri }} accessible accessibilityRole="image" accessibilityLabel={title} resizeMode="contain" style={{ width: "100%", height: 480 }} />
      ) : (
        <P live>{t(!online ? "rtt.notOnPhone" : uri === null ? "block.pictureFailed" : "sync.busy")}</P>
      )}
    </Screen>
  );
}
