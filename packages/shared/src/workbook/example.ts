// A small invented activity in the shape of the pilot (seven parts), used by
// tests and the demo. Every word is made up and generic: nothing here comes
// from any GML document, poster or workbook.

import type { Activity } from "./schema";

/** Invented learning_media ids; a demo or test creates rows with these ids. */
export const EXAMPLE_VIDEO_ID = "00000000-0000-4000-8000-0000000000a1";
export const EXAMPLE_READING_ID = "00000000-0000-4000-8000-0000000000a2";

const T = (en: string) => ({ en });
const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];
const styleId = (l: string) => `style-${l.toLowerCase()}`;

export const EXAMPLE_ACTIVITY: Activity = {
  schema: 1,
  title: T("Demo activity: eight demo styles"),
  purpose: T("An invented activity for tests and demonstrations. It is not a test and has no score."),
  parts: [
    {
      id: "start",
      title: T("Start"),
      blocks: [
        { id: "start-intro", type: "text", body: T("This demo has four steps: watch or read, look at eight cards, write a private note, and answer three short questions.") },
        { id: "start-time", type: "text", body: T("It takes about 25 minutes. Leave whenever you like; your place is kept.") },
      ],
    },
    {
      id: "watch-or-read",
      title: T("Watch or read"),
      blocks: [
        { id: "demo-video", type: "video", mediaId: EXAMPLE_VIDEO_ID, title: T("Demo video: eight demo styles") },
        {
          id: "demo-reading",
          type: "reading",
          title: T("Demo reading: eight demo styles"),
          mediaId: EXAMPLE_READING_ID,
          sections: [{ heading: T("About the demo styles"), paragraphs: [T("Demo style A to demo style H are made-up names."), T("Each has made-up features, strengths and limits.")] }],
        },
        { id: "watched-or-read", type: "acknowledge", label: T("I have watched or read this"), required: false },
      ],
    },
    {
      id: "explore",
      title: T("Explore the eight cards"),
      blocks: [
        {
          id: "style-cards",
          type: "cards",
          cards: LETTERS.map((l) => ({
            id: styleId(l),
            title: T(`Demo style ${l}`),
            body: [
              { label: T("Features"), text: T(`Demo features of style ${l}.`) },
              { label: T("Strengths"), text: T(`Demo strengths of style ${l}.`) },
              { label: T("Limits"), text: T(`Demo limits of style ${l}.`) },
              { label: T("Example from the demo poster"), text: T(`A made-up poster example for style ${l}.`) },
              { label: T("Example from a school"), text: T(`A made-up school example for style ${l}.`) },
            ],
          })),
        },
        { id: "seen-in-action", type: "note", label: T("Have you seen any of these styles in action?"), help: T("Describe the role, not a person.") },
        { id: "traits-while-leading", type: "note", label: T("Which of these demo features have you used yourself?"), help: T("Describe the role, not a person.") },
      ],
    },
    {
      id: "personal-note",
      title: T("Your own style"),
      blocks: [{ id: "own-style-note", type: "note", label: T("Which features do you notice in your own style?") }],
    },
    {
      id: "reflect",
      title: T("Reflect"),
      blocks: [
        {
          id: "q1-style",
          type: "choice",
          label: T("Which style speaks to you most?"),
          help: T("Choose one or more."),
          multiple: true,
          required: true,
          options: [...LETTERS.map((l) => ({ id: styleId(l), label: T(`Demo style ${l}`) })), { id: "a-mix", label: T("A mix of styles") }, { id: "none-of-these", label: T("None of these") }, { id: "another", label: T("Another style") }],
        },
        { id: "q1-why", type: "longText", label: T("Why? Write in your own words."), required: true },
        { id: "q2-combine", type: "choice", label: T("Is there a second style you also use?"), multiple: false, required: true, options: [{ id: "yes", label: T("Yes") }, { id: "no", label: T("No") }] },
        { id: "q2-which", type: "longText", label: T("Name it, and say when you turn to it."), required: true, showIf: { block: "q2-combine", is: ["yes"] } },
        { id: "q3-influence", type: "longText", label: T("How does your style shape what people do?"), required: true },
      ],
    },
    {
      id: "look-back",
      title: T("Look back"),
      blocks: [{ id: "look-back-time", type: "longText", label: T("Think of a time your style helped or got in the way. What did you learn?"), required: true }],
    },
    {
      id: "check-and-submit",
      title: T("Check and submit"),
      blocks: [{ id: "check-intro", type: "text", body: T("Read your answers once more. When you submit they are final. Your private notes stay private and you can still change them.") }],
    },
  ],
};
