import { useState } from "react";
import { useNavigation, useRouter } from "expo-router";
import type { Key } from "../i18n";
import { accounts, emit, server, signIn } from "../native/app";
import { Button, confirm, Field, P, Screen } from "../ui/kit";
import { useApp } from "../ui/useApp";

const ERRORS = ["invalid_credentials", "inactive", "email_not_confirmed", "rate_limited", "offline", "password_change_required", "update_required", "storage"];

export default function SignIn() {
  const { t, open } = useApp();
  const router = useRouter();
  const navigation = useNavigation();
  const [email, setEmail] = useState(open?.account.user.email ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ error: string; userId?: string } | null>(null);

  const submit = async () => {
    if (busy || !email.trim() || !password) return;
    setBusy(true);
    setFailed(null);
    try {
      const r = await signIn(email, password);
      if (r.ok) {
        setPassword("");
        // Not when another person's start has already closed this screen (app/_layout.tsx): she may be reading by now.
        if (navigation.isFocused()) router.replace("/");
      } else setFailed(r);
    } catch {
      setFailed({ error: "storage" });
    }
    setBusy(false);
  };
  const forget = (userId: string) =>
    confirm(t("error.storageConfirm"), t("error.storageRemove"), t("cancel"), () => {
      accounts.forget(userId);
      setFailed(null);
      emit();
    });

  return (
    <Screen>
      {!server ? <P bad>{t("error.server")}</P> : null}
      {open?.runner.blocked === "signin" ? <P>{t("signIn.ended")}</P> : <P soft>{t("signIn.help")}</P>}
      <Field label={t("signIn.email")} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="username" />
      <Field label={t("signIn.password")} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" textContentType="password" onSubmitEditing={() => void submit()} />
      {failed ? <P bad live>{t((ERRORS.includes(failed.error) ? `error.${failed.error}` : "error.unavailable") as Key)}</P> : null}
      {failed?.error === "storage" && failed.userId ? <Button kind="danger" title={t("error.storageRemove")} onPress={() => forget(failed.userId!)} /> : null}
      <Button kind="primary" title={t(busy ? "signIn.busy" : "signIn.button")} disabled={busy || !server} onPress={() => void submit()} />
      {open ? <Button title={t("signIn.back")} onPress={() => router.replace("/")} /> : null}
    </Screen>
  );
}
