"use client";

import { useState, type FormEvent } from "react";

/** What a form last sent, and its onSubmit. React empties a form after its action; a field with this as its default value stays as it was typed. */
export function useSent(): [Record<string, string>, (e: FormEvent<HTMLFormElement>) => void] {
  const [sent, setSent] = useState<Record<string, string>>({});
  return [sent, (e) => setSent(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>)];
}
