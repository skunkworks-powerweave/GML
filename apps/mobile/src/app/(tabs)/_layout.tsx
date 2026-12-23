import { Text, useWindowDimensions, type ColorValue } from "react-native";
import { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors } from "../../ui/kit";
import { useApp } from "../../ui/useApp";

/** The words of a tab grow with the phone's text size up to here: three of them share the width. */
const MOST = 1.3;

export default function TabsLayout() {
  const { t } = useApp();
  const { top, bottom } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  // Two lines, because "Downloads and sync" does not fit on one. The fixed heights of the bars cut large Bhoti letters.
  const label = (words: string) => ({
    title: words,
    tabBarAccessibilityLabel: words,
    tabBarLabel: ({ color }: { color: ColorValue }) => (
      <Text numberOfLines={2} maxFontSizeMultiplier={MOST} style={{ color, fontSize: 13, textAlign: "center" }}>
        {words}
      </Text>
    ),
  });
  return (
    // Words only: no icon set is among the app's packages.
    <Tabs
      screenOptions={{
        headerStyle: { height: top + 36 + 28 * Math.max(1, fontScale) },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.soft,
        tabBarIcon: () => null,
        tabBarIconStyle: { display: "none" },
        tabBarStyle: { height: bottom + 14 + 42 * Math.min(MOST, Math.max(1, fontScale)) },
      }}
    >
      <Tabs.Screen name="index" options={label(t("tab.learning"))} />
      <Tabs.Screen name="downloads" options={label(t("tab.downloads"))} />
      <Tabs.Screen name="me" options={label(t("tab.me"))} />
    </Tabs>
  );
}
