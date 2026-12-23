// Four short pages at the first start (plan G2): what the app is for, learning
// without internet, what "received" means, and who reads what. She can leave at
// any page, and see them again from Me. They send and change nothing.

import { useState } from "react";
import { emit, type Open } from "../native/app";
import type { Key } from "../i18n";
import { Button, H, P, Row, Screen } from "./kit";
import { Banners } from "./parts";
import type { App } from "./useApp";

const PAGES = [1, 2, 3, 4];

export function Intro({ app, open }: { app: App; open: Open }) {
  const { t } = app;
  const [at, setAt] = useState(0);
  const last = at === PAGES.length - 1;
  const done = () => (open.account.store.set("intro", true), emit());
  return (
    <Screen>
      <Banners app={app} />
      <P soft live>{t("activity.partOf", { current: at + 1, total: PAGES.length })}</P>
      <H>{t(`intro.${PAGES[at]}.title` as Key)}</H>
      <P>{t(`intro.${PAGES[at]}.body` as Key)}</P>
      <Row>
        {at ? <Button title={t("activity.back")} onPress={() => setAt(at - 1)} /> : null}
        <Button kind="primary" title={t(last ? "activity.start" : "activity.next")} onPress={() => (last ? done() : setAt(at + 1))} />
        {last ? null : <Button title={t("intro.skip")} onPress={done} />}
      </Row>
    </Screen>
  );
}
