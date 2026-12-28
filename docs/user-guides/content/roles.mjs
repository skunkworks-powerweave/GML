// The guides for each role: one job on one page, in the simplest words. Bold words are the words on the screen
// (apps/web/src/i18n/locales/en). A job: id, t (I want to ...), when, do (at most six steps), see, no ([trouble, help]...),
// note, shots. Pictures: content/role-shots.mjs, on a throwaway copy with invented people.

const TEAM = "the programme team";
const HELP = "Call the programme team. You get the phone number together with your sign-in.";

// ── Pages that several guides share ──

const signInMail = {
  id: "signin", t: "Sign in",
  when: "Every time you want to work on the platform.",
  do: [
    "Open the link that you got from GML. Do you see only the button **Sign in**? Press it.",
    "Type your e-mail address and your password. (1, 2)",
    "Press **Sign in**. (3)",
    "The first time: press **Settings** (perhaps under **More**) and go to the end of the page. Type the old password once and a new one two times. Press **Change password**.",
  ],
  see: "Your start page with your name.",
  no: [
    ["“Incorrect email or password”", "Look for a wrong letter or a space at the end. Then type it again."],
    ["Password forgotten", "There is no e-mail for it. Ask an administrator of GML for a new password."],
  ],
  shots: ["g-login"],
};
const help = (more) => ({
  id: "help", t: "Get help on any page",
  when: "You don't know what a page is for, or what to press.",
  do: [
    "Press the round button with the question mark. (On a computer it is in the top line.)",
    "Press **Take a tour of this page**. Short notes show you the buttons, one after the other. (1)",
    "Under **Download my user guide** you find this guide again. (2)",
    "Under **Helpdesk** press **Open helpdesk ticket** to write to GML. (3)",
  ],
  see: "A box with help for the page that you are on.",
  no: [["The help is not enough", more ?? HELP]],
  shots: ["g-help"],
});
const language = (phone) => ({
  id: "language", t: "Change the language, or sign out",
  when: "You want Hindi or Bhoti buttons. Or somebody else uses the same phone or computer.",
  do: [
    ...(phone
      ? ["Press **Menu**, then **Settings**. Go down to **Language**. On a computer press the small globe in the top line."]
      : ["Press the small globe in the top line. (1) On a phone press **Menu**, then **Settings**."]),
    phone ? "Choose English, हिंदी or བོད་ཡིག. (1)" : "Choose English, हिंदी or བོད་ཡིག. (2)",
    phone ? "To sign out, press the small door with the arrow in the top line. (2)" : "To sign out, press the small door with the arrow in the top line. (3)",
  ],
  see: "The buttons and menus change at once. The tasks of the workbook stay in English. The way back to English is the same.",
  no: [["I share my phone", "Always sign out when you have finished. Your work is saved."]],
  shots: [phone ? "g-settings" : "g-language"],
});
const gate = (name) => ({
  id: "gate", t: `Open the section ${name}`,
  when: `You press **${name}** and a page asks for a section password.`,
  do: [
    "Ask the programme team for the section password. It is not your own password.",
    "Type it. (1)",
    "Press **Unlock section**. (2)",
  ],
  see: "The section opens. It closes again after some time. Then you type the password again.",
  no: [
    ["Wrong password", "After five wrong tries the section stays closed for 15 minutes. Wait, then try again."],
    ["It worked last week", "The password is changed from time to time. Ask for the new one."],
  ],
  shots: ["g-r-gate"],
});

// ── ASCEND participant ──

