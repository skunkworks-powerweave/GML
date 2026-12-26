"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import {
  setRoleAction,
  setActiveAction,
  setPasswordAction,
  setPhoneAction,
  type UserActionState,
} from "./actions";
import type { RoleName } from "@gml/shared/auth/roles";
import { MIN_PASSWORD_LENGTH } from "@/lib/password-policy";
import { SubmitButton } from "@/components/SubmitButton";

type Props = {
  user: {
    id: string;
    email: string;
    name: string | null;
    role: RoleName;
    active: boolean;
    /** WhatsApp number (E.164), used to offer a rotated gate password. */
    phone: string | null;
    deleted: boolean;
    lastSeenAt: string | null;
  };
  roleLabel: string;
  actorRole: RoleName;
  isSelf: boolean;
  /** The login of an ASCEND participant, seen by a programme admin: only switching it off is offered. */
  ascendLogin: boolean;
  /** An extra panel for the row (the Super Admin's programme membership). */
  children?: React.ReactNode;
};

const ROLE_VALUES: RoleName[] = [
  "member",
  "teacher",
  "observer",
  "mentor",
  "programme_admin",
  "super_admin",
];

const control: React.CSSProperties = {
  padding: "6px 8px",
  border: "1px solid var(--line-2)",
  borderRadius: 6,
  background: "var(--card-hi)",
  fontSize: 12,
};

function Feedback({ state }: { state: UserActionState | undefined }) {
  if (state?.error) {
    return (
      <span role="alert" style={{ fontSize: 12, color: "var(--danger, #b91c1c)" }}>
        {state.error}
      </span>
    );
  }
  if (state?.ok) {
    return (
      <span role="status" style={{ fontSize: 12, color: "var(--ok-ink, #047857)" }}>
        {state.ok}
      </span>
    );
  }
  return null;
}

