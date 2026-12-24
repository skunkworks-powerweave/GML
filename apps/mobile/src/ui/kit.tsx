// The few pieces every screen is made of. Targets are at least 48 high; nothing
// is said by colour alone.

import { useEffect, useRef, useState, useSyncExternalStore, type ComponentRef, type ReactNode } from "react";
import { Alert, Keyboard, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";
import { snapshot, subscribe } from "../native/app";

export const colors = { ink: "#1b1f24", soft: "#44505c", line: "#8a94a0", card: "#f3f5f7", accent: "#0a4f96", onAccent: "#ffffff", warnInk: "#6b3a00", warn: "#fff1d6", bad: "#8f1515" };

export function Screen({ children, onRefresh, refreshing = false }: { children: ReactNode; onRefresh?: () => void; refreshing?: boolean }) {
  // Android draws the keyboard over the app and makes nothing smaller. With this room below, the box she types in
  // scrolls into sight by itself. An iPhone does it with automaticallyAdjustKeyboardInsets.
  const frame = useRef<ComponentRef<typeof View>>(null);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const up = Keyboard.addListener("keyboardDidShow", (e) => frame.current?.measureInWindow((_x, y, _w, height) => setRoom(Math.max(0, y + height - e.endCoordinates.screenY))));
    const down = Keyboard.addListener("keyboardDidHide", () => setRoom(0));
    return () => {
      up.remove();
      down.remove();
    };
  }, []);
  return (
    <View ref={frame} collapsable={false} style={[s.screen, { paddingBottom: room }]}>
      <ScrollView
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} /> : undefined}
      >
        {children}
      </ScrollView>
    </View>
  );
}

export const H = ({ children, small }: { children: ReactNode; small?: boolean }) => (
  <Text accessibilityRole="header" style={small ? s.h2 : s.h1}>
    {children}
  </Text>
);
export const P = ({ children, soft, bad, live }: { children: ReactNode; soft?: boolean; bad?: boolean; live?: boolean }) => (
  <Text selectable accessibilityLiveRegion={live ? "polite" : "none"} style={[s.p, soft && s.soft, bad && s.bad]}>
    {children}
  </Text>
);
export const Card = ({ children }: { children: ReactNode }) => <View style={s.card}>{children}</View>;
export const Row = ({ children }: { children: ReactNode }) => <View style={s.row}>{children}</View>;
export const Banner = ({ children }: { children: ReactNode }) => (
  <View accessibilityRole="alert" style={s.banner}>
    {children}
  </View>
);

export function Button({ title, onPress, disabled, kind = "plain", label }: { title: string; onPress: () => void; disabled?: boolean; kind?: "primary" | "plain" | "danger"; label?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.button, kind === "primary" && s.primary, kind === "danger" && s.danger, (pressed || disabled) && s.dim]}
    >
      <Text style={[s.buttonText, kind === "primary" && s.primaryText, kind === "danger" && s.bad]}>{title}</Text>
    </Pressable>
  );
}

/** A tick box or one of a set of choices: the mark says it, not the colour. */
export function Tick({ title, on, onPress, disabled, one }: { title: string; on: boolean; onPress: () => void; disabled?: boolean; one?: boolean }) {
  return (
    <Pressable
      accessibilityRole={one ? "radio" : "checkbox"}
      accessibilityState={{ checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[s.tick, on && s.ticked, disabled && !on && s.dim]}
    >
      <Text style={s.mark} importantForAccessibility="no">
        {one ? (on ? "◉" : "○") : on ? "☑" : "☐"}
      </Text>
      <Text style={[s.p, s.grow]}>{title}</Text>
    </Pressable>
  );
}

/** `spoken`: what a screen reader calls it, where the label alone does not say which one it is. */
export function Field(props: TextInputProps & { label: string; hint?: string; spoken?: string }) {
  const { label, hint, spoken, value, onChangeText, ...input } = props;
  // The screens hear of a kept letter a moment later (native/app.ts, emit). A screen drawn before that, as a table does
  // itself, still has the old `value`; set back to it, the box lost letters. From then on `value` counts, also when the
  // phone could not keep the letter.
  const told = useSyncExternalStore(subscribe, snapshot);
  const [typed, setTyped] = useState<{ text: string; told: number } | null>(null);
  const change = (text: string) => {
    setTyped({ text, told: snapshot() });
    onChangeText?.(text);
  };
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      {hint ? <Text style={[s.p, s.soft]}>{hint}</Text> : null}
      <TextInput {...input} value={typed?.told === told ? typed.text : value} onChangeText={change} accessibilityLabel={spoken ?? label} accessibilityHint={hint} style={[s.input, input.multiline && s.multiline]} />
    </View>
  );
}

export const confirm = (message: string, yes: string, cancel: string, onYes: () => void) =>
  Alert.alert("", message, [
    { text: cancel, style: "cancel" },
    { text: yes, style: "destructive", onPress: onYes },
  ]);

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#ffffff" },
  content: { padding: 16, gap: 12, paddingBottom: 48 },
  h1: { fontSize: 20, fontWeight: "700", color: colors.ink },
  h2: { fontSize: 17, fontWeight: "700", color: colors.ink },
  p: { fontSize: 16, lineHeight: 24, color: colors.ink },
  soft: { color: colors.soft, fontSize: 14, lineHeight: 21 },
  bad: { color: colors.bad },
  card: { backgroundColor: colors.card, borderRadius: 8, padding: 12, gap: 8 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  banner: { backgroundColor: colors.warn, borderRadius: 8, padding: 12, gap: 8 },
  button: { minHeight: 48, justifyContent: "center", alignItems: "center", paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.line },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  danger: { borderColor: colors.bad },
  dim: { opacity: 0.55 },
  buttonText: { fontSize: 16, fontWeight: "600", color: colors.ink, textAlign: "center" },
  primaryText: { color: colors.onAccent },
  tick: { minHeight: 48, flexDirection: "row", gap: 10, alignItems: "center", paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.line },
  ticked: { backgroundColor: colors.card, borderColor: colors.accent, borderWidth: 2 },
  mark: { fontSize: 22, color: colors.accent },
  grow: { flex: 1 },
  field: { gap: 6 },
  label: { fontSize: 16, fontWeight: "600", color: colors.ink },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.line, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 16, color: colors.ink },
  multiline: { minHeight: 120, textAlignVertical: "top" },
});
