// The four guides to the ASCEND workbook (spec 174, 175): trainers, participants, programme administrators, content editors.
// Bold words are the words on the screen (locales/en/workbook.json and workbookAdmin.json).
// Items have the form of tests.mjs: where, what to do, what you should see, one picture.

import { ADMIN_PEOPLE, PARTICIPANT_SIGN_IN, TRAINER } from "./cycle1.mjs";

const PARTICIPANT = [
  ...PARTICIPANT_SIGN_IN,
  {
    title: "Find your workbook",
    reach: "**My learning** in the menu, or the workbook card on **My programmes**.",
    do: ["Read the line under each module, for example **3 of 8 required done**.", "Press the activity marked **Do this next**, or choose any other activity by its name."],
    see: ["Activities are grouped **Before the session**, **In the session** and **After the session**.", "Each one says **Required** or **Optional**, about how long it takes and its state. An activity that is not open yet shows its opening date."],
    shots: [["w-learning", "My learning: 1 a module, 2 your notes."]],
  },
  {
    title: "Do an activity, stop, and come back",
    reach: "Open the activity from **My learning**.",
    do: ["Press **Start**.", "Read, watch or write. Press **Next** for the next part and **Back** for the one before.", "To stop, press **Save and leave**. Your work is also saved while you write."],
    see: ["The top says **Part 2 of 7**. The state says **Saving**, then **Saved**.", "When you come back, on any computer or phone, you are at the same part with the same text."],
    warn: "If it says **Not saved yet, we will try again**, keep the page open until it says **Saved**.",
    shots: [["w-activity", "An activity: 1 its name, 2 Start, or the part you are on."]],
  },
  {
    title: "Kinds of questions",
    reach: "Inside an activity.",
    do: [
      "**Written answers:** type in the box. The counter shows how much room is left.",
      "**Tables:** on a phone each row is a small card. Some tables have **Add a row**.",
      "**Practice questions:** choose, then press **Check**. There is no score, and nobody else sees what you chose.",
      "**Word lists beside a private note:** open a word, then tap a more exact one. It is added to your note.",
      "**Photo or PDF:** press **Add a photo or PDF**. Up to 10 files of 9 MB each. Turn off location in the camera first.",
      "**Class activities:** the steps are for the classroom. You write nothing unless there is a box.",
    ],
    see: ["**Required** beside each question that needs an answer before you can submit."],
  },
  {
    title: "Watch a video, or read instead",
    reach: "A part with a video.",
    do: ["Press play. Choose the language under **Captions**, or **Off**.", "Under **Chapters**, press a title to go to that place.", "On a slow connection open **Read instead** or **Transcript**."],
    see: ["The video goes on where you stopped last time.", "Reading is as good as watching: you can finish the activity without the video."],
  },
  {
    title: "Check and submit",
    reach: "The last part, **Check and submit**.",
    do: ["Read your answers. If one is missing, press its line to go there.", "Read who can see your answers.", "Press **Submit**. Some activities end with **Mark as done** instead."],
    see: ["**Submission received**, with the date and time.", "A question that is now hidden is not sent. Its answer is kept under **My notes**."],
    warn: "After **Submit** you cannot change your answers, unless a reviewer asks for changes. You need a valid consent form to submit.",
  },
  {
    title: "Your reviewer asks for changes",
    reach: "**My learning**: the activity says **Changes requested**. You also get a notification.",
    do: ["Open the activity and read **Words from your reviewer**.", "Press **Revise**. Your earlier answers are already there. A photo or PDF is not: add it again if it belongs to this attempt too.", "Change them and submit again."],
    see: ["The state is **Waiting for review** again. When it is approved, it says **Done**."],
  },
  {
    title: "My notes",
    reach: "**My learning** > **My notes**.",
    do: ["Read, change or delete your private notes.", "Look under **Saved copies** for text that did not become your answer, for example when you changed one answer on two devices."],
    see: ["Your notes, activity by activity. Nothing is thrown away without asking you."],
    shots: [["w-notes", "My notes: only you can see this page."]],
  },
  {
    title: "Take an assessment",
    reach: "**My programmes** > **Open assessments**. The card is there only when your programme has a quiz.",
    do: ["Press **Take the quiz**. Choose an answer. Where it says **Choose every right answer**, choose all of them.", "Press **Next**, and on the last question **Submit answers**.", "A quiz marked **Practice** has the button **Practise**: press **Check answer** after each question."],
    see: ["Your result, and later **Results** beside the quiz. Assessments do not count towards anything.", "After a practice quiz: how many you answered correctly. Nothing of it is saved."],
    warn: "Some quizzes have a time limit or a fixed number of attempts. The list says so above the button. The time starts when you open the quiz.",
    shots: [["w-assessments", "Assessments: 1 a quiz, 2 take it."]],
  },
  {
    title: "Learn on your phone without internet",
    reach: "The GML app, if your programme team has given it to you. Sign in with the email and password of the website.",
    do: [
      "While you have internet, open **Downloads and sync** and press **Download module**.",
      "Then read, watch and write anywhere. Each answer says **Saved on this device**.",
      "Press **Submit** also without internet. It says **Ready to send. GML has not received it yet**.",
      "When you have internet again, open the app, or press **Sync now**.",
    ],
    see: ["**Submission received**, with the date. Only then GML has your work.", "If you changed one answer on the phone and on the website, both texts are kept and you choose.", "Your private notes are together under **Me** > **My notes**."],
    warn: "Work that was not sent is lost if the phone is lost or the app is removed. Sync before you give the phone away, and use a screen lock. Without internet you can read for 14 days; what you wrote stays after that. Quizzes, the consent form and the questionnaires always need internet.",
  },
];