const PARTICIPANT = {
  file: "GML_Guide_ASCEND_Participant.pdf", page: "phone", title: "Guide for ASCEND participants",
  lead: "For school leaders who take part in the ASCEND training",
  minute: {
    text: "You take part in the ASCEND training. Here you do the tasks of your workbook, before and after each training day. A phone is enough.",
    can: ["Do your tasks, stop, and go on later.", "Write private notes that only you can read.", "See your training days.", "Read what your trainer says about your work."],
    cannot: ["See the work of other people.", "Change an answer after you have pressed **Submit**.", "Break anything by pressing a wrong button. So try things out."],
    help: HELP, phone: "team",
  },
  groups: [
    ["Getting in", [
      {
        id: "first", t: "Sign in for the first time",
        when: "You have a username and a one-time code from the programme team. Do this at home, before the training day.",
        do: [
          "Open the link. Do you see only the button **Sign in**? Press it. Then press **First time here? Use your code**. (1)",
          "Type your username. (2)",
          "Type the code. (3)",
          "Think of a password with at least 8 letters or numbers. Type it two times. (4)",
          "Press **Start**. (5)",
        ],
        see: "Your start page with your name. From now on you need your username and your new password. The code is used up.",
        no: [
          ["“This username and code do not work together”", "Look at every letter again. Capital letters and spaces don't matter."],
          ["The code is older than three days", "Call the programme team and ask for a new one."],
        ],
        shots: ["g-start-0", "g-start"],
      },
      {
        id: "again", t: "Sign in again",
        when: "Every other day.",
        do: ["Open the link. Do you see only the button **Sign in**? Press it.", "Type your username or your e-mail address. (1)", "Type your password. (2)", "Press **Sign in**. (3)"],
        see: "Your start page. Everything is where you left it, on every phone and computer.",
        no: [
          ["“Incorrect username or password”", "Try once more, slowly. Still no? See **Get back in without your password**."],
          ["“Many people are signing in right now”", "Wait one minute. Nothing is lost."],
        ],
        shots: ["g-login"],
      },
      {
        id: "look", t: "Find your way around",
        when: "You are signed in and look at your start page.",
        do: [
          "**Continue** opens your next task. (1)",
          "The five buttons at the bottom are always there. (2) **My learning** has your tasks. **My programmes** has your training days and forms.",
          "The question mark gives help. (3)",
          "The small door signs you out. (4)",
        ],
        see: "Under **Today** you see what is waiting for you.",
        no: [["I am lost", "Press **Dashboard** at the bottom. You are back at the start."]],
        shots: ["g-p-home"],
      },
    ]],
    ["Your first two forms", [
      {
        id: "consent", t: "Fill in the consent form",
        when: "Once, at the beginning. Without this form you can write, but you can't send your tasks.",
        do: [
          "Press **My programmes**, then **Open** beside **Consent form**.",
          "Part A: check your details and fill in every empty box.",
          "Part B: read each point and tick **I agree** at each one. (1) Part C has one box more. Tick it too.",
          "At the end tick **I agree and give my consent** (2). Type your full name and your place. (3)",
          "Press **Submit consent**. (4)",
        ],
        see: "A thank-you line. Under **My programmes** the form says **Submitted, awaiting verification**, and later **Verified**.",
        no: [
          ["“Please correct the marked fields”", "A box is empty or a tick is missing. Go up. The page shows you where."],
          ["I want to sign on paper", "Then don't fill in this form. Give the paper to the programme team."],
        ],
        shots: ["g-p-consent", "g-p-consent-end"],
      },
      {
        id: "survey", t: "Answer the questionnaire",
        when: "Two times: at the beginning (**Baseline**) and at the end (**Endline**). It has 15 questions.",
        do: [
          "Press **My programmes**, then **Start** beside the questionnaire.",
          "Choose one number from 1 to 5 for each question. (1)",
          "Press **Next**. (2) You want to stop? Press **Save draft**. (3)",
          "At the end press **Review answers** and look at everything once more.",
          "Press **Submit questionnaire**.",
        ],
        see: "**Submitted**. There are no marks. No answer is right or wrong.",
        no: [
          ["**Not yet available**", "The programme team has not opened it yet."],
          ["I want to change an answer", "Before you send: yes. After that nobody can change it."],
        ],
        shots: ["g-p-survey", "g-p-survey-end"],
      },
    ]],
    ["Your tasks", [
      {
        id: "find", t: "Find your tasks",
        when: "Before and after every training day.",
        do: [
          "Press **My learning** at the bottom.",
          "You see three modules. A line above each task says when to do it: before the session, in the session, or after the session.",
          "Press **Do this next**. (1) Or press the name of any other task.",
        ],
        see: "The task opens. On the list a small word says how far you are: **Not started**, **In progress**, **Submitted** or **Done**.",
        no: [
          ["**Ready to submit**", "You have written everything, but it is not sent yet. Open the task and press **Submit**."],
          ["The list is empty", "Your tasks are not open yet. Ask the programme team."],
          ["**Optional**", "You may do it. You don't have to."],
        ],
        shots: ["g-p-learn"],
      },
      {
        id: "do", t: "Do a task, stop, and go on later",
        when: "You have opened a task.",
        do: [
          "Press **Start**.",
          "Read. Write your answer in the white box. (1)",
          "Wait until you see **Saved**. You don't have to press anything for that.",
          "**Next** brings you to the next part.",
          "You want to stop? Press **Save and leave**. (2)",
        ],
        see: "Your words stay there. Later press **My learning** and then the name of this task.",
        no: [["**Continue** opens another task", "It goes to the next task in the list. Yours is safe under **My learning**."], ["It doesn't say **Saved**", "See **Know what to do when it says: Not saved yet**."]],
        shots: ["g-p-write"],
      },
      {
        id: "table", t: "Fill in a table",
        when: "The booklet has a table. On your phone each row is a box of its own.",
        do: [
          "Above each white box you see what belongs there. (1, 2)",
          "Write a few words. You don't need whole sentences.",
          "Go down to the next row.",
          "**Add a row** gives you one more row, if the task allows it.",
        ],
        see: "**Saved** below the table.",
        no: [["**Required** and **If you like**", "**Required** must be filled in. **If you like** may stay empty."]],
        shots: ["g-p-table"],
      },
      {
        id: "send", t: "Check your answers and send them",
        when: "Your task is finished. Now your trainer can read it.",
        do: [
          "Press **Next** until you see **Check and submit**.",
          "Read your answers once more. You want to change something? Press **Back**.",
          "Press **Submit**. (1)",
        ],
        see: "**Submission received**, with the date. Your trainer and the programme team can read it now. By your consent form GML may also share it with the Department of School Education and the DIETs.",
        no: [
          ["“Your consent form is needed”", "Press the link and fill in the form. Your text stays."],
          ["“Please check these first”", "A box is empty. Press its name to go there."],
        ],
        note: "After **Submit** you can't change your answers.",
        shots: ["g-p-check"],
      },
      {
        id: "private", t: "Write something only for yourself",
        when: "The task is a reflection, or the box says **Only you can see this**.",
        do: [
          "Look at the line above the box. It says who can read it. (1)",
          "Write openly. (2) You can also write on paper.",
          "At the end press **Mark as done**. (3)",
        ],
        see: "Your trainer sees only that you have done it. Nobody at GML can read your words.",
        no: [["I don't want to write here", "That is fine. Write on paper and press **Mark as done**."]],
        shots: ["g-p-private", "g-p-private-end"],
      },
      {
        id: "film", t: "Watch a film",
        when: "A task has a film.",
        do: [
          "Press the small arrow in the film. (1)",
          "The connection is slow? Choose a smaller picture under **Quality**.",
          "You can't listen now? Press **Read instead** or **Transcript** and read the words.",
          "Press **Mark as done** when you have finished.",
        ],
        see: "The film. You see your name on top of the picture. That is normal.",
        no: [["The film doesn't start", "Wait a moment and press the arrow again. A film needs a good connection."]],
        shots: ["g-p-film"],
      },
      {
        id: "notes", t: "Read your private notes again",
        when: "You want to see what you wrote for yourself.",
        do: ["Press **My learning**, then **My notes** at the top.", "You see your notes, sorted by task. You can change them here.", "**Open the activity** brings you to the task. (1)"],
        see: "Only your own notes. Nobody else has this page.",
        no: [["**Delete**", "This removes your note for ever. You don't have to press it."], ["I see **Saved copies**", "You wrote on two devices. Here are the words that were left over, so that nothing is lost."]],
        shots: ["g-p-notes"],
      },
    ]],
    ["After the training day", [
      {
        id: "reviewed", t: "See what your trainer said",
        when: "Some days after you have sent a task.",
        do: ["Press **My learning**.", "Press the name of the task that you have sent.", "Look for **Reviewed on**. (1)"],
        see: "The date, and sometimes some words for you. It is not a mark.",
        no: [["There is nothing", "Your trainer has not read it yet. That can take some days."]],
        shots: ["g-p-reviewed"],
      },
      {
        id: "days", t: "See your training days",
        when: "You want to know when the next day is, or if you were marked as present.",
        do: ["Press **My programmes** at the bottom.", "Go down to the name of your group.", "**Attended** counts the days you were there. (1)", "Below you see each day, with place and time. (2)"],
        see: "**Your attendance: Present**, or **Late**, **Absent**, **Excused**.",
        no: [["The mark is wrong", "Tell the programme team. They can correct it."]],
        shots: ["g-p-days"],
      },
    ]],
    ["When something doesn't work", [
      {
        id: "lost", t: "Get back in without your password",
        when: "You forgot your password or your username, or you lost your phone.",
        do: [
          `Call ${TEAM}. They make sure that it is really you.`,
          "You get a new one-time code.",
          "On the sign-in page press **Forgot?**, then **I have a code**. (1)",
          "Type your username, the new code and a new password two times. Press **Start**.",
        ],
        see: "**Your sign-in was renewed**, with the date. Press **Continue**. All your work is still there.",
        no: [["“Password reset is unavailable”", "That is about e-mail. Your way is **I have a code**, on the same page."], ["I see “renewed”, but I did not ask for a code", "Call the programme team at once."]],
        note: "Never send your code or your password to a chat group.",
        shots: ["g-forgot"],
      },
      {
        id: "offline", t: "Know what to do when it says: Not saved yet",
        when: "Your phone has no connection for a moment.",
        do: ["Look at the top left. It says that you are offline.", "**Leave the page open.** Don't close it.", "You can go on writing.", "Go to a place with a better connection and wait."],
        see: "**Saved**. The platform tries again by itself.",
        no: [
          ["“Your sign-in ended”", "Leave the page open. Press **Sign in again**. Your text is saved after that."],
          ["“You changed this in two places”", "You wrote on two devices. Choose **Keep this one**, **Keep the other** or **Keep both**."],
        ],
        shots: ["g-p-offline"],
      },
      help(), language(true),
    ]],
  ],
  check: [
    ["Before the training day", ["I have signed in once at home.", "My consent form is sent.", "My questionnaire is sent.", "The tasks **before the session** are done."]],
    ["On the training day", ["My phone is charged.", "I know my username and my password.", "I have my booklet and a pen with me."]],
    ["After the training day", ["The tasks **after the session** are done.", "I have looked at the words of my trainer."]],
  ],
  words: [
    ["Username", "Your name on the platform, for example river-000."],
    ["One-time code", "Opens your account once. It works for three days."],
    ["Dashboard", "Your start page."],
    ["Module", "One big part of the workbook. There are three."],
    ["Task, activity", "One exercise from the booklet."],
    ["Session", "A training day, or a part of it."],
    ["Submit", "Send your answers. After that they stay as they are."],
    ["Mark as done", "Say that you have finished. Nothing is sent."],
    ["Baseline, endline", "The same 15 questions, at the beginning and at the end."],
    ["Verified", "The programme team has looked at your form. It is fine."],
    ["DIET", "The district's institute for teacher training."],
  ],
  qa: [
    ["Do I get marks?", "No. Nobody gives marks for your tasks."],
    ["Can I use a computer too?", "Yes. Use the same username and password. Your work is there too."],
    ["Can others in my group read my answers?", "No. Only you, your trainer and the programme team. GML may also share sent answers with the Department of School Education and the DIETs, as your consent form says. Never your private notes."],
    ["I have no phone or no internet. What now?", "Do the tasks on paper. Show them to the programme team. They tick them for you."],
    ["I pressed something by mistake. Is that bad?", "No. Only **Submit** is final, and it has a page of its own."],
  ],
};

// ── ASCEND trainer ──

