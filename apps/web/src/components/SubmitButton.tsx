"use client";

// A form's submit button that is disabled, and says so, while its form is
// submitting. The core mentorship and observation forms are server-rendered
// <form action> buttons; on 2G a second tap while the first was in flight
// recorded a meeting or a note twice, or answered a pre-form that had already
// gone in with "can't be performed in the cycle's current status" (FR-27).
//
// With `confirm`, the press (or Enter) asks first and the form is sent only on yes.

import { useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type MouseEvent } from "react";
import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";
import { ConfirmDialog, type ConfirmKey } from "@/components/ui/ConfirmDialog";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
  /** What the button says while the form is being sent. Default: action.saving ("Saving…"). */
  pendingLabel?: string;
  /** Which question to ask before sending; a key of the "confirm" messages. */
  action?: ConfirmKey;
  /** The person the question is about; shown in the box. */
  who?: string;
};

const never = () => () => {};

export function SubmitButton({ children, pendingLabel, disabled, action, who, onClick, ...rest }: Props) {
  const { pending } = useFormStatus();
  const tAction = useTranslations("action");
  const ref = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  // A press before the page is interactive would skip the question, so the button waits for it.
  const ready = useSyncExternalStore(never, () => true, () => false);

  const askFirst = (e: MouseEvent<HTMLButtonElement>) => {
    onClick?.(e);
    e.preventDefault();
    // Missing required fields are pointed out first; requestSubmit() below does not click again.
    if (ref.current?.form?.reportValidity() === false) return;
    setAsking(true);
  };

  return (
    <>
      <button
        {...rest}
        ref={ref}
        type="submit"
        disabled={pending || disabled || (!!action && !ready)}
        aria-busy={pending || undefined}
        onClick={action ? askFirst : onClick}
      >
        {pending ? (pendingLabel ?? tAction("saving")) : children}
      </button>
      {asking && action ? (
        <ConfirmDialog action={action} who={who} onClose={() => setAsking(false)} onConfirm={() => ref.current?.form?.requestSubmit(ref.current)} />
      ) : null}
    </>
  );
}
