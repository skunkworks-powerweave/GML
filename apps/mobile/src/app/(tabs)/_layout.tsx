import { Tabs } from "expo-router";
import { useApp } from "../../ui/useApp";

export default function TabsLayout() {
  const { t } = useApp();
  return (
    // Words only: no icon set is among the app's packages.
    <Tabs screenOptions={{ tabBarIcon: () => null, tabBarIconStyle: { display: "none" }, tabBarLabelStyle: { fontSize: 13 } }}>
      <Tabs.Screen name="index" options={{ title: t("tab.learning") }} />
      <Tabs.Screen name="downloads" options={{ title: t("tab.downloads") }} />
      <Tabs.Screen name="me" options={{ title: t("tab.me") }} />
    </Tabs>
  );
}