const TRAINER = {
  file: "GML_Guide_ASCEND_Trainer.pdf", title: "Guide for ASCEND trainers",
  lead: "For trainers who lead an ASCEND group in Leh or Kargil",
  minute: {
    text: "You lead the training days of one group. Here you see which tasks your group has done, and you read their answers.",
    can: ["See for each person which tasks are done.", "Read the answers that people have sent.", "Write a comment to one person.", "Read all tasks and see the films before the training day."],
    cannot: ["See the other group.", "Read private notes. You see only: done.", "See what somebody has begun and not sent.", "Give marks. There are none.", "Take back a review."],
    help: HELP, phone: "team",
  },
  groups: [
    ["Getting in", [signInMail]],
    ["Before a training day", [
      {
        id: "tasks", t: "Read the tasks and see the films",
        when: "You prepare a training day.",
        do: ["Press **Review** in the menu.", "Press **Read the tasks and films**.", "Press the name of a task. (1) M1 means module 1, A01 means activity 1.", "Press **Next** to see the other parts. **Back to the list** brings you back."],
        see: "The whole task. You can read it, but you can't type or tick anything. All questions with their choices stand together below the task.",
        no: [["The button is not there", "GML has not switched it on yet. Ask the programme team."], ["A task is missing", "It is not open for your group yet."]],
        shots: ["g-t-tasks"],
      },
      {
        id: "list", t: "See who has done which task",
        when: "You want to know if your group is ready.",
        do: ["Press **Review** in the menu.", "You see one box for each person, with all tasks.", "Choose one task in the line at the top, or **All tasks**. Press **Show**. (1)", "Press the green name of a task to read the answers. (2) Other names say **Not submitted**, so there is nothing to read."],
        see: "One word for each task: **Not submitted**, **Submitted**, **Reviewed**, **Done**, **Acknowledged**, **Done on paper** or **Exempt**.",
        no: [
          ["**Not submitted**", "The person has not sent it. You can't see if it was begun."],
          ["Somebody is missing", "The person has left the group, or belongs to the other group. Ask the programme team."],
        ],
        shots: ["g-t-list"],
      },
    ]],
    ["After people have sent their work", [
      {
        id: "new", t: "See only what is new",
        when: "You come back after some days.",
        do: ["Press **Review**. Choose **All tasks**.", "Tick **Not looked at yet**.", "Press **Show**. (1)", "Press the name of a task. (2)"],
        see: "Sent tasks that nobody has reviewed yet, and private tasks that nobody has acknowledged yet.",
        no: [["**Nothing to show.**", "Good. You have looked at everything."], ["The tick is gone", "Tick it again when you come back to the list."]],
        shots: ["g-t-list"],
      },
      {
        id: "review", t: "Read an answer and write a comment",
        when: "A task says **Submitted**.",
        do: [
          "Press the name of the task. Read each answer below its question. (1)",
          "Write a kind sentence in the box, if you like. The person reads it.",
          "Press **Mark as reviewed**. (2)",
          "Read your sentence once more. Press **Save**.",
        ],
        see: "**Reviewed on**, with the date. The person sees the date and your words.",
        no: [
          ["“No consent stands for this person”", "Nothing can be saved now. Tell the programme team."],
          ["“This has already been reviewed”", "Another trainer was faster. Only the first review is kept."],
        ],
        note: "A review can't be changed or taken back. It is not a mark.",
        shots: ["g-t-answer"],
      },
      {
        id: "private", t: "Handle a private task",
        when: "A task in the list says **Done**.",
        do: ["Press the name of the task. It says that the written parts are private. (1) Nobody can read them.", "Press **Acknowledge**, then **Save**. (2)", "This says to the person: I have seen that you finished."],
        see: "**Acknowledged on**, with the date.",
        no: [["I want to write a comment", "That is not possible here. You have not read anything."]],
        note: "Never ask anybody to show you a private text. People write openly because nobody reads it.",
        shots: ["g-t-private"],
      },
    ]],
    ["When something doesn't work", [
      {
        id: "noaccess", t: "Know what to do when a page doesn't open",
        when: "You read “not found”, or **Review** is gone from the menu.",
        do: ["Press **Review** in the menu and start again from the list.", "**Review** is not in the menu? Then your time as a trainer has ended here, or somebody has changed it.", "Ask the programme team."],
        see: "Your own group only. That is right: each trainer sees one group.",
        no: [["An answer was there yesterday", "The person has left, or has taken back the consent. Then GML may not show the answers."]],
        shots: [],
      },
      help(), language(),
    ]],
  ],
  check: [
    ["Before the training day", ["I can sign in.", "I have read the tasks and seen the films.", "I know who has done the tasks **before the session**."]],
    ["On the training day", ["I don't need the platform for teaching.", "I remind people: finish the tasks **after the session**."]],
    ["After the training day", ["I look at **Not looked at yet** two times a week.", "I write a kind sentence where it helps."]],
  ],
  words: [
    ["Cohort", "Your training group."],
    ["Submitted", "The person has sent the answers. You can read them."],
    ["Reviewed", "A trainer has read them."],
    ["Done", "The person has finished a private task."],
    ["Acknowledged", "A trainer has seen that a private task is finished."],
    ["Done on paper", "The programme team has seen the work on paper."],
    ["Exempt", "The person doesn't have to do this task."],
    ["Consent", "The form in which the person agrees that GML may read the answers."],
    ["Module", "One big part of the workbook. There are three."],
    ["Dashboard", "Your start page."],
  ],
  qa: [
    ["How fast must I review?", "GML tells you. A good rule is one week."],
    ["Do I have to write a comment?", "No. **Mark as reviewed** is enough."],
    ["Can I correct my comment later?", "No. Read it before you press **Save**."],
    ["May I show an answer to the whole group?", "Only if the person says yes."],
    ["Can I work on my phone?", "Yes. **Review** is at the bottom of the page."],
  ],
};

// ── Programme Admin ──

