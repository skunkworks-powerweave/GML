// Her ordinary tasks (plan F9; F16 R6), as kept on the phone: those of the
// programme chosen on the learning screen, or all where there is no choice.
// Workbook tasks are done on their activity and are not here.

import { useEffect } from "react";
import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import type { MyTask } from "@gml/shared/api-contracts/app/bootstrap";
import { taskStatus } from "../core/words";
import type { Key } from "../i18n";
import { emit, type Open } from "../native/app";
import { Card, H, P } from "./kit";
import { months, type App } from "./useApp";

const STATE: Record<string, Key> = { draft: "state.in_progress", submitted: "state.submitted", approved: "state.done", changes_requested: "state.changes_requested", rejected: "state.rejected" };
export const stateKey = (task: MyTask): Key => (task.latest ? (STATE[task.latest.status] ?? "state.in_progress") : "state.not_started");

export const dueText = (t: App["t"], day: string) => {
  const [, month, date] = day.split("-").map(Number);
  return t("tasks.due", { date: `${date} ${months(t)[month! - 1]}` });
};

export function TaskList({ app, open, ascend }: { app: App; open: Open; ascend?: boolean }) {
  const { t, online } = app;
  const router = useRouter();
  const { store } = open.account;
  // The copy is a few minutes old at most; the first time it is fetched at once.
  useEffect(() => {
    void open.account.ascend.refresh(store.setting("asc:tasks") ? 10 * 60_000 : 0).then(emit);
  }, [online, open.account]);
  const tasks = store.tasks().filter((x) => ascend === undefined || x.ascend === ascend);
  if (!tasks.length) return null;
  return (
    <View style={{ gap: 8 }}>
      <H small>{t("tasks.heading")}</H>
      {tasks.map((x) => {
        const status = taskStatus(store, { enrolment: x.enrolmentId, task: x.id }, { online, sending: open.account.engine.sending, blocked: Boolean(open.runner.blocked) });
        return (
          <Pressable key={`${x.enrolmentId}/${x.id}`} accessibilityRole="button" onPress={() => router.push({ pathname: "/task/[enrolment]/[task]", params: { enrolment: x.enrolmentId, task: x.id } })}>
            <Card>
              <H small>{x.title}</H>
              <P soft>{[x.programmeName, x.dueOn ? dueText(t, x.dueOn) : null, t(stateKey(x))].filter(Boolean).join(" · ")}</P>
              {status && status !== "synced" && status !== "received" ? <P>{t(`status.${status}`)}</P> : null}
            </Card>
          </Pressable>
        );
      })}
    </View>
  );
}