const ADMIN = [
  ...ADMIN_PEOPLE,
  {
    title: "Release one activity to a cohort",
    reach: "**Programmes** > **Workbook**, then the activity.",
    do: ["Look at **Preview, as a participant sees it**.", "Under **Release to a cohort** choose the cohort. Fill in **Opens** and **Due date**, or leave them empty.", "Choose **Required** or **Optional**, and how it finishes.", "Press **Continue**, check the page, then press **Release**."],
    see: ["Before you confirm: how many people will receive it.", "Afterwards: **Released to the cohort**. Participants find it under **My learning**."],
    warn: "If the cohort has already started, you need a reason. Participants can read it.",
    shots: [["w-a-release", "Release to a cohort: 1 cohort, 2 Continue."]],
  },
  {
    title: "Release a whole module",
    reach: "**Workbook** > **Open module** > **Release the whole module**.",
    do: ["Choose the cohort and the dates, then press **Continue**.", "Take away the tick of any activity you do not want. Set **Required** or **Optional** for each.", "Press **Release**."],
    see: ["All chosen activities are released together, or none of them. The page names the activity that stopped it."],
  },
  {
    title: "Change, stop or reopen a release",
    reach: "The activity, under **Releases to cohorts**.",
    do: ["Open **Change this release** to change dates or **Required** and **Optional**, then **Save changes**.", "Press **Stop** to close it. People can still read their own work.", "Press **Use version 2 for this cohort** when a newer version is ready."],
    see: ["Only people who have not started get the newer version. Everybody else keeps the one they began with, and the page shows how many."],
  },
  {
    title: "Follow the progress of a cohort",
    reach: "**Workbook** > **Progress**.",
    do: ["Choose a cohort, and if you like a module, district or zone. Press **Show**.", "Read **By activity**, then **Each person**.", "Press **Download CSV** for a file with names. Each download is recorded."],
    see: ["Every person has exactly one state for each activity, so the figures add up to **Assigned**.", "Several submissions of one person count once. People who completed the programme stay in the table; withdrawn people are counted beside it."],
    shots: [["w-a-progress", "Workbook progress: 1 choose a cohort, 2 the figures of each activity."]],
  },
  {
    title: "Read and review submitted work",
    reach: "**Approvals**, or **Progress** > **Each person** > **Open**.",
    do: ["Read each answer beside its question.", "Press **Approve**, or write a **Comment** and press **Request changes**."],
    see: ["The questions are those of the version the person answered, even if the activity has changed since.", "You never see private notes or unfinished answers."],
  },
  {
    title: "Exempt one person from an activity",
    reach: "**Progress** > **Each person**.",
    do: ["Write a reason. The person can read it.", "Press **Exempt**. To take it back, press **Remove exemption**."],
    see: ["The activity no longer counts as missing for this person."],
    warn: "The certificate rule does not know about exemptions. If the activity counts for the certificate, use the existing manual completion with a reason.",
  },
  {
    title: "Self-described leadership styles",
    reach: "**Progress**, after you chose a cohort.",
    do: ["Choose the activity and read the figures for the whole cohort."],
    see: ["Figures appear only after the due date, and never for fewer than 5 people. They are what people said about themselves, not a test result."],
  },
  {
    title: "Make an assessment for a programme",
    reach: "**Management** > **Quizzes** > **New quiz**.",
    do: [
      "Give it a title and a **Pass mark (%)**. Under **Programme** choose the programme. Press **Create quiz**.",
      "Write each question and its options. Tick the right answer. If you tick more than one, all of them must be picked.",
      "Set the **Marks** and, if you like, an **Explanation**. Press **Save questions**.",
      "Press **Approve**, read the list of changes and the right answers, then press **Approve as version 1**.",
      "Switch it on: open **Advanced: settings and JSON**, or **Active** in the quizzes data table.",
    ],
    see: ["Participants find it under **My programmes** > **Open assessments**.", "If you change a question later, people keep getting the approved version until you approve the next one."],
    warn: "Tick **Practice quiz** when you approve if it is only for learning. Nothing is saved then, so there is no result to look at.",
    shots: [["w-a-quiz", "The questions of a quiz: 1 a question, 2 the tick for a right answer."]],
  },
  {
    title: "Read the results of an assessment",
    reach: "The quiz: **Question report** or **Results by person**.",
    do: ["In the **Question report** choose the version and press **Show**.", "Look for questions that few people answered right, and at the **Most chosen wrong option**.", "**Results by person** names each participant with the best score."],
    see: ["The report has no names and shows nothing about fewer than 5 people.", "Both have **Download CSV**. Each download is recorded."],
  },
];