const ADMIN = {
  file: "GML_Guide_Programme_Admin.pdf", title: "Guide for Programme Admins",
  lead: "For the GML team that runs ASCEND and RTT every day",
  minute: {
    text: "You run the daily work: people, forms, tasks, training days and numbers. Work on a computer.",
    can: ["Check a list of new participants.", "Give people their first code.", "Check consent forms.", "Open tasks and questionnaires for a group.", "Take attendance.", "See progress and download it.", "Create logins for trainers, teachers, mentors and observers."],
    cannot: ["Let new people in from a list. Only the Super Admin does that.", "Give a new code or password to an ASCEND participant who has already signed in. Only the Super Admin does that.", "Read private notes. Nobody can."],
    help: "Ask your Super Admin first. For a technical fault the Super Admin calls the IT team.",
  },
  groups: [
    ["Getting in", [
      signInMail,
      {
        id: "around", t: "Find your way around ASCEND",
        when: "You want to do anything for ASCEND.",
        do: ["Press **Programmes** in the menu. The links at the top lead to consent forms, reports, groups, new participants and monitoring. (1)", "Press the name of a group to see its people. (2)", "Press **Workbook** in the menu for the tasks and the progress."],
        see: "All groups with the number of people. A group is called **cohort** on the screen.",
        no: [["I can't find **All tables**", "Go down in the menu. Or press **All tables** on your **Dashboard**. It has every list of the platform."]],
        shots: ["g-a-menu"],
      },
    ]],
    ["Bring people in", [
      {
        id: "cohort", t: "Make a group",
        when: "A new district or a new round starts. A group is called **cohort** on the screen. You need it before you add people.",
        do: [
          "**Programmes**, then **Make or change a cohort**.",
          "Choose the programme **ASCEND**. (1)",
          "Type a short **Code**, for example LEH-1, and the **Name** that people shall see. (2)",
          "Choose the first and the last day, if you know them. Leave the status on **running**.",
          "Press **Add row**. (3)",
        ],
        see: "The group in the table below, and under **Programmes**.",
        no: [["It says the code exists already", "Every group needs its own code. Take another one."], ["The name is wrong", "Move the table to the right, press **Edit**, change it and press **Save changes**."]],
        shots: ["g-a-cohort"],
      },
      {
        id: "check", t: "Check a list of new people",
        when: "You have a list from a district. Nobody gets in by this step.",
        do: [
          "**Programmes**, then **Onboard participants**.",
          "Press **Download sample**. Fill in your list in the same way. Under identityVerified write **yes** only if somebody has really checked the person.",
          "Choose the cohort. (1)",
          "Choose your file. (2) Below, choose the list of the other district too.",
          "Press **Check only**. (3)",
        ],
        see: "A table with one word for each person. Nothing is saved.",
        no: [["The whole file is refused", "One column has a wrong name. Use the sample file."], ["What belongs under institutionKind?", "**school**, if you fill in school and zone. **institution**, if you fill in institutionName. In every other case **na**."]],
        note: "A list with real names never goes into a chat or a shared folder.",
        shots: ["g-a-check"],
      },
      {
        id: "words", t: "Understand the result of the check",
        when: "You have pressed **Check only**.",
        do: [
          "**Ready**: all is fine.",
          "**On hold**: the name or the phone number exists twice. Find out who is who.",
          "**Refused**: something is missing. Correct your list.",
          "**Already in**: nothing to do. **On paper**: no e-mail address, so no sign-in.",
          "Write down the **Check number**. (1) Give it to the Super Admin, together with the same file.",
        ],
        see: "The Super Admin checks the same file and must see the same number. Then the Super Admin lets the people in.",
        no: [["The numbers are different", "One of you has another file. Check again."]],
        shots: ["g-a-checked"],
      },
      {
        id: "person", t: "Find one person",
        when: "Somebody calls you.",
        do: ["Press **Programmes**.", "Press the group, for example **Cycle 1, Leh**.", "Press the name of the person. (1)"],
        see: "One page about this person: details, sign-in, group and consent. Training days stand on the page of the group.",
        no: [["The name is not there", "Look in the other group. Still not there? Then the person is not in ASCEND yet."]],
        note: "**Record as completed** and **Record as not completed** close the place of a person. Don't press them now.",
        shots: ["g-a-person"],
      },
      {
        id: "code", t: "Give somebody the first code",
        when: "The person has never signed in.",
        do: [
          "Make sure who it is: face to face, or call the number that was checked.",
          "Open the page of the person and press **Give a one-time code**. (1)",
          "Write down username and code at once. You see the code only one time.",
          "Give both to this person only. Say: the code works once, for three days.",
        ],
        see: "The code on your screen. After you leave the page it is gone.",
        no: [
          ["“This login has been used”", "The person has signed in before. Only the Super Admin can help."],
          ["The wrong person got it", "Press **Cancel the code** at once."],
        ],
        note: "Never write codes into a chat group or a table.",
        shots: ["g-a-code"],
      },
      {
        id: "consent", t: "Check a consent form",
        when: "Your start page says that forms are waiting.",
        do: ["**Programmes**, then the link **consent forms**.", "Press **Open the form** (1) and read it. It opens in a new tab. Close the tab to come back.", "Everything is right? Press **Verify** (2), then **Accept the form**.", "Something is wrong? Write why, press **Reject** (3), then **Reject the form**."],
        see: "**Verified**. The person sees it too.",
        no: [["I rejected a form", "You can't take that back. The person reads your reason and fills in the form again."], ["The person takes back the consent", "Press **Record withdrawal**. Then GML may not use the answers any more."]],
        shots: ["g-a-consent"],
      },
      {
        id: "paperform", t: "Put in a paper consent form",
        when: "A person has signed on paper.",
        do: ["Take a photo or make a PDF of the signed form.", "Open the page of the person and go to **Upload a paper consent form**.", "Choose the programme.", "Choose the file (1), then press **Send**.", "Now check the form as on the page before."],
        see: "“Your form was sent”. In the list of consent forms it says **Received**, and after your check **Verified**.",
        no: [["The file is not accepted", "Use a PDF, a JPEG or a PNG, not larger than 9 MB."]],
        shots: ["g-a-consent-paper"],
      },
      {
        id: "create", t: "Create a login for a trainer",
        when: "The trainer has no login yet. Teachers, mentors and observers get a login in the same way. ASCEND participants don't: they come in with a list.",
        do: ["Press **Users** in the menu.", "Type the e-mail address (1) and the full name.", "Choose the role. (2) For a trainer choose **Member**.", "Press **Generate** for a password. (3) Write it down.", "Press **Create account**. (4)", "Give the password to the person yourself."],
        see: "The person in the list below. Now go to **Make somebody a trainer**.",
        no: [["The address exists already", "The person has a login. Look for the name in the list."]],
        note: "Never send a password to a chat group.",
        shots: ["g-a-create"],
      },
      {
        id: "trainer", t: "Make somebody a trainer",
        when: "The person has a login. If not, see **Create a login for a trainer**.",
        do: [
          "**All tables**, then **Programme staff**.",
          "Choose the person (1) and the programme ASCEND.",
          "Choose **one** cohort. (2) Choose the role **trainer**.",
          "Choose **yes** under **Reviews submissions**. (3)",
          "Press **Add row**. (4)",
        ],
        see: "The trainer has **Review** in the menu and sees this group only.",
        no: [["The form is refused", "The cohort is missing."], ["The trainer should not read answers any more", "Move the table to the right and press **Edit** in the row. Choose **no** under **Reviews submissions**. Press **Save changes**."], ["The trainer stops for good", "Press **Revoke** in the row and write a reason."]],
        shots: ["g-a-staff"],
      },
    ]],
    ["Open things for a group", [
      {
        id: "window", t: "Open or close a questionnaire",
        when: "The group should answer the **Baseline** (at the beginning) or the **Endline** (at the end).",
        do: ["**Programmes**, then **ASCEND monitoring and learning**.", "Go down to **Questionnaire availability** and find your group.", "Leave the dates empty, or choose them.", "Look once more: is it the right group, and **Baseline** or **Endline**? Then press **Open or update**. (1)", "Later press **Close** (2), then **Close it**."],
        see: "**Open**. People find the questionnaire on their start page.",
        no: [["Somebody can't open it", "The consent form is missing."], ["I closed it too early", "Press **Open or update** again. Nothing was lost."]],
        shots: ["g-a-window"],
      },
      {
        id: "look", t: "Look at a task as participants see it",
        when: "Before you open a task for a group.",
        do: ["Press **Workbook** in the menu.", "Press the name of the task. The page that opens can also change the task.", "Don't type anything there. Go straight to **Preview, as a participant sees it**.", "Press **Phone width** to see it as on a phone."],
        see: "The whole task. Nothing that you press inside the preview is saved.",
        no: [["I found a mistake in the text", "Write down the task and the mistake, and tell the person who looks after the texts. Don't change a text while a group works on it."]],
        shots: ["g-a-task"],
      },
      {
        id: "release", t: "Open a whole module for a group",
        when: "Before the first task of a module.",
        do: ["Press **Workbook**, then **Open module**. This shows the page of the module. Nothing is open yet.", "Go to the end of the page, to **Release the whole module**.", "Choose your cohort. (1) Another one may already stand there.", "Press **Continue**. (2) Read the name of the cohort and the number of people.", "Has the group started already? Write a reason. Participants read it.", "Press **Release**."],
        see: "Every task of the module is open. People get a message in their **Inbox**.",
        no: [["“Nothing is left to release”", "This group has all tasks of the module already."], ["The wrong group", "Open each task and press **Stop** at this group. Nobody loses anything."]],
        shots: ["g-a-module"],
      },
      {
        id: "change", t: "Change or stop one task for a group",
        when: "A date is wrong, or the group should not do this task.",
        do: ["Press **Workbook**, then the name of the task.", "Go to **Releases to cohorts** and find the name of your group.", "To change a date press **Change this release** under this name. (1) Then press **Save changes**.", "To close the task for this group press **Stop** (2), then **Stop** once more."],
        see: "The new date. After **Stop** people can still read what they wrote.",
        no: [["I stopped it by mistake", "Press **Open again**, two times."], ["A reason is needed", "Only if you change **Required** or **Optional**. Write one simple sentence. Participants read it."]],
        shots: ["g-a-release"],
      },
    ]],
    ["Training days", [
      {
        id: "day", t: "Put in a training day",
        when: "A date is fixed.",
        do: [
          "**All tables**, then **Training sessions**. ASCEND days are in this list too. Go to **Add new**.",
          "Choose the programme **ASCEND** (1) and the cohort. (2)",
          "Type a number under **Seq**: 1 for the first day, 2 for the second.",
          "Type a title (3), choose the type, the date and the time. (4)",
          "Type the minutes and the place. Press **Add row**.",
        ],
        see: "The day in the table below. Participants see it under **My programmes**.",
        no: [["My words are gone", "Below **Add new** is a second row of boxes. They only search. Fill in the upper ones."], ["The day is cancelled", "Press **Edit**, choose **cancelled** and give the reason. Don't delete it."]],
        shots: ["g-a-day"],
      },
      {
        id: "attend", t: "Take attendance",
        when: "On the training day, or shortly after.",
        do: ["**All tables**, then **Training sessions**.", "Find the day by its title. Move the table to the right and press **Take attendance**.", "Choose for each person **Present**, **Late**, **Absent** or **Excused**. (1)", "Press **Save attendance**."],
        see: "A line that counts the marks. Each mark has your name and the time.",
        no: [["I don't know it for somebody", "Leave it open. It says **Not marked yet**. Then don't press **Mark all present**: it marks this person too."], ["What is the empty box? (2)", "It is only for corrections. See **Correct a wrong mark**."]],
        shots: ["g-a-sheet"],
      },
      {
        id: "correct", t: "Correct a wrong mark",
        when: "A mark is saved and wrong.",
        do: ["Open the same page again with **Take attendance**.", "Choose the right mark. (1)", "Write a reason under **Why is this mark being changed?** (2)", "Save."],
        see: "“Saved: 1 mark changed”. The old mark, the new mark and the reason are kept.",
        no: [["It is not saved", "The reason is missing."]],
        note: "No names and no illness in the reason.",
        shots: ["g-a-sheet"],
      },
    ]],
    ["Follow the work", [
      {
        id: "progress", t: "See how far a group is",
        when: "Every week.",
        do: ["Press **Workbook**, then **Progress**.", "Choose the cohort (1) and press **Show**.", "Look at **Outstanding**: these tasks are still open.", "**Download these numbers (CSV)** gives you a file for Excel. (2)"],
        see: "Numbers for the group, for each module and for each person. **Done here** and **Done on paper** are counted apart.",
        no: [["The table is wider than my screen", "Move it to the side. The names stay in view."]],
        shots: ["g-a-progress"],
      },
      {
        id: "paper", t: "Tick work that was done on paper",
        when: "Somebody shows you finished pages of the booklet.",
        do: ["**Workbook**, **Progress**, choose the cohort, press **Show**.", "Press **Paper work** beside the person.", "Tick the tasks that you have seen. (1)", "Tick **I have seen the finished work on paper**. (2)", "Press **Confirm**. (3)"],
        see: "**Done on paper**, with the date. The platform also keeps your name.",
        no: [["I ticked the wrong task", "Press **Take back** and write a reason."]],
        shots: ["g-a-paper"],
      },
      {
        id: "exempt", t: "Free somebody from a task",
        when: "GML has decided that a person doesn't have to do a task.",
        do: ["**Workbook**, **Progress**, choose the cohort and the module, press **Show**.", "Go down to the second table **Each person** and find the person and the task.", "Move the table to the right. Write a reason and press **Exempt**. (1)"],
        see: "**Exempt**. The task no longer counts as open for this person.",
        no: [["The person is not in the table", "It shows 200 lines. Choose one module at the top."], ["It was a mistake", "Press **Remove exemption**."], ["The person did it on paper", "Then don't use **Exempt**. Use **Paper work**."]],
        note: "The person can read your reason.",
        shots: ["g-a-exempt"],
      },
      {
        id: "mel", t: "See forms and questionnaires in numbers",
        when: "You want to know who is missing.",
        do: ["**Programmes**, then **ASCEND monitoring and learning**.", "Choose the cohort (1) and press **Show**.", "Look at **Where things stand**. (2)", "Go down for the list of people."],
        see: "How many consent forms, baselines and endlines are there.",
        no: [["There are no averages", "The platform shows them only when at least 5 people have answered. That protects people."]],
        shots: ["g-a-mel"],
      },
      {
        id: "export", t: "Download answers and progress",
        when: "You write a report.",
        do: ["**Programmes**, then **ASCEND monitoring and learning**.", "Choose the cohort and press **Show**.", "Go down to **Download**.", "Press **Submitted answers** (1) or **Participant progress**. (2)"],
        see: "A file that opens in Excel. It has names, but no phone numbers and no private notes.",
        no: [["Who may have the file?", "Only people who need it. Each download is written down with your name."]],
        shots: ["g-a-export"],
      },
      {
        id: "reports", t: "Compare groups and programmes",
        when: "Somebody asks for an overview.",
        do: ["**Programmes**, then **Programme reports**.", "Choose what you want to see and press **Show**. (1)", "**Download as CSV** gives you a file. (2)"],
        see: "One line for each phase of each group: people, training days (**Sessions held**), attendance.",
        no: [["**None set** under the tasks", "That is right. Workbook tasks don't count for the certificate. You find them under **Workbook**, **Progress**."]],
        shots: ["g-a-reports"],
      },
    ]],
    ["RTT, the teacher training", [
      {
        id: "lessons", t: "Change a lesson or a reading",
        when: "A subject of the teacher training needs new content.",
        do: ["Press **All tables**, then **Curriculum**.", "Press the name of the subject.", "Press **Add or edit lessons** or **Add or edit readings**.", "Choose the module and write a title. **Seq** is the number in the row. **Body md** is the text of the lesson. The other boxes may stay empty.", "Press **Add row**. To change something press **Edit**.", "Go back to the subject and press **Preview** beside the lesson. So a teacher sees it."],
        see: "The lesson in the list of the subject.",
        no: [["A reading is refused", "It needs a PDF file or a link."], ["**Delete** is refused", "A teacher has already done this lesson. Then it must stay."]],
        shots: ["g-r-curriculum"],
      },
      {
        id: "quiz", t: "Change a quiz",
        when: "A question has a mistake.",
        do: ["Press **All tables**, then **Quizzes** (not **Quizzes (settings)**).", "Press **Edit** beside the quiz. (2) **+ New quiz** starts a new one. (1)", "Change the question. Press **Save questions**.", "Press **Approve**. Read the page: it says what is new, and if somebody has the quiz open now.", "Press **Approve as version …**.", "A new quiz is still switched off. Go back to the quiz and press **Switch on**."],
        see: "“Approved as version …”. From now on teachers get the new text. Old results keep the old question.",
        no: [["I am not sure", "Press **Discard changes**."], ["Teachers still see the old text", "It is saved, but not approved. Press **Approve**."]],
        shots: ["p-quizzes"],
      },
      {
        id: "completion", t: "See how far teachers are",
        when: "For a report about RTT.",
        do: ["Press **All tables**, then **Module completion report**.", "Read the table.", "Press the download button for a file. (1)"],
        see: "How many teachers have begun and finished each module. No names.",
        no: [["I need the names", "Press **Teachers** in the menu, then the name of the teacher."]],
        shots: ["p-completion"],
      },
      {
        id: "approvals", t: "Say yes or no to a request",
        when: "**Approvals** in the menu has something new.",
        do: ["Press **Approvals**.", "Choose what kind of request you want to see. (1, 2)", "Open it and read it.", "Yes: press **Approve**.", "No: write why under **Comment**. Then press **Request changes** or **Reject**."],
        see: "The person who asked sees your decision and your comment.",
        no: [["It is empty", "Nothing is waiting."]],
        shots: ["p-approvals"],
      },
    ]],
    ["Help", [
      help("Ask your Super Admin."), language(),
    ]],
  ],
  check: [
    ["Before a training day", ["Everybody has a username and has signed in once.", "All consent forms are checked.", "The baseline is open.", "The module is open for the group.", "The training day is in the table.", "The trainer can sign in."]],
    ["On the training day", ["Attendance is taken.", "Nobody signs in for the first time in the hall. The network is slow there."]],
    ["After the training day", ["Work on paper is ticked.", "I have looked at **Outstanding**.", "At the end of the training: the endline is open."]],
  ],
  words: [
    ["Cohort", "A training group, for example Cycle 1, Leh."],
    ["Onboard", "Bring new people into the programme."],
    ["Verify", "Say: I have checked it and it is right."],
    ["Release", "Open a task for a group."],
    ["Outstanding", "Open tasks that are still missing."],
    ["Exempt", "A person doesn't have to do a task."],
    ["Baseline, endline", "The same 15 questions, at the beginning and at the end."],
    ["CSV", "A file that opens in Excel."],
    ["Seq", "The number in a row: 1, 2, 3."],
    ["Audit log", "The book in which the platform writes who did what."],
    ["RTT", "The refresher training for teachers."],
  ],
  qa: [
    ["Can I break something?", "Hardly. Before steps that you can't take back a box asks once more. Read the name in it. Press **Cancel** if you are not sure."],
    ["Can I delete a participant?", "No. A person who has a login stays. The Super Admin can switch the login off."],
    ["Somebody changed the phone number. What now?", "**All tables**, then the list of participants. Press **Edit**. Check first who is calling."],
    ["Somebody has no e-mail address.", "The person takes part on paper. You tick the work under **Paper work**."],
    ["May I read a private reflection?", "No, and it is not possible. Tell people so. It helps them to write openly."],
  ],
};

