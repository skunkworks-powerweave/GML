// My notes: what she wrote for herself, in one place. Changed or emptied in the
// activity. Her own words stay readable when the time without internet is over.

import { Share } from "react-native";
import { useRouter } from "expo-router";
import { myNotes } from "../core/notes";
import { Button, Card, H, P, Row, Screen } from "../ui/kit";
import { Banners } from "../ui/parts";
import { useApp } from "../ui/useApp";

export default function Notes() {
  const app = useApp();
  const router = useRouter();
  const { t, open, lock } = app;
  if (!open) return null;
  const notes = lock === "account" ? [] : myNotes(open.account.store);
  return (
    <Screen>
      <Banners app={app} />
      <P soft>{t("activity.private")}</P>
      {!notes.length && !lock ? <P>{t("notes.none")}</P> : null}
      {notes.map(({ place, blockId, title, label, reviewed, body }) => {
        const name = title ? app.say(title, reviewed) : "";
        return (
          <Card key={`${place.enrolment}/${place.activity}/${blockId}`}>
            {name ? <H small>{name}</H> : null}
            {label && !lock ? <P soft>{app.say(label, reviewed)}</P> : null}
            <P>{body}</P>
            <Row>
              {title && !lock ? <Button title={t("block.open", { title: name })} onPress={() => router.push({ pathname: "/activity/[enrolment]/[activity]", params: place })} /> : null}
              <Button title={t("share")} label={`${t("share")}: ${name}`} onPress={() => void Share.share({ message: body })} />
            </Row>
          </Card>
        );
      })}
    </Screen>
  );
}
