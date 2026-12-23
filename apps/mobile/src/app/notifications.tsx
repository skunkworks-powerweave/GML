// What the website's inbox lists: the last copy. Marking read needs internet.

import { Pressable } from "react-native";
import { useRouter } from "expo-router";
import { when } from "../core/words";
import { emit } from "../native/app";
import { Button, Card, H, P, Screen } from "../ui/kit";
import { Banners } from "../ui/parts";
import { months, useApp } from "../ui/useApp";
import { useFetched, whyNot } from "../ui/useOnline";

export default function Notifications() {
  const app = useApp();
  const router = useRouter();
  const { t, open, online } = app;
  const got = useFetched(open, online, (o) => o.account.ascend.refreshNotices());
  if (!open) return null;
  const { ascend } = open.account;
  const list = app.lock ? null : ascend.notices();
  const reviewer = ascend.me()?.reviewer;
  const read = (ids?: string[]) => void ascend.read(ids).then(emit);
  return (
    <Screen>
      <Banners app={app} />
      {!list ? app.lock ? null : <P live>{t(whyNot(got))}</P> : !list.items.length ? <P>{t("notices.none")}</P> : null}
      {list?.unread ? <Button title={t("notices.readAll")} disabled={!online} onPress={() => read()} /> : null}
      {list?.items.map((n) => (
        <Pressable
          key={n.id}
          accessibilityRole="button"
          onPress={() => {
            if (!n.read) read([n.id]);
            if (reviewer && n.entityType === "approval" && n.entityId) router.push({ pathname: "/review/[id]", params: { id: n.entityId } });
          }}
        >
          <Card>
            {!n.read ? <P>{t("notices.new")}</P> : null}
            <H small>{n.subject}</H>
            {n.body ? <P>{n.body}</P> : null}
            <P soft>{when(n.createdAt, months(t))}</P>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
