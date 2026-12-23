// Workbook progress for administrators: counts, read only, online only.

import { useState } from "react";
import { View } from "react-native";
import type { ProgressResponse } from "@gml/shared/api-contracts/app/ascend";
import type { Text } from "@gml/shared/workbook";
import { Card, H, P, Screen, Tick } from "../ui/kit";
import { Banners } from "../ui/parts";
import { useApp } from "../ui/useApp";
import { useOnline, whyNot } from "../ui/useOnline";

const FRACTIONS = ["submitted", "approved", "completed", "overdue"] as const;

export default function Progress() {
  const app = useApp();
  const { t, open, online } = app;
  const [cohort, setCohort] = useState<string | null>(null);
  const { body, got, again } = useOnline<ProgressResponse>(open, online, cohort ? `progress?cohort=${cohort}` : "progress", "total");
  if (!open) return null;
  const figures = (f: ProgressResponse["total"]) => (
    <>
      <P soft>{t("progress.assigned", { count: f.assigned })}</P>
      {FRACTIONS.map((k) => (
        <P key={k}>{t(`progress.${k}`, { n: f[k].n, of: f[k].of })}</P>
      ))}
    </>
  );
  return (
    <Screen onRefresh={again}>
      <Banners app={app} />
      {!body ? <P live>{t(whyNot(got && "out" in got ? got.out : null))}</P> : null}
      {body ? (
        <>
          <View accessibilityRole="radiogroup" accessibilityLabel={t("progress.cohort")} style={{ gap: 8 }}>
            <Tick one title={t("progress.all")} on={!cohort} onPress={() => setCohort(null)} />
            {body.cohorts.map((c) => (
              <Tick key={c.id} one title={c.label} on={cohort === c.id} onPress={() => setCohort(c.id)} />
            ))}
          </View>
          <Card>
            <P>{t("progress.people", { enrolments: body.enrolments, people: body.people })}</P>
            <P soft>{t("progress.beside", { withdrawn: body.withdrawn, completed: body.completedEnrolments })}</P>
            {body.sessions ? <P soft>{t("progress.sessions", { held: body.sessions.held, attended: body.sessions.attended, possible: body.sessions.possible })}</P> : null}
            {figures(body.total)}
          </Card>
          {body.modules.map((m) => (
            <Card key={m.code}>
              <H small>{`${m.code} ${app.say(m.title as Text)}`}</H>
              <P>{t("progress.completed", { n: m.completed, of: m.of })}</P>
            </Card>
          ))}
          {body.activities.map((a) => (
            <Card key={a.id}>
              <H small>{`${a.code} ${app.say(a.title as Text, a.reviewed)}`}</H>
              {figures(a.figures)}
            </Card>
          ))}
          <P soft>{t("progress.website")}</P>
        </>
      ) : null}
    </Screen>
  );
}