// ── Super Admin ──

const SUPER = {
  file: "GML_Guide_Super_Admin.pdf", title: "Guide for Super Admins",
  lead: "For the one or two people who decide who gets in",
  minute: {
    text: "You hold the keys. You decide who gets in and who stays out. Everything a Programme Admin can do, you can do too. You find that in the guide for Programme Admins. Here you find only what is extra.",
    can: ["Let people from a checked list in.", "Give a new code to somebody who has lost the password.", "Create logins, also for Programme Admins.", "Change a role or switch a login off.", "See who did what."],
    cannot: ["Read private notes. Nobody can.", "See a password of another person.", "Delete a participant who has a login."],
    help: "For a technical fault call the IT team. Say what you did, what you saw, and at what time.",
  },
  groups: [
    ["Getting in", [
      signInMail,
      {
        id: "around", t: "Find your way around",
        when: "You read the guide for Programme Admins, and a menu word is missing. Your menu is shorter.",
        do: ["**Programmes** has ASCEND. (1) At the top of that page you also find **Workbook**.", "**People & Accounts** has all logins. (2)", "**Management** is the same as **All tables**. (3)", "**More** has everything else, for example **Audit log** and **Settings**. (4)"],
        see: "Every page that a Programme Admin has, and some more.",
        no: [["I can't find a page", "Press **More**. You see the whole menu."]],
        shots: ["g-s-menu"],
      },
    ]],
    ["Let people in", [
      {
        id: "apply", t: "Let people from a list in",
        when: "A Programme Admin has checked a list and gives you the file and the check number.",
        do: [
          "**Programmes**, then **Onboard participants**. Choose the same cohort and the same file.",
          "Press **Check only**.",
          "Compare the **Check number**. (1) It must be the same as the one you were told.",
          "Press **Apply …** (2), then **Add people**.",
        ],
        see: "“Login created” beside each person who was **Ready**. The check number is a new one now. That is right.",
        no: [
          ["The numbers are different", "Stop. One of you has another file."],
          ["“The list has changed”", "Press **Check only** again. Nothing was saved."],
          ["“Not applied”", "These people were on hold. They are not in."],
        ],
        note: "People can't be deleted afterwards. Look at the names first.",
        shots: ["g-s-apply"],
      },
      {
        id: "hold", t: "Let somebody in who is on hold",
        when: "A row says **On hold**, for example because two people use one phone.",
        do: ["Find out who the person is. Look at a document, or call the number that was checked.", "Open **Release** with the name of the person.", "Choose how the identity was proved. (1)", "Tick **I have seen the proof for this person**. (2)", "Write a reason without names or numbers. Press **Release this row** (3), then **Add people**."],
        see: "Only this person gets in. The other row stays on hold.",
        no: [["**Refused** has no such button", "Correct the list first."]],
        shots: ["g-s-hold"],
      },
      {
        id: "member", t: "Put somebody into ASCEND, or take somebody out",
        when: "The person already has a login.",
        do: [
          "Press **People & Accounts** and find the person. On a computer press Ctrl and F and type the name.",
          "Go to **Programme membership**. Choose **Yes** or **No**. (1)",
          "**Yes**: choose the right cohort. **No**: write a reason and tick the box.",
          "Press **Save membership** (2). Read the question. It shows the name and the cohort.",
        ],
        see: "The new state. All work and all forms of the person are kept.",
        no: [["It already says **No**, and I did nothing", "The person was never in ASCEND. Leave it as it is."], ["I took out the wrong person", "Choose **Yes** and the same cohort. The place is open again, with all the work."]],
        shots: ["g-s-member"],
      },
      {
        id: "create", t: "Create a login for a colleague",
        when: "A new Programme Admin, trainer, teacher, mentor or observer. Not for ASCEND participants: they come in with a list.",
        do: [
          "Press **People & Accounts**.",
          "Type the e-mail address (1) and the full name.",
          "Choose the role. (2) For a trainer choose **Member**. Only you can make a Programme Admin.",
          "Press **Generate** for a password. (3) Write it down.",
          "Press **Create account**. (4) Give the password to the person yourself.",
        ],
        see: "The person in the list below. A trainer also needs a line under **Programme staff**. See the guide for Programme Admins.",
        no: [["The address exists already", "The person has a login. Look for it in the list."]],
        note: "Never send a password to a chat group.",
        shots: ["g-s-create"],
      },
    ]],
    ["Help people", [
      {
        id: "renew", t: "Help somebody who can't get in any more",
        when: "An ASCEND participant has lost the password, the username or the phone.",
        do: [
          "Make sure who is calling. Hang up and call back the number that was checked.",
          "**Programmes**, the group, the name of the person.",
          "Press **Renew this sign-in** (1) and confirm.",
          "Give username and new code to this person only.",
        ],
        see: "The new code, one time. The old password stops at once. The work of the person is safe.",
        no: [["“This login has another role too”", "The person is also a teacher or a mentor. Set a new password under **People & Accounts**."]],
        note: "Somebody could pretend to be another person. That is why you call back.",
        shots: ["g-s-renew"],
      },
      {
        id: "role", t: "Change a role, set a password, switch a login off",
        when: "Somebody has a new job, has left, or is no ASCEND participant and forgot the password.",
        do: [
          "Press **People & Accounts** and find the person. On a computer press Ctrl and F and type the name.",
          "New role: choose it, press **Set role** (1), then **Change role**.",
          "The person has left: press **Deactivate** (2), then **Deactivate** once more.",
          "New password: press **Set password** (3), type it, press **Save password**. Give it to the person yourself.",
        ],
        see: "The new role, or **deactivated**. Nothing of the person's work is deleted.",
        no: [["I switched off the wrong login", "Press **Reactivate**."], ["I can't change my own role", "That is right. Another Super Admin must do it."]],
        shots: ["g-s-role"],
      },
      {
        id: "audit", t: "See who did what",
        when: "You wonder who changed something.",
        do: ["Press **More**, then **Audit log**. If a page asks for the section password, type it.", "Choose an action, a person or a day, and press **Filter**. (1)", "**Export CSV** gives you a file. (2)"],
        see: "Who did it, what, and when. Never a password, a code or an answer.",
        no: [["I see a long number, not a name", "That is the login that was changed. Send the time of the line to the IT team. They can tell you the name."]],
        shots: ["g-s-audit"],
      },
      {
        id: "never", t: "Know what you should never do",
        when: "Read this page once a month.",
        do: [
          "Never let somebody in without a check of the identity.",
          "Never give your own password to anybody. Every person has a login.",
          "Never give a code by e-mail, in a group, or to a friend of the person.",
          "Never erase a consent form without a written decision of GML.",
          "Never be the only Super Admin. There should be two.",
          "Never make somebody a Super Admin just to be faster.",
        ],
        see: "Clear records, and people who can trust the platform.",
        no: [["Something went wrong with personal data", "Call the person at GML who is responsible for data protection on the same day. Write down what happened and when."]],
        shots: [],
      },
    ]],
    ["Help", [
      help("Call the IT team."), language(),
    ]],
  ],
  check: [
    ["Before the first training day", ["There are two Super Admins.", "Both lists are in, and the check numbers were the same.", "Every trainer has a login.", "The help number is known to everybody."]],
    ["Every week", ["I ask the Programme Admins if somebody can't sign in.", "I look at the audit log for ten minutes."]],
    ["When somebody leaves", ["The login is switched off on the same day.", "Trainer: a Programme Admin ends the role too."]],
  ],
  words: [
    ["Role", "What a login may do."],
    ["Membership", "Is this person in ASCEND? Yes or no."],
    ["Check number", "Shows that two people look at the same list."],
    ["Apply", "Really let people in."],
    ["On hold", "Somebody must look at this person first."],
    ["Renew a sign-in", "A new code for somebody who is locked out."],
    ["Deactivate", "Switch a login off. Nothing is deleted."],
    ["Section password", "An extra password for Mentorship, Observation and the audit log."],
    ["Audit log", "The book in which the platform writes who did what."],
    ["Cohort", "A training group."],
    ["CSV", "A list that Excel can open."],
    ["Programme staff", "The page that says who is trainer of which group."],
  ],
  qa: [
    ["Why can't a Programme Admin renew a sign-in?", "Whoever renews it could read private notes. So only one or two people may do it."],
    ["Can I delete a test person?", "No. Practise on the practice site, never here."],
    ["A person is a teacher and in ASCEND.", "That is fine. It is one login. The person sees both."],
    ["What happens if I am ill?", "The second Super Admin does your work. That is why you need two."],
    ["Who makes new versions of the platform?", "The IT team. You get a message before."],
  ],
};

