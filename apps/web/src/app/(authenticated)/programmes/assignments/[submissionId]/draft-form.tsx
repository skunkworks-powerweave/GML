"use client";

// Her answer and link on a draft (spec 172, R6: AS-11). When another device has
// changed the draft since this page was opened (WP 7.3, D-62), nothing is
// written: her words stay in the boxes, the other version is shown beside them,
// and she keeps either or joins them by hand. Saving again keeps what is in the
// boxes.

import { useActionState, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { keepAttemptAction } from "../actions";

export type DraftWords = {
  answer: string;
  answerHelp: string;
  counter: string;
  linkLabel: string;
  linkHelp: string;
  submitHelp: string;
  save: string;
  submit: string;
  saved: string;
  changed: string;
  other: string;
  useOther: string;
  noAnswer: string;
  errors: Record<string, string>;
};

const MAX = 20_000;
const soft = { margin: 0, fontSize: 12, color: "var(--ink-3)" } as const;
const plain = { margin: 0, fontSize: 13, whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const;

export function DraftForm({ id, seen, body, linkUrl, files, words }: { id: string; seen: number; body: string; linkUrl: string; files: string[]; words: DraftWords }) {
  // `seen` is what she had in front of her when the page opened; after that, what each answer of the server showed her.
  const [state, action] = useActionState(keepAttemptAction.bind(null, files), { seen });
  // `mine`: a page without JavaScript is drawn again, and must not lose what she typed.
  const [text, setText] = useState(state.mine?.body ?? body);
  const [link, setLink] = useState(state.mine?.linkUrl ?? linkUrl);
  const { other } = state;
  // Filled here: the server sends the words with their places marked.
  const count = words.counter.replace("[count]", String(text.length)).replace("[max]", String(MAX));
  return (
    <form data-tour="attempt-form" action={action} className="card" data-attempt-form style={{ padding: "12px 14px", display: "grid", gap: 10 }}>
      <input type="hidden" name="submissionId" value={id} />
      <h2 className="label">{words.answer}</h2>
      {other ? (
        <div role="alert" style={{ display: "grid", gap: 8, borderLeft: "3px solid var(--rust)", paddingLeft: 10 }}>
          <p style={{ margin: 0, fontSize: 13 }}>{words.changed}</p>
          <h3 className="label">{words.other}</h3>
          <p style={plain}>{other.body ?? words.noAnswer}</p>
          {other.linkUrl ? <p style={plain}>{other.linkUrl}</p> : null}
          <button
            type="button"
            className="btn"
            style={{ justifySelf: "start" }}
            onClick={() => {
              setText(other.body ?? "");
              setLink(other.linkUrl ?? "");
            }}
          >
            {words.useOther}
          </button>
        </div>
      ) : state.error ? (
        <p role="alert" style={{ margin: 0, fontSize: 13, color: "var(--rust)" }}>
          {words.errors[state.error]}
        </p>
      ) : state.saved ? (
        <p role="status" style={{ margin: 0, fontSize: 13 }}>
          {words.saved}
        </p>
      ) : null}
      <p style={soft}>{words.answerHelp}</p>
      <textarea name="body" value={text} onChange={(e) => setText(e.target.value)} rows={8} maxLength={MAX} className="text" aria-label={words.answer} aria-describedby="answer-count" />
      <p id="answer-count" style={soft}>
        {count}
      </p>
      <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
        {words.linkLabel}
        <input type="url" name="linkUrl" value={link} onChange={(e) => setLink(e.target.value)} maxLength={500} className="text" />
        <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{words.linkHelp}</span>
      </label>
      <p style={soft}>{words.submitHelp}</p>
      <div data-tour="attempt-send" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <button type="submit" name="intent" value="save" className="btn">
          {words.save}
        </button>
        <SubmitButton action="assignmentSend" name="intent" value="submit" className="btn btn-primary">
          {words.submit}
        </SubmitButton>
      </div>
    </form>
  );
}
