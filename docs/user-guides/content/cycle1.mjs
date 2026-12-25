// What ASCEND Cycle 1 (spec 175) adds to the workbook guides: the guide for trainers, and items for participants and
// administrators. Bold words are the words on the screen (locales/en/*.json). Items have the form of workbook.mjs.

export const TRAINER = [
  {
    title: "Find the work of your cohort",
    reach: "**Pending review** in the menu. It is there only while you are a trainer who reviews for a cohort.",
    do: ["Choose your cohort if you have more than one.", "Under **Task** choose one task, or leave **All tasks**.", "Tick **Not looked at yet** and press **Show** to see only what is new."],
    see: [
      "Each person with one word for each task: **Not submitted**, **Submitted**, **Reviewed**, **Done**, **Acknowledged** or **Exempt**.",
      "You never see who has only started, and no unfinished text.",
    ],
    shots: [["c-t-list", "Review: 1 the filters, 2 a person with the tasks."]],
  },
  {
    title: "Read what a person sent, and review it",
    reach: "**Pending review**, then a task with the word **Submitted**.",
    do: ["Read each answer beside its question.", "If it helps, write a **Comment for the participant (optional)**.", "Press **Mark as reviewed**, then **Save**."],
    see: ["**Reviewed on**, with the date. The participant sees the same date, and your comment.", "A review is not a mark. It says that you have read the work, and it changes nothing in the person's progress."],
    warn: "A review cannot be changed or taken back. Check your comment before you press **Save**.",
    shots: [["c-t-review", "One answer: 1 the question and answer, 2 mark it as reviewed."]],
  },
  {
    title: "Work with private parts",
    reach: "A task that says **This task also has private parts**, or a reflection.",
    do: ["Read the answers that are shown. The private parts are not on your page and are not sent to your computer.", "For a reflection press **Acknowledge**, then **Save**. That says only: I have seen that you finished this."],
    see: ["**Acknowledged on**, with the date. You cannot write a comment, because there was nothing for you to read."],
    warn: "Do not ask anybody to show you a private reflection. People write more openly because nobody reads it.",
  },
  {
    title: "When a page says that you have no access",
    reach: "Any page of **Pending review**.",
    do: ["Go back to **Pending review**.", "If the menu entry is gone, your role has ended or was changed. Ask the programme team."],
    see: ["You see only your own cohort. If a person leaves the programme or withdraws the consent, the answers disappear from your page."],
  },
];

/** First in the participants' guide. */
export const PARTICIPANT_SIGN_IN = [
  {
    title: "Sign in for the first time",
    reach: "The website, then **First time here? Use your code**.",
    do: ["Type your username, for example river-000. Capital letters and spaces do not matter.", "Type the one-time code from the programme team.", "Choose your own password and type it twice. Press **Start**."],
    see: ["You are signed in. From now on you use your username and your password. The code is used up.", "Nobody at GML knows your password."],
    warn: "The code works once, and for 72 hours. Never send your code or password to a group chat.",
    shots: [["c-p-start", "Your first sign-in: 1 username, 2 one-time code, 3 Start."]],
  },
  {
    title: "Come back, or get help when you cannot sign in",
    reach: "The sign-in page.",
    do: ["Type your username, or your e-mail address, and your password.", "Password forgotten, or phone lost? Call the programme team. They check who you are and give you a new code."],
    see: ["Your work is where you left it, on every phone or computer.", "After a new code you see **Your sign-in was renewed**, with the date. If you did not ask for it, call the programme team at once."],
    warn: "On a shared phone, sign out when you have finished.",
  },
  {
    title: "Private reflections, and what your trainer sees",
    reach: "An activity from **My learning**.",
    do: ["Look at the line at each box: it says who can read it.", "Write a private reflection as openly as you like, then press **Mark as done**. You can also write on paper and only press **Mark as done**."],
    see: ["Trainer and programme team see only that you have done it, never the text.", "For other activities: **Reviewed on**, with the date and sometimes a comment. A review is not a mark."],
  },
  {
    title: "Add a photo of yourself, if you like",
    reach: "The card **Add your photo, if you like** on Home, or **My profile**. Only where GML has switched photos on.",
    do: [
      "Press **Take photo** or **Choose photo**.",
      "Move the picture with your finger, or use the sliders **Size**, **Left and right** and **Up and down**. The frame shows exactly what is saved.",
      "Press **Save photo**. In **My profile** you can choose another one at any time, or press **Remove photo**.",
    ],
    see: ["Only you and the programme team can see it, never your trainer or other participants.", "**Later** brings the card back after a week, at most twice. **No, thank you** ends it. Nothing waits for a photo."],
    warn: "A backup may keep a removed photo for some time.",
    shots: [["c-p-photo", "Your photo: 1 the frame, 2 save."]],
  },
];