const KINDS = [
  ["**Text**, **Reading**, **Cards**", "Something to read. A reading and a set of cards can have sections."],
  ["**Video**, **Picture**, **PDF file**, **Link**", "Needs a record under **Media** first, except a link. Describe every picture in words."],
  ["**Question with choices**", "One or several choices. Add **None of these** where people may not fit."],
  ["**Short** or **Long written answer**, **Table to fill in**", "GML can read these after the person submits."],
  ["**Private note**", "Only the participant can read it. Use it for personal matters."],
  ["**Practice questions**", "For learning. Nothing is stored as a result. Without a right choice it only shows your explanation."],
  ["**Class activity**, **Diagram**", "Steps for the classroom; boxes in levels, with a description in words."],
  ["**A box to tick**, **Photo or file to send**", "A photo or file alone cannot be the whole activity: add a question as well."],
];

const EDITOR = [
  {
    title: "Add a module",
    reach: "**Programmes** > **Workbook** > **Add a module**.",
    do: ["Type a short code, for example M4, and the title. Press **Add module**.", "Press **Open module** and write what participants can do afterwards, one outcome on each line. Press **Save module**."],
    see: ["Use **Up** and **Down** to change the order of modules and activities. Participants see the same order."],
  },
  {
    title: "Make a new activity",
    reach: "The module page, **New activity**.",
    do: ["Choose a starting point: **Reflection**, **Reading with questions** or **Class activity**.", "Type a short code and press **Create activity**."],
    see: ["An editor with a few empty items, and a list named **Problems to correct before publishing**. It shows what is still missing."],
    shots: [["w-e-editor", "The editor: 1 the other languages, 2 the kind of item to add."], ["w-e-publish", "1 The list of problems, with Publish below it."]],
  },
  {
    title: "Write the activity",
    reach: "The activity, **Content**.",
    do: ["Write the title and what the activity is for.", "Press an item to open it. Fill in its boxes.", "To add one, choose the **Kind of new item** and press **Add item**. For a new page press **Add part**.", "Use **Up**, **Down** and **Delete** beside an item. Written text is deleted only after you confirm."],
    see: ["Your text is saved by itself. Wait for **Saved** before you close the page.", "Under **Show only if** you can show a question only to people who chose a certain answer before."],
  },
  {
    title: "Correct the problems",
    reach: "**Problems to correct before publishing**.",
    do: ["Press a line. The item opens and the cursor stands in the right box.", "Correct it and wait for **Saved**. The line disappears."],
    see: ["At the end: **No problems found**, and the **Publish** button."],
  },
  {
    title: "Add a video, picture or PDF, with its rights",
    reach: "**Workbook** > **Media**.",
    do: ["Upload the picture or PDF, or choose a video that is already in the video library.", "Write the **Source and credit** and the **Licence or permission**. Press **Approve rights** only when GML has the permission.", "For a video add captions, chapters and a transcript.", "**Allow keeping it on phones** only if the permission covers it."],
    see: ["In the editor you can now choose it. Without approved rights the activity cannot be published."],
    warn: "**Stop using this** hides the item at once in every activity, also in running ones. It cannot be undone.",
  },
  {
    title: "Hindi and Bhoti",
    reach: "**Content** > **Show Hindi and Bhoti**.",
    do: ["Type the translation under each English text.", "When a person has checked all of it, write that person's name and tick **The Hindi text has been checked: show it to participants**."],
    see: ["Until then participants see the activity in English, with a line that says so."],
    warn: "If you change a text after it was checked, take the tick away until somebody has checked it again. The page does not do this for you.",
  },
  {
    title: "Look at it, then publish",
    reach: "**Preview, as a participant sees it**, then **Publish**.",
    do: ["Look at **Computer width** and **Phone width**.", "Write a short note on this version and press **Publish**."],
    see: ["**Published**. Nothing changes for any cohort until somebody releases it."],
    warn: "A published version can never be changed or removed. To correct it, write a new version.",
  },
  {
    title: "Change an activity that is already published",
    reach: "The activity, **Content**.",
    do: ["Change the text. A new draft starts by itself.", "If you changed the words of a question, the page asks: **Is it still the same question?** Choose **Yes, the same question** only when the meaning is the same.", "Press **Compare wording with the version before**, then **Publish**."],
    see: ["People who have started keep the version they began with. Submitted answers always keep their own questions."],
  },
  {
    title: "Two people edit at the same time",
    reach: "The message **Somebody else changed this draft**.",
    do: ["For each difference choose **Yours** or **Theirs**.", "Press **Save the chosen text**."],
    see: ["Nothing is overwritten without a choice."],
  },
  {
    title: "Copy or archive",
    reach: "The activity: **Make a copy**, or **Archive activity**.",
    do: ["For a similar activity type a code and press **Make a copy**.", "Archive what is no longer needed. **Restore activity** brings it back."],
    see: ["Cohorts that already have an archived activity go on with it."],
  },
];