// ── RTT teacher, mentor, observer ──

const TEACHER = {
  file: "GML_Guide_Teacher.pdf", title: "Guide for teachers",
  lead: "For teachers in the refresher teacher training (RTT)",
  minute: {
    text: "You learn with RTT: lessons, readings and quizzes. You can also keep your class records here.",
    can: ["Do lessons and quizzes in your own time.", "Upload a video of your teaching.", "Keep records of your classes.", "See what your mentor and your observer write."],
    cannot: ["See the records of other teachers.", "See ASCEND, the training for school leaders, unless you take part in it."],
    help: "Ask your programme admin. That is the person at GML who looks after your training.",
  },
  groups: [
    ["Getting in", [signInMail]],
    ["Learn", [
      { id: "continue", t: "Go on where you stopped", when: "Every time you want to learn.", do: ["Sign in. You see your start page.", "Press **Continue** under **Continue learning**. (1)", "**What's next** shows other things for you. (2)"], see: "Your next lesson opens.", no: [["“All available activities are done”", "Good. You have finished everything that is open."]], shots: ["g-r-home"] },
      { id: "subject", t: "Find a subject", when: "You want to choose a lesson yourself.", do: ["Press **RTT Training** in the menu.", "Press the card of a subject. (1)", "Press a module to open its lessons."], see: "The lessons of the subject. The card says how many of them you have marked as done.", no: [["A subject is missing", "The subjects depend on the zone of your school. Ask your programme admin."]], shots: ["g-r-cards"] },
      { id: "lesson", t: "Do a lesson", when: "A lesson is open.", do: ["Read the text and watch the film, if there is one.", "Press **Mark done**. The button changes to **Undo**. (1)", "**Course outline** shows all lessons. (2)", "**Next** brings you to the next lesson. (3) The last lesson has no **Next**. Press **Back to subject** at the top."], see: "The number of your lessons goes up by one.", no: [["I pressed it by mistake", "Press **Undo**."]], shots: ["g-r-lesson"] },
      { id: "reading", t: "Read a document", when: "A subject has **Required readings**.", do: ["Open the subject.", "Look at the right side, or further down on a phone: **Required readings**. (1)", "Press **Open** beside the document. A web page opens in a new tab: close the tab to come back.", "Press **Mark read** when you have finished."], see: "The document. On documents of GML you see your e-mail address faintly across the page. That is normal.", no: [["It opens slowly", "Wait. A long document needs a good connection."]], shots: ["g-r-side"] },
      { id: "quiz", t: "Do a quiz", when: "Your start page says **open quiz**.", do: ["Press the line with **open quiz** on your start page.", "Choose an answer. (1)", "Press **Next**. (2)", "On the last question press **Submit answers**, then **Send answers**."], see: "Your result.", no: [["There is no such line", "Open the subject. Look for the quiz under **Assessment**."], ["I want to try again", "The page says how often you may try."]], shots: ["g-r-quiz"] },
      { id: "task", t: "Send an assignment", when: "Your start page says **Start your task**.", do: ["Press the line on your start page.", "Find the name of your task and press **Start** below it. (1)", "Write your answer. **Save draft** keeps it for later.", "Is it ready? Press **Send**, and **Send** again in the small box."], see: "The new state of the task. Somebody at GML reads it.", no: [["I want to change it", "Not after **Send**. If changes are needed, you get it back."]], shots: ["g-r-assign"] },
      { id: "teachback", t: "Send a video of your teaching", when: "A subject asks for a teach-back video.", do: ["Open the subject and press **Upload a teach-back video**.", "Look at the name of the subject at the top. (1)", "Press **Upload video** (2) and choose the film on your phone or computer."], see: "Your video under **My recent uploads**.", no: [["I pressed **Start** and nothing happened", "Press **Upload video** below it."], ["It takes long", "Use a short video and a good connection."]], note: "Ask before you film. Children may be in a video only if GML's rules allow it.", shots: ["g-r-teachback"] },
      { id: "sessions", t: "See your training days", when: "You want to know if you were marked as present.", do: ["Open the subject.", "Go down to **Cohort sessions**. (1)", "Look at the column **You**."], see: "**Present** or **Absent**. A dash means: not taken yet.", no: [["The mark is wrong", "Tell your programme admin."]], shots: ["g-r-sessions"] },
    ]],
    ["Your own records", [
      { id: "record", t: "See everything about you", when: "You want an overview.", do: ["Press **My record** on your start page.", "Read the page. Only you see it. (1)"], see: "Your lessons, quizzes, programmes, mentoring and observations on one page.", no: [["A card is locked", "It needs the section password. Ask your programme admin."]], shots: ["g-r-record"] },
      { id: "teaching", t: "Keep records of your classes", when: "You want to keep class lists, lesson plans or marks here.", do: ["Press **My teaching** in the menu.", "Choose **Classes**, **Students**, **Lesson plans**, **Classroom sessions** or **Marks**.", "Press the button to add something, and save."], see: "Your own lists. An administrator can send something back to you.", no: [["My class is not there", "Open **Classes** and add it."]], note: "What you delete here can't be brought back.", shots: ["g-r-teaching"] },
      { id: "observe", t: "Get ready for a classroom observation", when: "Somebody will visit your lesson.", do: ["Press **My observations** in the menu. If a page asks for the section password, type it. Your programme admin has it.", "Open your observation.", "Before the lesson (1) fill in the form and press **Submit pre-form**.", "After the visit a second form appears. Fill it in and press **Submit post-form**."], see: "Your forms, and later the words of your observer.", no: [["There is nothing", "No observation is planned for you."], ["The second form is not there", "It comes when your observer has written about the lesson."]], shots: ["g-r-observation"] },
    ]],
    ["If you are in ASCEND too", [
      { id: "both", t: "Work in RTT and in ASCEND", when: "You are a teacher and you also take part in ASCEND.", do: ["Sign in as always. You need only one login.", "Your start page shows both.", "**My learning** (1) and **My programmes** (2) belong to ASCEND.", "Read the guide for ASCEND participants too. Press the question mark, then **Download my user guide**."], see: "Two programmes, counted apart.", no: [["I forgot my password", "Ask your programme admin. You get a new password, not a code."]], shots: ["g-r-both"] },
    ]],
    ["Help", [
      help("Ask your programme admin."), language(),
    ]],
  ],
  check: [
    ["Every week", ["I press **Continue** and do one or two lessons.", "I look at **What's next**."]],
    ["Before a training day", ["The readings are done.", "I know when and where it is."]],
    ["After a training day", ["The quiz is done.", "I have looked at my attendance."]],
  ],
  words: [["Dashboard", "Your start page."], ["Phase", "One part of the RTT year. There are three."], ["Module", "Some lessons that belong together."], ["Mark done", "Say that you have finished a lesson."], ["Teach-back", "A short video of your own teaching."], ["Assignment", "A task that you send."], ["Observation", "Somebody visits your lesson and helps you."], ["Mentor", "A person who supports you."], ["Section password", "An extra password for Mentorship and Observation. Your programme admin has it."], ["Draft", "Saved, but not sent."]],
  qa: [["Does **Mark done** give a certificate?", "No. It only helps you to see where you are."], ["Who sees my quiz results?", "You and the programme team."], ["Can I use my phone?", "Yes, for everything."], ["Why do I see my name on top of the films?", "The films are only for this programme."]],
};

