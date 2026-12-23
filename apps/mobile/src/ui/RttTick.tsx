// Done or not on a lesson or reading (F16 R1, R3). It works without a network
// and says what GML has not received yet. `can`: a teacher; staff have no ticks.

import type { Open } from "../native/app";
import { Button, P } from "./kit";
import { refusedText } from "./parts";
import type { App } from "./useApp";

export function RttTick({ app, open, item, id, title, done, can }: { app: App; open: Open; item: "lesson" | "reading"; id: string; title: string; done: boolean; can: boolean }) {
  const { t } = app;
  const { store } = open.account;
  const mine = store.rttTicks().get(id);
  const on = mine ?? done;
  const refused = store.kept().find((r) => r.change.kind === "rttTick" && r.change.itemId === id)?.refused;
  const verb = t(on ? "rtt.undo" : item === "lesson" ? "rtt.markDone" : "rtt.markRead");
  return (
    <>
      <P soft live={mine !== undefined}>{[t(on ? "rtt.done" : "rtt.notDone"), mine === undefined ? null : t("status.saved")].filter(Boolean).join(" · ")}</P>
      {refused ? <P bad>{refusedText(t, refused)}</P> : null}
      {can ? <Button title={verb} label={`${verb}: ${title}`} onPress={() => store.tickRtt(item, id, !on, title)} /> : null}
    </>
  );
}
