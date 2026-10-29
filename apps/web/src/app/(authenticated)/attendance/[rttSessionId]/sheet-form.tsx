"use client";

// The attendance sheet's form, for a GML administrator (./page.tsx). A save
// that is refused writes nothing and hands back what was posted
// (./actions.ts), so the sheet comes back as she typed it, the reason above,
// not as last saved: no mark and no minutes box is typed twice (UAT TR-D3).
// useActionState keeps this working with no client JavaScript too. The fields
// are the page's, rendered on the server; this carries no words of its own.

import { createContext, useActionState, useContext, type CSSProperties, type InputHTMLAttributes, type ReactNode } from "react";
import { saveAttendanceAction, type SheetState } from "./actions";

const Posted = createContext<SheetState>(undefined);

export function SheetForm({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  const [state, formAction] = useActionState(saveAttendanceAction, undefined);
  return (
    <form action={formAction} style={style}>
      {state ? (
        <p
          role="alert"
          style={{ margin: 0, padding: "8px 12px", background: "var(--rust-soft)", color: "var(--rust)", borderRadius: "var(--r-2)", fontSize: 12 }}
        >
          {state.message}
        </p>
      ) : null}
      <Posted value={state}>{children}</Posted>
    </form>
  );
}

/** A mark's radio or a minutes box: as saved, or after a refusal as posted. */
export function SheetInput(props: InputHTMLAttributes<HTMLInputElement> & { name: string }) {
  const posted = useContext(Posted)?.fields;
  if (!posted) return <input {...props} />;
  // Keyed by the value posted: React keeps a focused number box's old default, so the box she pressed Enter in
  // would be reset to the saved minutes; a new key mounts it afresh with what she typed.
  return props.type === "radio" ? (
    <input {...props} defaultChecked={posted[props.name] === props.value} />
  ) : (
    <input key={posted[props.name]} {...props} defaultValue={posted[props.name] ?? ""} />
  );
}
