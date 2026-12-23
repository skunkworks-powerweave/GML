// Her ASCEND sessions with her attendance: the last copy, read only.

import { Linking } from "react-native";
import { webHost } from "../core/rtt";
import { when } from "../core/words";
import { word } from "../ui/ascend";
import { Button, Card, H, P, Screen } from "../ui/kit";
import { Banners } from "../ui/parts";
import { months, useApp } from "../ui/useApp";
import { useFetched, whyNot } from "../ui/useOnline";

export default function Sessions() {
  const app = useApp();
  const { t, open, online } = app;
  const got = useFetched(open, online, (o) => o.account.ascend.refresh());
  if (!open) return null;
  const kept = app.lock ? null : open.account.ascend.me();
  return (
    <Screen>
      <Banners app={app} />
      {!kept ? app.lock ? null : <P live>{t(whyNot(got))}</P> : !kept.sessions.length ? <P>{t("sessions.none")}</P> : null}
      {kept?.sessions.map((s) => {
        const site = webHost(s.link);
        return (
          <Card key={s.id}>
            <H small>{s.title}</H>
            <P soft>{[s.scheduledAt ? when(s.scheduledAt, months(t)) : null, s.cohortLabel].filter(Boolean).join(" · ")}</P>
            <P soft>{[s.type ? word(t, s.type) : null, s.venue, word(t, s.status)].filter(Boolean).join(" · ")}</P>
            {s.mark ? <P>{t("sessions.mark", { mark: word(t, s.mark) })}</P> : null}
            {site ? <P soft>{t("block.otherSite", { host: site })}</P> : null}
            {site ? <Button title={t("block.open", { title: s.title })} onPress={() => void Linking.openURL(s.link!).catch(() => {})} /> : null}
          </Card>
        );
      })}
    </Screen>
  );
}