/** First in the administrators' guide. */
export const ADMIN_PEOPLE = [
  {
    title: "Check a list of people",
    reach: "**Programmes** > **Onboard participants**.",
    do: [
      "Press **Download sample** and fill in your own file. Write **yes** under identityVerified only when somebody has checked who the person is.",
      "Choose the cohort and the file. Under **The other district's list** choose the other file too.",
      "Press **Check only**.",
    ],
    see: ["Each line has one word and a reason: **Ready**, **Existing login**, **On paper**, **On hold**, **Already in** or **Refused**.", "Nothing about anybody is saved. The **Check number** is the same for everybody who checks the same list."],
    warn: "A list with real names never goes into a chat, an e-mail group or a shared folder.",
    shots: [["c-a-check", "A checked list: 1 the state of a line, 2 the check number."]],
  },
  {
    title: "Apply the list (Super Admin)",
    reach: "The same page, after **Check only**.",
    do: [
      "Compare the **Check number** with the one you were told.",
      "Tick a line with **Existing login** only when the person has confirmed that it is theirs. Tick a line **On paper** to enrol without a login.",
      "Press **Apply**, and confirm.",
      "For a line **On hold**: check the identity, then open **Release**, choose the proof, tick that you have seen it, and give a reason without names or numbers.",
    ],
    see: ["A report with the result of each line. The same list again changes nothing.", "If anything has changed since the check, nothing is saved and you check again."],
    warn: "A refused line cannot be released. Correct the list, or the record it speaks of.",
  },
  {
    title: "Give a person the first code",
    reach: "**Programmes**, the cohort, then the person.",
    do: ["Make sure that you speak to the right person: face to face, or by calling the number that was checked.", "Press **Give a one-time code**.", "Give the username and the code to this person only, and say that the code works for 72 hours."],
    see: ["The code is on your screen once. It is in no list, no download and no record.", "If it went to the wrong person, press **Cancel the code**."],
    warn: "Never send a code to a group, and never write codes into a table. After 300 wrong codes from one hall the code page stops there for up to 15 minutes, so let people sign in for the first time before the training day. If it happens: use mobile data, or wait.",
    shots: [["c-a-code", "The person's page: 1 give a code."]],
  },
  {
    title: "Renew a lost sign-in (Super Admin)",
    reach: "The person's page.",
    do: ["Check who is calling: call back the number that was checked.", "Press **Renew this sign-in** and confirm. Give the new code to the person."],
    see: ["The old password stops at once and every device is signed out. The work of the person is safe.", "The person sees **Your sign-in was renewed**, with the date."],
  },
  {
    title: "Name a trainer who reviews",
    reach: "**Programmes** > **Programme staff**.",
    do: ["Choose the person, the role trainer, the dates and **one cohort**.", "Tick **Reviews submissions** and save."],
    see: ["The trainer has **Pending review** in the menu, for this cohort only.", "Without a cohort the form refuses for ASCEND. If you take the tick away, the access ends with the next click."],
  },
  {
    title: "A person's photo",
    reach: "The person's page. Only where GML has switched photos on.",
    do: ["Only the person can add a photo. If it is not suitable, press **Remove this photo**."],
    see: ["You see it while the consent of the person stands. It is in no list, report or download."],
  },
  {
    title: "Confirm work that was done on paper",
    reach: "**Workbook** > **Progress** > **Numbers**, then **Paper work** beside the name of the person.",
    do: ["Look at the finished work on paper.", "Under **Tasks finished on paper** tick the tasks, tick **I have seen the finished work on paper**, and press **Confirm**."],
    see: ["The task shows **Done on paper**, with your name and the day. It counts as done, and apart from work that was sent here.", "**Take back** asks for a reason and opens the task again. Do not write the name of another person there."],
    warn: "This is not an exemption. **Exempt** means that the person does not have to do the task at all.",
    shots: [["c-a-paper", "Paper work of one person: 1 the tasks, 2 I have seen it, 3 confirm."]],
  },
  {
    title: "Read the numbers of a cohort",
    reach: "**Workbook** > **Progress** > **Numbers**.",
    do: ["Choose the cohort and press **Show**.", "Press **Download these numbers (CSV)** for the same figures as a file."],
    see: [
      "**Assigned** is what was released, without exemptions. **Outstanding** is assigned and not done.",
      "**Done here** and **Done on paper** are counted apart. **Reviewed** means that a trainer has read it. **Acknowledged** means that a trainer has seen that it was finished.",
    ],
  },
  {
    title: "Correct an attendance mark",
    reach: "The attendance sheet of the ASCEND session.",
    do: ["Change the mark. Under **Why is this mark being changed?** write the reason, without the name of anybody and without details of an illness.", "Save."],
    see: ["The old mark, the new mark, your name and the reason are kept.", "An excused absence is shown apart. There is no percentage until GML has decided how it counts."],
    warn: "In the data table an ASCEND mark can no longer be changed or deleted. RTT sessions work as before.",
  },
  {
    title: "Look at quiz results, and check a Google Forms file",
    reach: "**ASCEND monitoring and learning** > **Quiz results**.",
    do: ["Choose the cohort and press **Show**.", "For a Google Forms file: the form needs a question for the **LMS username**. Choose the result file and press **Check the file**."],
    see: ["Each line has a word: **Matched, not confirmed**, **Unmatched**, **Duplicate**, **Disputed** or **Pending**. No row is never a zero.", "The file is read and forgotten. Nothing is stored and nobody gets credit."],
    warn: "A typed username does not prove who filled in the form.",
    shots: [["c-a-quiz", "The check of an invented result file: 1 the file, 2 what each line is."]],
  },
];
