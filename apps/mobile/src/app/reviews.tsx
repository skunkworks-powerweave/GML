// Attempts that wait for her decision. Online only.

import { Pressable } from "react-native";
import { useRouter } from "expo-router";
import type { ReviewsResponse } from "@gml/shared/api-contracts/app/ascend";
import { when } from "../core/words";
import { Card, H, P, Screen } from "../ui/kit";
import { Banners } from "../ui/parts";
import { months, useApp } from "../ui/useApp";
import { useOnline, whyNot } from "../ui/useOnline";

export default function Reviews() {
  const app = useApp();
  const router = useRouter();
  const { t, open, online } = app;
  const { body, got, again } = useOnline<ReviewsResponse>(open, online, "reviews", "items");
  if (!open) return null;
  return (
    <Screen onRefresh={again}>
      <Banners app={app} />
      {!body ? <P live>{t(whyNot(got && "out" in got ? got.out : null))}</P> : !body.items.length ? <P>{t("reviews.none")}</P> : null}
      {body?.items.map((r) => (
        <Pressable key={r.id} accessibilityRole="button" onPress={() => router.push({ pathname: "/review/[id]", params: { id: r.id } })}>
          <Card>
            <H small>{r.title}</H>
            {r.who ? <P>{r.who}</P> : null}
            <P soft>{when(r.submittedAt, months(t))}</P>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
