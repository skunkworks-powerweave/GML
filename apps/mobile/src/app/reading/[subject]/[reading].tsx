// A reading's PDF (plan F16 R4).

import { useEffect } from "react";
import { Stack, useLocalSearchParams } from "expo-router";
import { Pdf } from "../../../ui/Pdf";
import { useApp } from "../../../ui/useApp";

export default function ReadingScreen() {
  const { subject, reading } = useLocalSearchParams<{ subject: string; reading: string }>();
  const app = useApp();
  const { open, online } = app;
  useEffect(() => {
    if (online) void open?.downloads.learn();
  }, [online]);
  if (!open) return null;
  /** There when its record says it may be kept. */
  const medium = open.account.store.rttMedia().find((m) => m.item === "reading" && m.itemId === reading);
  const kept = app.lock ? null : open.account.rtt.subject(subject);
  return (
    <>
      <Stack.Screen options={{ title: kept?.name ?? medium?.subjectName ?? "" }} />
      <Pdf app={app} open={open} path={`rtt/readings/${reading}/file`} kept={medium?.id} title={kept?.readings.find((r) => r.id === reading)?.title ?? medium?.title} />
    </>
  );
}
