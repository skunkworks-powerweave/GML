import { Stack } from "expo-router";
import { useApp } from "../ui/useApp";

export default function Layout() {
  const { t, open } = useApp();
  return (
    <Stack screenOptions={{ headerBackTitle: t("activity.back") }}>
      <Stack.Protected guard={Boolean(open)}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="activity/[enrolment]/[activity]" options={{ title: "" }} />
        <Stack.Screen name="subject/[subject]" options={{ title: "" }} />
        <Stack.Screen name="lesson/[subject]/[lesson]" options={{ title: "" }} />
      </Stack.Protected>
      <Stack.Screen name="sign-in" options={{ title: t("signIn.title") }} />
    </Stack>
  );
}
