import { useEffect, useRef } from "react";
import { StatusBar } from "react-native";
import { Stack, useRouter } from "expo-router";
import { useTouched } from "../native/notify";
import { useApp } from "../ui/useApp";

export default function Layout() {
  const { t, open } = useApp();
  const router = useRouter();
  useTouched((to) => open && router.push(to));
  // Somebody else signed in over the screens of who was here: those go, with all that was open or typed in them.
  const user = open?.account.user.id;
  const was = useRef(user);
  useEffect(() => {
    if (user && was.current && was.current !== user) {
      if (router.canDismiss()) router.dismissAll();
      router.replace("/");
    }
    was.current = user;
  }, [user]);
  return (
    <>
      {/* The app is light only: without this the phone draws its clock white on white. */}
      <StatusBar barStyle="dark-content" />
      <Stack screenOptions={{ headerBackTitle: t("activity.back") }}>
        <Stack.Protected guard={Boolean(open)}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="activity/[enrolment]/[activity]" options={{ title: "" }} />
          <Stack.Screen name="subject/[subject]" options={{ title: "" }} />
          <Stack.Screen name="quiz/[slug]" options={{ title: "" }} />
          <Stack.Screen name="task/[enrolment]/[task]" options={{ title: "" }} />
          <Stack.Screen name="lesson/[subject]/[lesson]" options={{ title: "" }} />
          <Stack.Screen name="reading/[subject]/[reading]" options={{ title: "" }} />
          <Stack.Screen name="sessions" options={{ title: t("me.sessions") }} />
          <Stack.Screen name="record" options={{ title: t("me.record") }} />
          <Stack.Screen name="notes" options={{ title: t("me.notes") }} />
          <Stack.Screen name="file/[from]/[id]" options={{ title: "" }} />
          <Stack.Screen name="notifications" options={{ title: t("me.notifications") }} />
          <Stack.Screen name="consent" options={{ title: "" }} />
          <Stack.Screen name="survey/[kind]" options={{ title: "" }} />
          <Stack.Screen name="reviews" options={{ title: t("me.reviews") }} />
          <Stack.Screen name="review/[id]" options={{ title: "" }} />
          <Stack.Screen name="progress" options={{ title: t("me.progress") }} />
        </Stack.Protected>
        <Stack.Screen name="sign-in" options={{ title: t("signIn.title") }} />
      </Stack>
    </>
  );
}