const MENTOR = {
  file: "GML_Guide_Mentor.pdf", title: "Guide for mentors",
  lead: "For mentors who support teachers in RTT",
  minute: {
    text: "You support some teachers. Here you write down your meetings, and you see how your teachers are doing.",
    can: ["See your own teachers, and who needs help.", "Write down meetings and agreements.", "Fill in the progress form.", "Look at teaching videos.", "Finish an observation of your teacher."],
    cannot: ["See teachers of other mentors.", "See ASCEND answers.", "See private notes."],
    help: "Ask your programme admin. That is the person at GML who looks after RTT.",
  },
  groups: [
    ["Getting in", [signInMail, gate("My mentees")]],
    ["Support your teachers", [
      { id: "list", t: "See your teachers", when: "Once a week.", do: ["Press **My mentees** in the menu.", "**Mentees needing attention** shows who needs a word from you. (1)", "Press the card of a teacher."], see: "Only your own teachers, with the quarter and the number of meetings. Lessons and the last day of learning stand under **Mentees needing attention**.", no: [["A teacher is missing", "Ask your programme admin to link you."]], shots: ["g-r-mentees"] },
      { id: "meeting", t: "Write down a meeting", when: "You plan a meeting, or you have met or called a teacher.", do: ["Press **My mentees**, then the card of the teacher.", "Press **+ Log meeting**. (1)", "Fill in day and time, how you met, and what you talked about.", "Press **Save meeting**."], see: "The meeting under **Meetings & touchpoints**. The teacher sees it too.", no: [["The date was wrong", "Press **Remove** (or **Cancel meeting**, if it is still to come) and write it down again."]], shots: ["g-r-meeting"] },
      { id: "form", t: "Fill in the progress form", when: "Four times a year, at the end of each quarter.", do: ["Press **My mentees**, then the card of the teacher.", "Press **Fill progress form**. (1)", "Answer the questions. A red star means: needed. Your words are saved by themselves.", "Press **Submit** when you are ready."], see: "The quarter says **Closed**.", no: [["The form looks empty", "Your words are not lost. Go back to the teacher and press **Fill progress form** again."], ["I sent it too early", "Tell your programme admin."]], shots: ["g-r-form"] },
      { id: "agree", t: "Write down what you have agreed", when: "You and the teacher decide on a next step.", do: ["Press **My mentees**, then the card of the teacher.", "Go down to **Commitments register**. (1)", "Choose who will do it: **mentee** or **mentor**.", "Write one sentence and press **Add**. The box with the week may stay empty."], see: "The sentence in the list. Tick it when it is done.", no: [["Too many sentences", "One or two at a time are enough."]], shots: ["g-r-agree"] },
      { id: "signoff", t: "Finish an observation", when: "Somebody has visited a lesson of your teacher, and all forms are there.", do: ["Press **Observation cycles**. If a page asks for the section password, type it.", "Press **Post-form in** at the top, then the observation.", "Read the forms and the points. Do you see “No forms submitted yet”? Then don't go on.", "Everything is fine? Press **Sign off cycle** (1), then **Sign off** in the small box.", "Something is missing? Write what the teacher has to change. Press **Send back**. (2)"], see: "The observation is closed. Nobody can change it any more.", no: [["The button is not there", "The teacher has not sent the second form yet, or you are not the mentor of this teacher."]], note: "**Sign off cycle** can't be taken back.", shots: ["g-r-signoff"] },
      { id: "video", t: "Look at a teaching video", when: "**Pending review** in the menu has something new.", do: ["Press **Pending review**.", "The page is called **Teach-back submissions**. Open a video and watch it.", "Write kind and clear words.", "Press **Approve**, or ask for changes."], see: "The teacher reads your words.", no: [["Nothing is there", "No video is waiting."]], shots: ["g-r-videos"] },
    ]],
    ["Help", [
      help("Ask your programme admin."), language(),
    ]],
  ],
  check: [["Every week", ["I look at **Mentees needing attention**.", "I call one teacher.", "I look if an observation waits for me."]], ["After a meeting", ["The meeting is written down.", "We have agreed on one next step."]], ["Every three months", ["The progress form is sent for every teacher."]]],
  words: [["Mentee", "A teacher whom you support."], ["Pairing", "You and one teacher."], ["Touchpoint", "A meeting, a call or a message."], ["Commitment", "Something you have agreed on."], ["Progress form", "Your short report, four times a year."], ["Teach-back", "A short video of a teacher's own teaching."], ["Section password", "An extra password that opens **My mentees**."], ["Dashboard", "Your start page."], ["Draft", "Saved, but not sent."]],
  qa: [["Does the teacher see what I write?", "Yes, your meetings, agreements and comments. So write kindly."], ["Do I give marks?", "No."], ["Am I also a trainer in ASCEND?", "Only if GML has made you one. Then you have **Review** in the menu and a guide of its own."]],
};

