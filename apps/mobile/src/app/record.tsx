// My record, the ASCEND part: enrolments with attendance and phases, finished
// workbook activities and assignments. The last copy, read only.

import type { Text } from "@gml/shared/workbook";
import { when } from "../core/words";
import { word } from "../ui/ascend";
import { Card, H, P, Screen } from "../ui/kit";
import { Banners } from "../ui/parts";
import { months, useApp } from "../ui/useApp";
import { useFetched, whyNot } from "../ui/useOnline";

export default function Record() {
  const app = useApp();
  const { t, open, online } = app;
  const got = useFetched(open, online, (o) => o.account.ascend.refresh());
  if (!open) return null;
  const record = app.lock ? null : open.account.ascend.me()?.record;
  const day = (iso: string) => when(iso, months(t));
  return (
    <Screen>
      <Banners app={app} />
      {!record ? (
        app.lock ? null : <P live>{t(whyNot(got))}</P>
      ) : !record.programmes.length && !record.workbook.length && !record.assignments.length ? (
        <P>{t("record.none")}</P>
      ) : null}
      {record?.programmes.map((p) => (
        <Card key={p.enrolmentId}>
          <H small>{p.programmeName}</H>
          <P soft>{`${p.cohortLabel} · ${word(t, p.status)}`}</P>
          <P>{t("record.attended", { attended: p.attended, held: p.held })}</P>
          {p.phases.map((ph) => (
            <P key={ph.label} soft>{`${ph.label}: ${word(t, ph.status)}`}</P>
          ))}
        </Card>
      ))}
      {record?.workbook.length ? <H small>{t("record.workbook")}</H> : null}
      {record?.workbook.map((w, i) => (
        <Card key={i}>
          <P>{app.say(w.title as Text, w.reviewed)}</P>
          <P soft>{t("record.version", { version: w.versionNo, date: day(w.date) })}</P>
        </Card>
      ))}
      {record?.assignments.length ? <H small>{t("record.assignments")}</H> : null}
      {record?.assignments.map((a) => (
        <Card key={a.id}>
          <P>{a.title}</P>
          <P soft>{`${word(t, a.status)} · ${day(a.at)}`}</P>
        </Card>
      ))}
    </Screen>
  );
}