export function UserRow({ user, roleLabel, actorRole, isSelf, ascendLogin, children }: Props) {
  const [roleState, roleForm, rolePending] = useActionState<UserActionState | undefined, FormData>(
    setRoleAction,
    undefined,
  );
  const [activeState, activeForm, activePending] = useActionState<
    UserActionState | undefined,
    FormData
  >(setActiveAction, undefined);
  /**
   * Which of this row's three forms was submitted last.
   *
   * The feedback line used to render `roleState ?? activeState ?? pwState`, and
   * `??` returns the first NON-NULL -- so the moment a role change had run
   * once, roleState was permanently set and the deactivate and set-password
   * forms on the same row could never show anything again. Not just their
   * confirmations: their ERRORS. A failed password change displayed the stale
   * "Role updated" message from earlier, which reads as success.
   */
  const [lastSubmitted, setLastSubmitted] = useState<"role" | "active" | "pw" | "phone" | null>(null);
  const [phoneState, phoneForm, phonePending] = useActionState<UserActionState | undefined, FormData>(
    setPhoneAction,
    undefined,
  );

  const [pwState, pwForm, pwPending] = useActionState<UserActionState | undefined, FormData>(
    setPasswordAction,
    undefined,
  );
  const [showPw, setShowPw] = useState(false);
  const t = useTranslations("admin.client");

  // Mirrors the server's rule so the UI does not offer buttons that will be
  // refused. The server enforces it regardless -- this is courtesy, not a
  // control. Editing yourself is blocked because self-demotion and
  // self-deactivation are the two fastest routes to an unadministerable system.
  const targetIsAdmin = user.role === "super_admin" || user.role === "programme_admin";
  const canManage = !isSelf && (actorRole === "super_admin" || !targetIsAdmin);
  const assignable = ROLE_VALUES.filter(
    (r) =>
      actorRole === "super_admin" || (r !== "super_admin" && r !== "programme_admin"),
  );

  return (
    <div
      style={{
        // Dashed, not faded: faded words of a switched-off login were too pale to read.
        border: `1px ${user.active && !user.deleted ? "solid" : "dashed"} var(--line-2)`,
        borderRadius: "var(--r-2, 8px)",
        padding: "12px 14px",
        background: "var(--card)",
        display: "grid",
        gap: 10,
      }}
      data-testid="admin-user-row"
      data-user-active={String(user.active)}
    >
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "baseline" }}>
        <strong style={{ fontSize: 14 }}>{user.name || user.email}</strong>
        <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{user.email}</span>
        <span
          style={{
            fontSize: 11,
            padding: "2px 8px",
            borderRadius: 999,
            border: "1px solid var(--line-2)",
          }}
        >
          {roleLabel}
        </span>
        {user.deleted ? (
          <span style={{ fontSize: 11, color: "var(--danger, #b91c1c)" }}>{t("userRow.deleted")}</span>
        ) : !user.active ? (
          <span style={{ fontSize: 11, color: "var(--danger, #b91c1c)" }}>{t("userRow.deactivated")}</span>
        ) : null}
        {isSelf ? <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{t("userRow.you")}</span> : null}
        <span style={{ fontSize: 11, color: "var(--ink-3)", marginLeft: "auto" }}>
          {user.lastSeenAt ? t("userRow.lastSeen", { date: user.lastSeenAt.slice(0, 10) }) : t("userRow.neverSignedIn")}
        </span>
      </div>

      {canManage ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          {ascendLogin ? <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{t("userRow.ascendHint")}</span> : null}
          {ascendLogin ? null : (
          <form
            action={(fd: FormData) => {
              setLastSubmitted("role");
              roleForm(fd);
            }}
            style={{ display: "flex", gap: 6, alignItems: "center" }}
          >
            <input type="hidden" name="userId" value={user.id} />
            <select name="role" aria-label={t("createUser.role")} defaultValue={user.role} style={control}>
              {assignable.map((r) => (
                <option key={r} value={r}>
                  {t(`roles.${r}`)}
                </option>
              ))}
            </select>
            <SubmitButton action="userRole" who={user.name ?? user.email} disabled={rolePending} pendingLabel={t("userRow.saving")} style={{ ...control, cursor: "pointer" }}>
              {t("userRow.setRole")}
            </SubmitButton>
          </form>
          )}

          {ascendLogin && !user.active ? null : (
          <form
            action={(fd: FormData) => {
              setLastSubmitted("active");
              activeForm(fd);
            }}
          >
            <input type="hidden" name="userId" value={user.id} />
            <input type="hidden" name="active" value={user.active ? "false" : "true"} />
            <SubmitButton
              action={user.active ? "userDeactivate" : undefined}
              who={user.name ?? user.email}
              disabled={activePending}
              pendingLabel={t("userRow.saving")}
              style={{ ...control, cursor: "pointer" }}
            >
              {user.active ? t("userRow.deactivate") : t("userRow.reactivate")}
            </SubmitButton>
          </form>
          )}

          {ascendLogin ? null : (
          <button
            type="button"
            onClick={() => setShowPw((v) => !v)}
            style={{ ...control, cursor: "pointer" }}
          >
            {showPw ? t("userRow.cancel") : t("userRow.setPassword")}
          </button>
          )}
        </div>
      ) : (
        <span style={{ fontSize: 12, color: "var(--ink-3)" }}>
          {isSelf ? t("userRow.selfHint") : t("userRow.adminOnlyHint")}
        </span>
      )}

      {showPw && canManage ? (
        <form
          action={(fd: FormData) => {
            setLastSubmitted("pw");
            pwForm(fd);
          }}
          style={{ display: "flex", gap: 6, alignItems: "center" }}
        >
          <input type="hidden" name="userId" value={user.id} />
          <input
            name="password"
            type="text"
            required
            minLength={8}
            autoComplete="off"
            placeholder={t("userRow.newPassword", { min: MIN_PASSWORD_LENGTH })}
            style={{ ...control, minWidth: 260 }}
          />
          <button type="submit" disabled={pwPending} style={{ ...control, cursor: "pointer" }}>
            {pwPending ? t("userRow.saving") : t("userRow.savePassword")}
          </button>
          <span style={{ fontSize: 11, color: "var(--ink-3)" }}>
            {t("userRow.signsOut")}
          </span>
        </form>
      ) : null}

      {/* The WhatsApp number /admin/gates offers a rotated section password
          to, and the one the WhatsApp webhook matches an incoming video's
          sender against -- so changing it changes whose uploads are whose.
          Nothing else writes users.phone. Your own may be set here too. */}
      {canManage || isSelf ? (
        <form
          action={(fd: FormData) => {
            setLastSubmitted("phone");
            phoneForm(fd);
          }}
          style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}
          data-testid="admin-user-phone-form"
        >
          <input type="hidden" name="userId" value={user.id} />
          <input
            name="phone"
            type="tel"
            defaultValue={user.phone ?? ""}
            placeholder={t("userRow.phonePlaceholder")}
            autoComplete="off"
            style={{ ...control, minWidth: 180 }}
          />
          <button type="submit" disabled={phonePending} style={{ ...control, cursor: "pointer" }}>
            {phonePending ? t("userRow.saving") : t("userRow.saveNumber")}
          </button>
          <span style={{ fontSize: 11, color: "var(--ink-3)" }}>
            {t("userRow.phoneHint")}
          </span>
        </form>
      ) : null}

      {children}

      {/* The state of the form the user ACTUALLY last submitted -- see
          lastSubmitted above for why `??` was wrong here. */}
      <Feedback
        state={
          lastSubmitted === "role"
            ? roleState
            : lastSubmitted === "active"
              ? activeState
              : lastSubmitted === "pw"
                ? pwState
                : lastSubmitted === "phone"
                  ? phoneState
                  : undefined
        }
      />
    </div>
  );
}
