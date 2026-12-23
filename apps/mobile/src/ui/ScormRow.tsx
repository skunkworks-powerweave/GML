// An interactive module on the subject screen (F16 R10): it opens in a browser
// window, with internet only. Afterwards the subject is fetched again.

import { useState } from "react";
import { openScorm, scormState, type Opened } from "../core/scorm";
import { emit, server, type Open } from "../native/app";
import { windows } from "../native/window";
import { Button, Card, P } from "./kit";
import type { App } from "./useApp";

export function ScormRow({ app, open, subjectId, id, title, status }: { app: App; open: Open; subjectId: string; id: string; title: string; status: string }) {
  const { t, online } = app;
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Opened | null>(null);
  const press = async () => {
    setBusy(true);
    setSaid(null);
    setSaid(await openScorm(open.account.api, server!, id, windows, () => void open.account.rtt.openSubject(subjectId).then(emit)));
    setBusy(false);
  };
  return (
    <Card>
      <P>{title}</P>
      <P soft>{t(scormState(status))}</P>
      <P soft>{t("block.needsInternet")}</P>
      <Button title={t("rtt.openScorm")} label={`${t("rtt.openScorm")}: ${title}`} disabled={!online || !server || busy} onPress={() => void press()} />
      {said && said !== "window" ? <P live>{t(said === "browser" ? "rtt.scormBrowser" : said)}</P> : null}
    </Card>
  );
}
