"use client";

// The private notes page's two controls (spec 174; plan G1): a note that saves
// like the ones in an activity, and deleting a note or a saved copy, both after
// a confirmation.

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { deleteCopyAction, deleteNoteAction } from "@/app/(authenticated)/programmes/learn/actions";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { TYPED } from "./content";
import { conflictBox, stateLine, troubleBox, useSaver } from "./saving";

export type NoteEditorProps = {
  userId: string;
  activityId: string;
  enrolmentId: string;
  versionId: string;
  block: string;
  id: string;
  body: string;
  revision: number;
  /** False once her enrolment has ended: she may read and delete, not write. */
  editable: boolean;
  label: ReactNode;
};

/** "changed": it was not deleted because the text is not what she saw, so the page is loaded again. */
function useDelete(remove: () => Promise<boolean | "changed">) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async () => {
    setFailed(false);
    let done: boolean | "changed" = false;
    try {
      done = await remove();
    } catch {
      // No answer: nothing is assumed deleted.
    }
    if (done !== true) setFailed(true);
    if (done !== false) router.refresh();
  };
  return { asking, setAsking, failed, run };
}

const deleteRow = (t: ReturnType<typeof useTranslations>, d: ReturnType<typeof useDelete>) => (
  <>
    <button type="button" className="btn" style={{ minHeight: 44, justifySelf: "start" }} onClick={() => d.setAsking(true)}>
      {t("delete")}
    </button>
    {d.failed ? (
      <p role="alert" style={{ margin: 0, color: "var(--rust)" }}>
        {t("deleteFailed")}
      </p>
    ) : null}
    {d.asking ? <ConfirmDialog action="workbookDelete" onClose={() => d.setAsking(false)} onConfirm={() => void d.run()} /> : null}
  </>
);

export function NoteEditor(props: NoteEditorProps) {
  const { userId, activityId, enrolmentId, versionId, block, id, body, revision, editable, label } = props;
  const t = useTranslations("workbook.client");
  const saver = useSaver(() => ({
    userId,
    activityId,
    enrolmentId,
    versionId,
    attempt: 0,
    revision: 0,
    answers: {},
    parts: [],
    fields: [],
    notes: [{ block, id, body, revision }],
    locked: editable ? [] : [block],
  }), revision);
  const d = useDelete(async () => {
    // What is typed goes first, so that the revision is the latest and nothing is left to send afterwards.
    // Not saved, or changed elsewhere: then what would be deleted is not what she sees.
    if (editable && !(await saver.flush())) return saver.conflicts.size ? "changed" : false;
    const r = await deleteNoteAction({ id: saver.noteOf(block)!.id, baseRevision: saver.noteOf(block)!.revision });
    if (r.ok) saver.forget(block);
    return r.ok || (r.error === "revision_conflict" ? "changed" : false);
  });
  const value = (saver.values[block] ?? "") as string;
  const field = `wb-note-${id}`;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <label htmlFor={field} style={{ fontWeight: 600 }}>
        {label}
      </label>
      {editable ? (
        <textarea id={field} className="text" rows={4} value={value} onChange={(e) => saver.change(block, e.target.value)} style={{ width: "100%" }} />
      ) : (
        <p id={field} style={TYPED}>
          {value}
        </p>
      )}
      {saver.tooLong(block) ? (
        <p role="alert" style={{ margin: 0, color: "var(--rust)" }}>
          {t("tooLong")}
        </p>
      ) : null}
      {conflictBox(t, saver, block, (v) => (v ?? "") as string)}
      {editable ? (
        <>
          {troubleBox(t, saver, () => "")}
          {stateLine(t, saver)}
        </>
      ) : null}
      {deleteRow(t, d)}
    </div>
  );
}

export function DeleteCopy({ id }: { id: string }) {
  const t = useTranslations("workbook.client");
  const d = useDelete(async () => (await deleteCopyAction(id)).ok);
  return <div style={{ display: "grid", gap: 8, justifyItems: "start" }}>{deleteRow(t, d)}</div>;
}
