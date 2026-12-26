"use client";

// The one "are you sure?" box, for actions that change other people's records or cannot be taken back.
// The native <dialog> traps focus and closes on Escape; Cancel comes first, so it has the focus and
// Enter cancels. Words: the "confirm" namespace, one { title, body, ok } per action.
// `who`: the person it is about, so that nobody answers yes for the wrong one.

import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes } from "react";
import { useTranslations } from "next-intl";
import type messages from "@/i18n/locales/en.json";

export type ConfirmKey = Exclude<keyof (typeof messages)["confirm"], "cancel">;

export function ConfirmDialog({ action, who, onClose, onConfirm }: { action: ConfirmKey; who?: string; onClose: () => void; onConfirm: () => void }) {
  const t = useTranslations("confirm");
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current!;
    if (d.open) return;
    if (d.showModal) d.showModal();
    else d.setAttribute("open", ""); // jsdom has no showModal
  }, []);

  // close() first: it hands the focus back to the button that opened the box.
  const close = () => {
    ref.current?.close?.();
    onClose();
  };

  return (
    <dialog ref={ref} className="confirm-dialog" aria-labelledby={`${id}-title`} aria-describedby={who ? `${id}-who ${id}-body` : `${id}-body`} onCancel={close}>
      <h2 id={`${id}-title`}>{t(`${action}.title`)}</h2>
      {who ? (
        <p id={`${id}-who`} data-confirm-who style={{ fontWeight: 600, color: "var(--ink)", overflowWrap: "anywhere" }}>
          {who}
        </p>
      ) : null}
      <p id={`${id}-body`}>{t(`${action}.body`)}</p>
      <div>
        <button type="button" className="btn" data-confirm-cancel onClick={close}>
          {t("cancel")}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          data-confirm-ok
          onClick={() => {
            close();
            onConfirm();
          }}
        >
          {t(`${action}.ok`)}
        </button>
      </div>
    </dialog>
  );
}

/** A button that runs `onConfirm` only after the box is answered yes. Not for submitting a form: use SubmitButton. */
export function ConfirmButton({ action, onConfirm, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "onClick"> & { action: ConfirmKey; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button {...rest} type="button" onClick={() => setAsking(true)} />
      {asking ? <ConfirmDialog action={action} onClose={() => setAsking(false)} onConfirm={onConfirm} /> : null}
    </>
  );
}