const OBSERVER = {
  file: "GML_Guide_Observer.pdf", title: "Guide for observers",
  lead: "For people who visit lessons in RTT",
  minute: {
    text: "You visit a lesson and write down what you see, so that the teacher can grow.",
    can: ["See the observations that you do.", "Fill in the observer form.", "Give points for each part of the lesson."],
    cannot: ["See observations of other observers.", "Finish an observation. The mentor or a Programme Admin does that.", "See ASCEND answers."],
    help: "Ask your programme admin. That is the person at GML who looks after RTT.",
  },
  groups: [
    ["Getting in", [signInMail, gate("Observation cycles")]],
    ["Observe a lesson", [
      { id: "list", t: "Find your observations", when: "Before a visit.", do: ["Press **Observation cycles** in the menu.", "Choose at the top what you want to see. (1)", "Press an observation. (2)"], see: "A list called **Lifecycle** with six steps. Each step says **Done**, **Next** or **Waiting**.", no: [["The list is empty", "No observation is planned for you."]], shots: ["g-r-cycles"] },
      { id: "prepare", t: "Get ready for the visit", when: "Some days before.", do: ["Open the observation. Look at the steps. (1)", "Press **Expand all**. (2)", "Go down to **Pre & post-observation** and read the form that the teacher has filled in."], see: "What the teacher plans, and what the teacher wants help with.", no: [["The form is empty", "The teacher has not filled it in yet. Ask for it kindly."]], shots: ["g-r-cycle"] },
      { id: "form", t: "Write what you saw and give points", when: "On the same day. The teacher has already sent the first form.", do: ["Open the observation and go down to **Observer rubric notes**.", "Write what you saw and heard. (1) Don't write what you think of the person.", "Choose 0 to 4 points for each part of the lesson. (2)", "You can add a note to each part.", "Read everything once more. Press **Submit observer-form**, then **Send**."], see: "The step **Observation and rubric** says **Done**. You can still change the points.", no: [["The form is not there", "The teacher has not sent the first form yet."], ["A new form “What worked” appears", "Leave it empty. It is for the teacher."]], shots: ["g-r-observer-form"] },
      { id: "score", t: "Change your points", when: "You have talked with the teacher and see something in another way.", do: ["Open the observation.", "Go down to **Rubric scores** and open **Revise the scores**. (1)", "Choose other points.", "Press **Save scores**."], see: "The new points, with your name and the date.", no: [["I can't change them any more", "The observation is finished. Then it stays as it is."]], shots: ["g-r-rubric"] },
      { id: "end", t: "Know what happens after your form", when: "You have sent the observer form.", do: ["Talk with the teacher about the lesson.", "The teacher fills in the second form.", "The mentor of the teacher, or a Programme Admin, reads everything and closes the observation.", "You have nothing more to do."], see: "At the end the last step, **Sign-off**, says **Done**. (1)", no: [["It takes long", "Remind the teacher kindly. Nobody can finish it before the second form is there."]], shots: ["g-r-end"] },
    ]],
    ["Help", [
      help("Ask your programme admin."), language(),
    ]],
  ],
  check: [["Before the visit", ["The date is agreed with the teacher.", "I have read the teacher's form."]], ["On the day", ["I write down what I see.", "The observer form is sent on the same day."]], ["After the visit", ["I have talked with the teacher.", "The points are right.", "The teacher knows about the second form."]]],
  words: [["Observation cycle", "One visit, from planning to the end."], ["Pre-form", "The teacher's form before the lesson."], ["Post-form", "The teacher's form after the lesson."], ["Observer form", "Your notes from the lesson."], ["Rubric", "A table that explains the points."], ["Sign-off", "The mentor or a Programme Admin closes an observation."], ["Section password", "An extra password that opens Observation."], ["Dashboard", "Your start page."]],
  qa: [["Does the teacher see my points?", "Yes. So talk about them first."], ["Can I observe with a video?", "Yes, if the teacher has sent one."], ["Can I do two visits on one day?", "Yes. Each visit is an observation of its own."]],
};

// ── Who does what: two pages for everybody ──

export const WHO = {
  file: "GML_Who_Does_What.pdf", title: "Who does what",
  roles: [
    ["Participant", "ASCEND", "Does the tasks of the workbook. Fills in the consent form and two questionnaires.", "Own work only"],
    ["Trainer", "ASCEND", "Leads the training days of one group. Reads the answers and writes a comment.", "One group. Private notes: only “done”"],
    ["Programme Admin", "ASCEND and RTT", "Checks lists and forms. Gives the first code. Opens tasks. Takes attendance. Makes reports.", "All groups. No private notes"],
    ["Super Admin", "ASCEND and RTT", "Lets people in. Helps participants who are locked out. Makes Programme Admins. Two people only.", "Everything. No private notes"],
    ["Teacher", "RTT", "Does lessons and quizzes. Keeps class records.", "Own work only. Nothing of ASCEND"],
    ["Mentor", "RTT", "Supports some teachers. Writes down meetings. Closes observations.", "Own teachers. Nothing of ASCEND"],
    ["Observer", "RTT", "Visits lessons and writes down what was seen.", "Own observations. Nothing of ASCEND"],
  ],
  cycle: [
    ["Check the people", "Programme Admin", "Checks who each person is, and checks the list on the platform."],
    ["Let them in", "Super Admin", "Checks the same list and presses **Apply**."],
    ["Give the codes", "Programme Admin", "Gives each person the username and the one-time code, personally."],
    ["Sign in at home", "Participant", "Signs in, sends the consent form, answers the first questionnaire."],
    ["Check the forms", "Programme Admin", "Checks each consent form. Opens the module for the group."],
    ["Do the first tasks", "Participant", "Does the tasks **before the session**."],
    ["Read the answers", "Trainer", "Looks who is ready, and reads the answers."],
    ["Training day", "Everybody", "Trainer teaches. Programme Admin takes attendance."],
    ["Do the last tasks", "Participant", "Does the tasks **after the session**."],
    ["Finish", "Programme Admin", "Ticks work on paper. Opens the last questionnaire. Makes the report."],
  ],
  ask: [
    ["I can't sign in.", "Participant: programme team. Everybody else: Programme Admin or Super Admin."],
    ["I don't understand a page.", "Press the question mark. Then ask the programme team."],
    ["A date, a mark or a name is wrong.", "Programme Admin."],
    ["Somebody joins or leaves.", "Super Admin."],
    ["The platform doesn't open at all.", "Super Admin, who calls the IT team."],
  ],
};

export const ROLE_GUIDES = [PARTICIPANT, TRAINER, ADMIN, SUPER, TEACHER, MENTOR, OBSERVER];