const TRY = "Everything on the test site is invented. Do not type real names of teachers, children or schools.";
const LIMITS = [
  "The texts on the test site marked **DEMO, not approved content** are examples, not GML's teaching material.",
  "Hindi and Bhoti words on the buttons are drafts that no native speaker has checked yet.",
  "Links to other websites need the internet and are not part of GML.",
];

/** One guide: a title, contents, what comes first, the items, and what to know. */
const guide = (name, lead, items, first = () => "", more = []) => (k) =>
  k.title(name, lead) +
  k.note(TRY) +
  k.toc(items.map((t, i) => [`w${i + 1}`, `${i + 1}. ${t.title}`])) +
  first(k) +
  items.map((t, i) => k.howTo({ ...t, title: `${i + 1}. ${t.title}` }, new Set(), `w${i + 1}`)).join("") +
  k.h2("limits", "Good to know") +
  k.ul([...more, ...LIMITS]);

const WHO_READS = (k) =>
  k.h2("who", "Who can read what you write") +
  k.table(
    ["Text", "Who can read it"],
    [
      ["Boxes marked **Only you can see this**, **My notes**, practice answers", "Only you. GML staff have no screen, report or download that shows them."],
      ["Other answers, before you submit", "Only you."],
      ["Answers you submitted", "GML programme administrators and super administrators. If your cohort has reviewers, also those trainers. Your consent form says GML may share your work with the Department of School Education and the DIETs."],
    ],
  );

export const WORKBOOK_GUIDES = [
  { file: "GML_Workbook_Guide_Trainer.pdf", title: "GML Workbook Guide for Trainers", render: guide("Workbook Guide for Trainers", "Read the work of your cohort, and say that you have read it.", TRAINER, undefined, ["You see names, but no phone numbers, e-mail addresses or usernames."]) },
  { file: "GML_Workbook_Guide_Participant.pdf", title: "GML Workbook Guide for Participants", render: guide("Workbook Guide for Participants", "Read, watch, think and write, at your own pace.", PARTICIPANT, WHO_READS) },
  {
    file: "GML_Workbook_Guide_Administrator.pdf",
    title: "GML Workbook Guide for Programme Administrators",
    render: guide("Workbook Guide for Programme Administrators", "Give activities to a cohort, follow the work and review it.", ADMIN, undefined, ["Workbook figures are never mixed with the baseline and endline questionnaires.", "An activity that is done does not show that the programme had an effect.", "A quiz made for a programme (**Assessments**) is for everyone enrolled in that programme, not for single cohorts. It counts for nothing."]),
  },
  {
    file: "GML_Workbook_Guide_Editor.pdf",
    title: "GML Workbook Guide for Content Editors",
    render: guide("Workbook Guide for Content Editors", "Write, check and publish activities. No technical knowledge needed.", EDITOR, (k) => k.h2("kinds", "Kinds of items") + k.table(["Kind", "Use it for"], KINDS), ["Leadership answers are never scored, and nobody is given a style."]),
  },
];
