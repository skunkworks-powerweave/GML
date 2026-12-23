import type { RoleName } from "@gml/shared/auth/roles";
import type { TourDef, TourStep, Words } from "../types";

// Page tours for the screens learners use. Hindi and Bhoti are drafts for native review.
// Button names are the ones each screen shows in that language; the ASCEND consent
// section and questionnaire stay in English on screen, so their names do here too.

const LEGACY: readonly RoleName[] = ["teacher", "observer", "mentor", "programme_admin", "super_admin"];
const STAFF: readonly RoleName[] = ["observer", "mentor", "programme_admin", "super_admin"];
const ADMINS: readonly RoleName[] = ["programme_admin", "super_admin"];
const TEACHER: readonly RoleName[] = ["teacher"];
const LEARNERS: readonly RoleName[] = ["teacher", "member"];

const step = (target: string, en: Words, hi: Words, bo: Words, roles?: readonly RoleName[]): TourStep => ({
  target,
  ...(roles ? { roles } : {}),
  en,
  hi,
  bo,
});

/** The page heading: always there, so a tour of an empty page still has one step to show. */
const title = (en: Words, hi: Words, bo: Words, roles?: readonly RoleName[]) => step("h1", en, hi, bo, roles);

export const LEARNER_TOURS: readonly TourDef[] = [
  {
    id: "dashboard",
    route: "/dashboard",
    steps: [
      step(
        "[data-tour='home-tasks']",
        ["What's next", "This list shows your training and observation preparation that is waiting. Choose an item to open it."],
        ["आगे क्या", "यहाँ आपका बाकी प्रशिक्षण और अवलोकन की तैयारी दिखती है। खोलने के लिए कोई काम चुनें।"],
        ["རྗེས་མ་ག་རེ།", "ཁྱེད་ཀྱི་སྦྱོང་བརྡར་དང་བལྟ་ཞིབ་ཀྱི་གྲ་སྒྲིག་ལྷག་པ་འདིར་མངོན། ཁ་ཕྱེ་བར་ལས་དོན་ཞིག་འདེམས།"],
        TEACHER,
      ),
      step(
        "[data-tour='home-tasks']",
        ["Today", "Things waiting for you are listed here. Choose an item to open it."],
        ["आज", "आपका बाकी काम यहाँ दिखता है। खोलने के लिए कोई काम चुनें।"],
        ["དེ་རིང༌།", "ཁྱེད་ལ་སྒུག་པའི་ལས་དོན་འདིར་མངོན། ཁ་ཕྱེ་བར་གཅིག་འདེམས།"],
        ["member", ...STAFF],
      ),
      step(
        "[data-tour='home-continue']",
        ["Continue learning", "This takes you to your next lesson, reading, quiz or interactive activity. Press Continue to open it."],
        ["सीखना जारी रखें", "यह आपको अगले पाठ, पठन, क्विज़ या इंटरैक्टिव गतिविधि पर ले जाता है। खोलने के लिए आगे बढ़ें दबाएँ।"],
        ["སློབ་སྦྱོང་མུ་མཐུད།", "འདིས་སློབ་ཚན་རྗེས་མ། ཀློག་རྒྱུ། ཚོད་ལྟ་བཅས་ལ་ཁྲིད། ཁ་ཕྱེ་བར་མུ་མཐུད་མནན།"],
        TEACHER,
      ),
      step(
        "[data-tour='home-counts']",
        ["Your counts", "Quick numbers about your work. A dash means that part is locked until you enter its section password."],
        ["आपकी गिनती", "आपके काम के संक्षिप्त आँकड़े। डैश का मतलब है कि वह हिस्सा अनुभाग-पासवर्ड डालने तक बंद है।"],
        ["ཁྱེད་ཀྱི་གྲངས་ཀ", "ཁྱེད་ཀྱི་ལས་ཀའི་གྲངས་ཀ ཐིག་ཡིན་ན་ཆ་ཤས་དེའི་གསང་ཨང་མ་བཅུག་བར་སྒོ་བརྒྱབ་ཡོད།"],
        STAFF,
      ),
      step(
        "[data-tour='home-quick']",
        ["Quick actions", "Shortcuts to the jobs you do often, such as approvals, people and attendance."],
        ["त्वरित कार्य", "बार-बार होने वाले कामों के शॉर्टकट, जैसे स्वीकृतियाँ, लोग और उपस्थिति।"],
        ["མྱུར་བྱ།", "ཡང་ཡང་བྱེད་དགོས་པའི་ལས་ཀར་ཐད་ཀར་འགྲོ་སའི་མཐེབ།"],
        ADMINS,
      ),
      step(
        "[data-testid='programmes-panel']",
        ["Programmes", "Figures for your programmes. Pick a programme and press Show, then choose a number to open the matching page."],
        ["कार्यक्रम", "आपके कार्यक्रमों के आँकड़े। कार्यक्रम चुनकर दिखाएँ दबाएँ, फिर किसी आँकड़े को चुनकर उससे जुड़ा पेज खोलें।"],
        ["ལས་གཞི།", "ལས་གཞིའི་གྲངས་ཀ ལས་གཞི་འདེམས་ནས་སྟོན་མནན། དེ་ནས་གྲངས་ཀ་ཞིག་མནན་ནས་འབྲེལ་བའི་ཤོག་ངོས་ཁ་ཕྱེ།"],
        ADMINS,
      ),
      step(
        "[data-tour='home-map']",
        ["Field operations", "A map of schools. Click a marker to open that school's page."],
        ["क्षेत्रीय कार्य", "विद्यालयों का नक्शा। किसी निशान पर क्लिक करके उस विद्यालय का पेज खोलें।"],
        ["ས་གནས་ཀྱི་ལས་ཀ", "སློབ་གྲྭའི་ས་ཁྲ། རྟགས་ཤིག་མནན་ནས་སློབ་གྲྭ་དེའི་ཤོག་ངོས་ཁ་ཕྱེ།"],
        ADMINS,
      ),
      step(
        "[data-tour='home-sessions']",
        ["Coming up", "Your sessions in the next 14 days are listed here, with their date and time."],
        ["अगले 14 दिनों में", "अगले 14 दिनों के आपके सत्र, तारीख़ और समय के साथ, यहाँ दिखते हैं।"],
        ["ཉིན་གྲངས་ ༡༤ ནང་།", "ཉིན་ ༡༤ ནང་གི་ཁྱེད་ཀྱི་འདུ་ཚོགས་ཚེས་གྲངས་དང་དུས་ཚོད་བཅས་འདིར་མངོན།"],
        LEARNERS,
      ),
      step(
        "[data-tour='home-feedback']",
        ["Recent feedback", "When your work is reviewed, the result and comments appear here."],
        ["हाल की प्रतिक्रिया", "आपके काम की समीक्षा होने पर नतीजा और टिप्पणी यहाँ दिखती है।"],
        ["ཉེ་ཆར་གྱི་བསམ་འཆར།", "ཁྱེད་ཀྱི་ལས་ཀ་བརྟག་ཞིབ་བྱས་རྗེས་གྲུབ་འབྲས་དང་བསམ་འཆར་འདིར་མངོན།"],
        LEARNERS,
      ),
      step(
        "[data-tour='home-record']",
        ["My record", "Open this to see your learning, training and other records together in one place."],
        ["मेरा रिकॉर्ड", "अपनी पढ़ाई, प्रशिक्षण और बाकी रिकॉर्ड एक जगह देखने के लिए इसे खोलें।"],
        ["ངའི་ཟིན་ཐོ", "ཁྱེད་ཀྱི་སློབ་གཉེར་དང་སྦྱོང་བརྡར་ཟིན་ཐོ་གཅིག་ཏུ་ལྟ་བར་འདི་ཁ་ཕྱེ།"],
        LEARNERS,
      ),
      step(
        "[data-testid='topbar-language-picker']",
        ["Choose your language", "Use this to read the screens in English, Hindi or Bhoti. You can also change it in Settings."],
        ["अपनी भाषा चुनें", "यहाँ से स्क्रीन English, हिन्दी या བོད་ཡིག में पढ़ें। इसे सेटिंग्स में भी बदल सकते हैं।"],
        ["སྐད་ཡིག་འདེམས།", "འདི་ནས་ English། हिन्दी། བོད་ཡིག་འདེམས་ཆོག སྒྲིག་འགོད་ནང་ཡང་བསྒྱུར་ཆོག"],
      ),
      step(
        "[data-help-anchor='topbar-help']",
        ["Help", "Press this on any page to get help for that page, including this walkthrough."],
        ["सहायता", "किसी भी पेज की मदद और यह परिचय दोबारा देखने के लिए इसे दबाएँ।"],
        ["རོགས་རམ།", "ཤོག་ངོས་གང་རུང་གི་རོགས་རམ་དང་ངོ་སྤྲོད་འདི་ཡང་བསྐྱར་ལྟ་བར་འདི་མནན།"],
      ),
    ],
  },
  {
    id: "rtt",
    route: "/rtt",
    roles: LEGACY,
    steps: [
      title(
        ["RTT phases and subjects", "This is where your refresher training is organised, by phase and subject."],
        ["RTT चरण और विषय", "आपका रिफ्रेशर प्रशिक्षण यहाँ चरण और विषय के अनुसार रखा है।"],
        ["RTT དུས་རིམ་དང་སློབ་ཚན།", "ཁྱེད་ཀྱི་སྦྱོང་བརྡར་འདིར་དུས་རིམ་དང་སློབ་ཚན་ལྟར་བཀོད་ཡོད།"],
      ),
      step(
        "[data-tour='rtt-links']",
        ["More pages", "These buttons open the webinar calendar, self-paced units, progress and any other page that applies to you."],
        ["और पेज", "इन बटनों से वेबिनार कैलेंडर, स्व-गति इकाइयाँ, प्रगति और आपसे जुड़े दूसरे पेज खुलते हैं।"],
        ["ཤོག་ངོས་གཞན།", "མཐེབ་འདི་དག་གིས་དྲ་ཐོག་སློབ་ཚོགས། རང་སྟེང་སློབ་སྦྱོང་། ཡར་རྒྱས་བཅས་ཁ་ཕྱེ།"],
      ),
      step(
        "[data-tour='rtt-place']",
        ["District and zone", "Choose a district and zone to narrow what you see."],
        ["ज़िला और ज़ोन", "जो दिखता है उसे सीमित करने के लिए ज़िला और ज़ोन चुनें।"],
        ["རྫོང་ཁག་དང་ས་ཁུལ།", "མཐོང་བ་དེ་ཉུང་དུ་གཏོང་བར་རྫོང་ཁག་དང་ས་ཁུལ་འདེམས།"],
        STAFF,
      ),
      step(
        "#open-assessments",
        ["Open assessments", "These are quizzes you have not taken yet. Press Start when you are ready."],
        ["खुले मूल्यांकन", "ये वे क्विज़ हैं जो आपने अभी नहीं दीं। तैयार होने पर शुरू करें दबाएँ।"],
        ["ཁ་ཕྱེ་བའི་ཚོད་དཔག", "འདི་དག་ཁྱེད་ཀྱིས་ད་དུང་མ་བྱས་པའི་ཚོད་ལྟ་ཡིན། གྲ་སྒྲིག་ཚར་ན་འགོ་འཛུགས་མནན།"],
        TEACHER,
      ),
      step(
        "[data-tour='rtt-phases']",
        ["Training phases", "Each card is one phase, with its dates and number of subjects. Your current phase is marked."],
        ["प्रशिक्षण के चरण", "हर कार्ड एक चरण है, उसकी तारीख़ों और विषयों की संख्या के साथ। आपका चरण चिह्नित होता है।"],
        ["སྦྱོང་བརྡར་དུས་རིམ།", "ཤོག་བྱང་རེ་རེ་དུས་རིམ་གཅིག་ཡིན། ཚེས་གྲངས་དང་སློབ་ཚན་གྲངས་མངོན། ཁྱེད་ཀྱི་དུས་རིམ་ལ་རྟགས་ཡོད།"],
      ),
      step(
        "[data-tour='rtt-subjects']",
        ["Open a subject", "Choose a subject to see its lessons. The bar shows how many lessons you have marked done."],
        ["विषय खोलें", "पाठ देखने के लिए कोई विषय चुनें। पट्टी बताती है कि आपने कितने पाठ पूरे चिह्नित किए।"],
        ["སློབ་ཚན་ཁ་ཕྱེ།", "སློབ་ཁྲིད་ལྟ་བར་སློབ་ཚན་ཞིག་འདེམས། ཐིག་གིས་ཁྱེད་ཀྱིས་ཚར་བར་རྟགས་བཀོད་པའི་གྲངས་སྟོན།"],
        TEACHER,
      ),
      step(
        "[data-tour='rtt-subjects']",
        ["Open a subject", "Choose a subject to see its modules, readings, quiz and sessions."],
        ["विषय खोलें", "मॉड्यूल, पठन सामग्री, क्विज़ और सत्र देखने के लिए कोई विषय चुनें।"],
        ["སློབ་ཚན་ཁ་ཕྱེ།", "ལེ་ཚན། ཀློག་རྒྱུ། ཚོད་ལྟ། དུས་ཚོད་བཅས་ལྟ་བར་སློབ་ཚན་ཞིག་འདེམས།"],
        STAFF,
      ),
    ],
  },
  {
    id: "rtt-webinars",
    route: "/rtt/online/synchronous",
    roles: LEGACY,
    steps: [
      title(
        ["Live online sessions", "Webinars and live quizzes are listed on this page."],
        ["लाइव ऑनलाइन सत्र", "वेबिनार और लाइव क्विज़ इस पेज पर दिखते हैं।"],
        ["དྲ་ཐོག་ཐད་གཏོང་དུས་ཚོད།", "དྲ་ཐོག་སློབ་ཚོགས་དང་ཐད་གཏོང་ཚོད་ལྟ་ཤོག་ངོས་འདིར་མངོན།"],
      ),
      step(
        "[data-tour='sync-calendar']",
        ["3-week calendar", "Find the day of a session here."],
        ["3-सप्ताह कैलेंडर", "यहाँ देखें कि कौन-सा सत्र किस दिन है।"],
        ["གཟའ་འཁོར་ ༣ གི་ལོ་ཐོ།", "དུས་ཚོད་ཉིན་གང་ཡིན་པ་འདིར་བལྟས།"],
      ),
      step(
        "[data-tour='sync-upcoming']",
        ["Upcoming webinars", "Your next sessions are here. Press Join link when it is time."],
        ["आगामी वेबिनार", "आपके अगले सत्र यहाँ हैं। समय होने पर जुड़ने का लिंक दबाएँ।"],
        ["ཡོང་བཞིན་པའི་དྲ་ཐོག་སློབ་ཚོགས།", "དུས་ཚོད་རྗེས་མ་འདིར་ཡོད། དུས་ལ་བབ་ན་མཉམ་ཞུགས་སྦྲེལ་མཐུད་མནན།"],
      ),
    ],
  },
  {
    id: "rtt-self-paced",
    route: "/rtt/online/asynchronous",
    roles: LEGACY,
    steps: [
      title(
        ["Self-paced units", "Watch and read these whenever it suits you."],
        ["स्व-गति इकाइयाँ", "इन्हें अपनी सुविधा से देखें और पढ़ें।"],
        ["རང་སྟེང་སློབ་སྦྱོང་ཚན་པ།", "རང་ལ་སྟབས་བདེ་བའི་དུས་སུ་བལྟ་དང་ཀློག"],
      ),
      step(
        "[data-tour='async-filter']",
        ["Pick a subject", "Choose a subject to show only its material. All shows everything."],
        ["विषय चुनें", "केवल एक विषय की सामग्री देखने के लिए उसे चुनें। सभी से सब कुछ दिखता है।"],
        ["སློབ་ཚན་འདེམས།", "སློབ་ཚན་གཅིག་གི་ནང་དོན་ཁོ་ན་ལྟ་བར་དེ་འདེམས། ཚང་མ་མནན་ན་ཡོངས་རྫོགས་མངོན།"],
      ),
      step(
        "[data-tour='async-cards']",
        ["Open an item", "Each card is something to read or watch. Choose one to open it."],
        ["सामग्री खोलें", "हर कार्ड पढ़ने या देखने की एक सामग्री है। खोलने के लिए चुनें।"],
        ["ནང་དོན་ཁ་ཕྱེ།", "ཤོག་བྱང་རེ་རེ་ཀློག་རྒྱུའམ་ལྟ་རྒྱུ་ཡིན། ཁ་ཕྱེ་བར་གཅིག་འདེམས།"],
      ),
    ],
  },
  {
    id: "rtt-progress",
    route: "/rtt/progress",
    roles: LEGACY,
    steps: [
      title(
        ["My progress", "This page shows how far you have come in each subject."],
        ["मेरी प्रगति", "यह पेज बताता है कि हर विषय में आप कहाँ तक पहुँचे हैं।"],
        ["ངའི་ཡར་རྒྱས།", "སློབ་ཚན་རེ་རེར་ཁྱེད་ག་ཚོད་སླེབས་པ་ཤོག་ངོས་འདིས་སྟོན།"],
        ["teacher", "observer"],
      ),
      title(
        ["Progress and results", "Quiz results, interactive activities and attendance. Mentors may first need the mentorship password."],
        ["प्रगति और परिणाम", "क्विज़ परिणाम, इंटरैक्टिव गतिविधियाँ और उपस्थिति। मेंटर को पहले मेंटरशिप पासवर्ड डालना पड़ सकता है।"],
        ["ཡར་རྒྱས་དང་གྲུབ་འབྲས།", "ཚོད་ལྟའི་གྲུབ་འབྲས་དང་ཚོགས་འཛུལ། ལམ་སྟོན་པས་ཐོག་མར་ལམ་སྟོན་གསང་ཨང་འཇུག་དགོས་སྲིད།"],
        ["mentor", ...ADMINS],
      ),
      step(
        "[data-tour='progress-table']",
        ["Subject by subject", "One line per subject: lessons, readings, assessments, modules and sessions."],
        ["विषय-वार", "हर विषय की एक पंक्ति: पाठ, पठन, मूल्यांकन, मॉड्यूल और सत्र।"],
        ["སློབ་ཚན་རེ་རེ།", "སློབ་ཚན་རེར་ཐིག་གཅིག སློབ་ཁྲིད། ཀློག་དེབ། ཚོད་དཔག ལེ་ཚན། དུས་ཚོད།"],
        ["teacher", "observer"],
      ),
      step(
        "[data-tour='progress-note']",
        ["What counts", "Lessons and readings count once you mark them done. Sessions count after attendance is taken."],
        ["क्या गिना जाता है", "पाठ और पठन तब गिने जाते हैं जब आप उन्हें पूर्ण चिह्नित करें। सत्र उपस्थिति दर्ज होने के बाद।"],
        ["ག་རེ་བགྲང་།", "སློབ་ཁྲིད་དང་ཀློག་དེབ་ཚར་བར་རྟགས་བཀོད་དུས་བགྲང་། དུས་ཚོད་ཚོགས་འཛུལ་བཀོད་རྗེས་བགྲང་།"],
        ["teacher", "observer"],
      ),
      step(
        "[data-tour='progress-filter']",
        ["Choose a subject", "Pick one subject or keep all of them, then press Show."],
        ["विषय चुनें", "एक विषय या सभी विषय चुनें, फिर दिखाएँ दबाएँ।"],
        ["སློབ་ཚན་འདེམས།", "སློབ་ཚན་གཅིག་གམ་ཚང་མ་འདེམས། དེ་ནས་སྟོན་མནན།"],
        ["mentor", ...ADMINS],
      ),
      step(
        "[data-tour='progress-quiz']",
        ["Quiz results", "Who has taken each quiz, their best score and whether they passed."],
        ["क्विज़ परिणाम", "हर क्विज़ किसने दी, सबसे अच्छा अंक और पास हुए या नहीं।"],
        ["ཚོད་ལྟའི་གྲུབ་འབྲས།", "ཚོད་ལྟ་སུས་བྱས་པ། ཐོབ་སྐར་མཐོ་ཤོས། ཐོན་མིན།"],
        ["mentor", ...ADMINS],
      ),
      step(
        "[data-tour='progress-activity']",
        ["Interactive activities", "Under SCORM modules you see the status, score and time for each activity."],
        ["इंटरैक्टिव गतिविधियाँ", "SCORM मॉड्यूल में हर गतिविधि की स्थिति, अंक और समय दिखता है।"],
        ["ཕན་ཚུན་འབྲེལ་བའི་བྱ་འགུལ།", "SCORM ལེ་ཚན་ནང་གནས་སྟངས། ཐོབ་སྐར། དུས་ཚོད་མངོན།"],
        ["mentor", ...ADMINS],
      ),
      step(
        "[data-tour='progress-attendance']",
        ["Attendance", "Attendance at training sessions, newest first."],
        ["उपस्थिति", "प्रशिक्षण सत्रों की उपस्थिति, सबसे नई पहले।"],
        ["ཚོགས་འཛུལ།", "སྦྱོང་བརྡར་དུས་ཚོད་ཀྱི་ཚོགས་འཛུལ། གསར་ཤོས་སྔོན་ལ།"],
        ["mentor", ...ADMINS],
      ),
    ],
  },
  {
    id: "subject",
    route: "/rtt/subject/[id]",
    roles: LEGACY,
    steps: [
      step(
        "#modules",
        ["Modules and lessons", "Click a module to see its lessons. Mark done and Undo record your progress. Resume, at the top, takes you to where to carry on."],
        ["मॉड्यूल और पाठ", "पाठ देखने के लिए मॉड्यूल पर क्लिक करें। पूर्ण चिह्नित करें और पूर्ववत करें से प्रगति दर्ज होती है। ऊपर जारी रखें आपको आगे के पाठ पर ले जाता है।"],
        ["ལེ་ཚན་དང་སློབ་ཁྲིད།", "སློབ་ཁྲིད་ལྟ་བར་ལེ་ཚན་མནན། ཚར་བར་རྟགས་འགོད་དང་ཕྱིར་ལྡོག་གིས་ཡར་རྒྱས་ཐོ་འགོད། སྟེང་གི་མུ་མཐུད་ཀྱིས་མཚམས་སར་ཁྲིད།"],
        TEACHER,
      ),
      step(
        "#modules",
        ["Modules and lessons", "Click a module to see its lessons, then choose a lesson to open it."],
        ["मॉड्यूल और पाठ", "पाठ देखने के लिए मॉड्यूल पर क्लिक करें, फिर कोई पाठ खोलें।"],
        ["ལེ་ཚན་དང་སློབ་ཁྲིད།", "སློབ་ཁྲིད་ལྟ་བར་ལེ་ཚན་མནན། དེ་ནས་སློབ་ཚན་ཞིག་ཁ་ཕྱེ།"],
        STAFF,
      ),
      step(
        "#readings",
        ["Required readings", "Press Open to read. When you have finished, press Mark read. Undo reverses it."],
        ["आवश्यक पठन सामग्री", "पढ़ने के लिए खोलें दबाएँ। पूरा होने पर पढ़ा हुआ चिह्नित करें। पूर्ववत करें से वापस ले सकते हैं।"],
        ["ངེས་པར་ཀློག་དགོས་པ།", "ཀློག་པར་ཁ་ཕྱེ་མནན། ཚར་རྗེས་ཀློག་ཚར་བར་རྟགས་འགོད་མནན། ཕྱིར་ལྡོག་གིས་ཕྱིར་འཐེན།"],
        TEACHER,
      ),
      step(
        "#readings",
        ["Required readings", "The readings for this subject. Press Open to read one."],
        ["आवश्यक पठन सामग्री", "इस विषय की पठन सामग्री। पढ़ने के लिए खोलें दबाएँ।"],
        ["ངེས་པར་ཀློག་དགོས་པ།", "སློབ་ཚན་འདིའི་ཀློག་རྒྱུ། ཀློག་པར་ཁ་ཕྱེ་མནན།"],
        STAFF,
      ),
      step(
        "[data-tour='subject-assessment']",
        ["Assessment quiz", "Start opens the quiz for this subject. After that you can see your results or retake it if attempts remain."],
        ["मूल्यांकन क्विज़", "शुरू करें से इस विषय की क्विज़ खुलती है। बाद में परिणाम देखें, या प्रयास बचे हों तो फिर से दें।"],
        ["ཚོད་དཔག", "འགོ་འཛུགས་ཀྱིས་སློབ་ཚན་འདིའི་ཚོད་ལྟ་ཁ་ཕྱེ། དེ་རྗེས་གྲུབ་འབྲས་ལྟ་བའམ་ཐེངས་ལྷག་ན་ཡང་བསྐྱར་བྱེད།"],
      ),
      step(
        "#scorm",
        ["Interactive activities", "Listed under SCORM modules. You can leave one at any point; it opens again where you stopped."],
        ["इंटरैक्टिव गतिविधियाँ", "ये SCORM मॉड्यूल में हैं। कभी भी छोड़ें; दोबारा खोलने पर वहीं से शुरू होती हैं।"],
        ["ཕན་ཚུན་འབྲེལ་བའི་བྱ་འགུལ།", "SCORM ལེ་ཚན་ནང་ཡོད། དུས་ནམ་ཡིན་ཡང་བཞག་ཆོག མཚམས་བཞག་སར་ཁ་ཕྱེ་ཡོང་།"],
      ),
      step(
        "[data-tour='subject-sessions']",
        ["Sessions and attendance", "Join an upcoming session or watch a past one. The You column shows your attendance once it is taken."],
        ["सत्र और उपस्थिति", "आने वाले सत्र से जुड़ें या पिछला देखें। आप कॉलम में दर्ज होने के बाद आपकी उपस्थिति दिखती है।"],
        ["དུས་ཚོད་དང་ཚོགས་འཛུལ།", "ཡོང་བཞིན་པར་མཉམ་ཞུགས་དང་སྔོན་མ་ལྟ། ཁྱེད་རང་གི་གྲལ་དུ་ཚོགས་འཛུལ་མངོན།"],
      ),
      step(
        "[data-tour='subject-progress']",
        ["Your progress", "A summary of your lessons, readings, quizzes and sessions for this subject."],
        ["आपकी प्रगति", "इस विषय के पाठ, पठन, क्विज़ और सत्रों का सार।"],
        ["ཁྱེད་ཀྱི་ཡར་རྒྱས།", "སློབ་ཚན་འདིའི་སློབ་ཁྲིད། ཀློག་དེབ། ཚོད་ལྟ། དུས་ཚོད་ཀྱི་བསྡུས་དོན།"],
        TEACHER,
      ),
      step(
        "#teach-back",
        ["Teach-back", "Record yourself teaching a lesson and upload it. A reviewer approves it or asks for changes, and the feedback appears here."],
        ["टीच-बैक", "एक पाठ पढ़ाते हुए स्वयं को रिकॉर्ड करें और अपलोड करें। समीक्षक स्वीकृत करते हैं या बदलाव माँगते हैं; फ़ीडबैक यहीं दिखता है।"],
        ["ཕྱིར་སློབ།", "སློབ་ཁྲིད་བྱེད་པའི་རང་གི་བརྙན་ཕབ་ནས་འགྲེམས་སྤེལ་བྱོས། ཞིབ་འཇུག་པའི་བསམ་འཆར་འདིར་མངོན།"],
        TEACHER,
      ),
    ],
  },
  {
    id: "lesson",
    route: "/rtt/subject/[id]/lesson/[lessonId]",
    roles: LEGACY,
    steps: [
      step(
        "[data-tour='lesson-progress']",
        ["Module progress", "The bar shows how many lessons in this module have been marked done."],
        ["मॉड्यूल की प्रगति", "पट्टी बताती है कि इस मॉड्यूल के कितने पाठ पूरे चिह्नित हुए हैं।"],
        ["ལེ་ཚན་གྱི་ཡར་རྒྱས།", "ཐིག་གིས་ལེ་ཚན་འདིའི་སློབ་ཁྲིད་ག་ཚོད་ཚར་བར་རྟགས་བཀོད་པ་སྟོན།"],
      ),
      step(
        "[data-tour='lesson-video']",
        ["Lesson video", "Press play to watch. You can change the speed and the picture quality; lower quality uses less data."],
        ["पाठ का वीडियो", "देखने के लिए चलाएँ। गति और गुणवत्ता बदल सकते हैं; कम गुणवत्ता में कम डेटा लगता है।"],
        ["སློབ་ཚན་གྱི་བརྙན་ཟློས།", "ལྟ་བར་གཏོང་། མྱུར་ཚད་དང་སྤུས་ཚད་བསྒྱུར་ཆོག སྤུས་ཚད་དམའ་ན་ཌེ་ཊ་ཉུང་།"],
      ),
      step(
        "[data-tour='lesson-text']",
        ["Lesson text", "Read the lesson here."],
        ["पाठ की सामग्री", "पाठ यहाँ पढ़ें।"],
        ["སློབ་ཚན་གྱི་ཡི་གེ", "སློབ་ཚན་འདིར་ཀློག"],
      ),
      step(
        "[data-tour='lesson-done']",
        ["Mark done", "When you have finished, press Mark done. Pressed by mistake? Press Undo."],
        ["पूर्ण चिह्नित करें", "पाठ पूरा होने पर पूर्ण चिह्नित करें दबाएँ। गलती से दबा दिया? पूर्ववत करें दबाएँ।"],
        ["ཚར་བར་རྟགས་འགོད།", "ཚར་རྗེས་ཚར་བར་རྟགས་འགོད་མནན། ནོར་ནས་མནན་ན་ཕྱིར་ལྡོག་མནན།"],
        TEACHER,
      ),
      step(
        "[data-tour='lesson-done']",
        ["Staff view", "You see the lesson as a teacher would, but Mark done is switched off for staff."],
        ["स्टाफ़ का दृश्य", "आप पाठ शिक्षक की तरह देखते हैं, पर स्टाफ़ के लिए पूर्ण चिह्नित करें बंद है।"],
        ["ལས་བྱེད་ཀྱི་མཐོང་སྣང་།", "དགེ་རྒན་ལྟར་མཐོང་། འོན་ཀྱང་ལས་བྱེད་ལ་ཚར་བར་རྟགས་འགོད་སྒོ་བརྒྱབ་ཡོད།"],
        STAFF,
      ),
      step(
        "[data-tour='lesson-nav']",
        ["Previous and Next", "Move between lessons with these buttons. After the last lesson, go back to the subject."],
        ["पिछला और अगला", "इन बटनों से पाठ बदलें। अंतिम पाठ के बाद विषय पर वापस जाएँ।"],
        ["སྔ་མ་དང་རྗེས་མ།", "མཐེབ་འདི་དག་གིས་སློབ་ཚན་བརྗེ། མཐའ་མའི་རྗེས་སློབ་ཚན་ལ་ཕྱིར་ལོག"],
      ),
      step(
        "[data-tour='lesson-outline']",
        ["Course outline", "Open this to see every module and lesson and jump to one."],
        ["पाठ्यक्रम रूपरेखा", "सभी मॉड्यूल और पाठ देखने और किसी पर सीधे जाने के लिए इसे खोलें।"],
        ["སློབ་ཚན་གྱི་དཀར་ཆག", "ལེ་ཚན་དང་སློབ་ཚན་ཚང་མ་ལྟ་བར་འདི་ཁ་ཕྱེ།"],
      ),
    ],
  },
  {
    id: "reading",
    route: "/rtt/subject/[id]/reading/[readingId]",
    roles: LEGACY,
    steps: [
      step(
        "[data-testid='pdf-viewer-wrapper']",
        ["Read the document", "Scroll to read. Your name is shown faintly over the pages."],
        ["दस्तावेज़ पढ़ें", "पढ़ने के लिए स्क्रोल करें। पन्नों पर आपका नाम हल्का दिखता है।"],
        ["ཡིག་ཆ་ཀློག", "ཀློག་པར་མར་འགུལ། ཤོག་ངོས་སྟེང་ཁྱེད་ཀྱི་མིང་སྲབ་མོར་མངོན།"],
      ),
      step(
        "[data-tour='reading-note']",
        ["Keep it private", "Opening this document is recorded. Please do not pass it on."],
        ["इसे निजी रखें", "यह दस्तावेज़ खोलना दर्ज होता है। कृपया इसे आगे न बाँटें।"],
        ["གསང་བ་སྲུང་།", "ཡིག་ཆ་ཁ་ཕྱེ་བ་ཐོ་འགོད་བྱེད། ཕྱིར་འགྲེམས་མ་གནང་།"],
      ),
      step(
        "[data-tour='reading-back']",
        ["Back to the subject", "When you have finished, go back and press Mark read."],
        ["विषय पर वापस", "पढ़ लेने पर वापस जाएँ और पढ़ा हुआ चिह्नित करें दबाएँ।"],
        ["སློབ་ཚན་ལ་ཕྱིར་ལོག", "ཚར་རྗེས་ཕྱིར་ལོག་ནས་ཀློག་ཚར་བར་རྟགས་འགོད་མནན།"],
        TEACHER,
      ),
      step(
        "[data-tour='reading-back']",
        ["Back to the subject", "Use this to return to the subject page."],
        ["विषय पर वापस", "विषय पेज पर लौटने के लिए इसे दबाएँ।"],
        ["སློབ་ཚན་ལ་ཕྱིར་ལོག", "སློབ་ཚན་ཤོག་ངོས་སུ་ལོག་པར་འདི་མནན།"],
        STAFF,
      ),
    ],
  },
  {
    id: "teach-back-queue",
    route: "/rtt/teach-back",
    roles: STAFF,
    steps: [
      title(
        ["Teach-back submissions", "Videos that teachers have sent in for review are listed here."],
        ["टीच-बैक प्रस्तुतियाँ", "समीक्षा के लिए शिक्षकों के भेजे वीडियो यहाँ दिखते हैं।"],
        ["ཕྱིར་སློབ་ཕུལ་བ།", "དགེ་རྒན་གྱིས་ཞིབ་འཇུག་ཆེད་བཏང་བའི་བརྙན་ཕབ་འདིར་མངོན།"],
      ),
      step(
        "[data-tour='teachback-filter']",
        ["Filter the list", "Show all, only those waiting for review, or those already reviewed."],
        ["सूची छाँटें", "सभी, केवल समीक्षा लंबित, या समीक्षित दिखाएँ।"],
        ["ཐོ་གཞུང་འདེམས་སྒྲུག", "ཚང་མ། ཞིབ་འཇུག་སྒུག་བཞིན་པ། ཞིབ་འཇུག་བྱས་ཟིན་པ་འདེམས།"],
      ),
      step(
        "[data-tour='teachback-list']",
        ["Choose a submission", "Select one to open it for review."],
        ["प्रस्तुति चुनें", "समीक्षा के लिए किसी एक को चुनें।"],
        ["ཕུལ་བ་ཞིག་འདེམས།", "ཞིབ་འཇུག་ཆེད་གཅིག་འདེམས།"],
      ),
      step(
        "#review",
        ["Give your decision", "View the video, write feedback, then Approve or Request changes. This decision is final. Feedback is required when you request changes."],
        ["अपना निर्णय दें", "वीडियो देखें, फ़ीडबैक लिखें, फिर स्वीकृत करें या बदलाव माँगें। यह निर्णय अंतिम है। बदलाव माँगने पर फ़ीडबैक ज़रूरी है।"],
        ["ཐག་གཅོད་བྱོས།", "བརྙན་ཕབ་ལྟ། བསམ་འཆར་བྲིས། དེ་ནས་ཆོག་མཆན་སྤྲོད་དམ་བཟོ་བཅོས་ཞུ། ཐག་གཅོད་འདི་མཐའ་མ་ཡིན།"],
      ),
    ],
  },
  {
    id: "record",
    route: "/record",
    steps: [
      title(
        ["My record", "Your learning, training, mentoring and observation together in one place."],
        ["मेरा रिकॉर्ड", "आपकी पढ़ाई, प्रशिक्षण, मेंटरिंग और अवलोकन एक जगह।"],
        ["ངའི་ཟིན་ཐོ", "ཁྱེད་ཀྱི་སློབ་གཉེར། སྦྱོང་བརྡར། ལམ་སྟོན། བལྟ་ཞིབ་གཅིག་ཏུ།"],
      ),
      step(
        "[data-tour='record-seen']",
        ["Who can see it", "This line tells you which parts other people can see."],
        ["कौन देख सकता है", "यह पंक्ति बताती है कि कौन-से हिस्से दूसरे देख सकते हैं।"],
        ["སུས་མཐོང་ཐུབ།", "ཐིག་འདིས་ཆ་ཤས་གང་གཞན་གྱིས་མཐོང་ཐུབ་པ་སྟོན།"],
      ),
      step(
        "#rec-learning",
        ["Learning", "Your subjects and how many lessons you have marked done. Choose a subject name to open it."],
        ["सीखना", "आपके विषय और आपने कितने पाठ पूरे चिह्नित किए। खोलने के लिए विषय का नाम चुनें।"],
        ["སློབ་གཉེར།", "ཁྱེད་ཀྱི་སློབ་ཚན་དང་ཚར་བའི་སློབ་ཁྲིད་གྲངས། ཁ་ཕྱེ་བར་མིང་མནན།"],
      ),
      step(
        "#rec-quizzes",
        ["Quizzes you have taken", "Each quiz shows whether you have passed it and how many attempts you made."],
        ["आपकी दी हुई क्विज़", "हर क्विज़ के साथ पास या नहीं और प्रयासों की संख्या दिखती है।"],
        ["ཁྱེད་ཀྱིས་ལན་བཏབ་པའི་དྲི་བ།", "ཚོད་ལྟ་རེ་རེར་ཐོན་མིན་དང་ཐེངས་གྲངས་མངོན།"],
      ),
      step(
        "#rec-programmes",
        ["Programmes", "The programmes you are enrolled in and the sessions you attended."],
        ["कार्यक्रम", "जिन कार्यक्रमों में आप नामांकित हैं और जिन सत्रों में आप उपस्थित रहे।"],
        ["ལས་རིམ།", "ཁྱེད་ཞུགས་པའི་ལས་རིམ་དང་ཞུགས་པའི་དུས་ཚོད།"],
      ),
      step(
        "#rec-mentorship",
        ["Mentorship", "Your mentor and meetings. If it says it is locked, press Unlock Mentorship and enter the section password."],
        ["मेंटरशिप", "आपके मेंटर और बैठकें। बंद दिखे तो मेंटरशिप खोलें दबाकर अनुभाग-पासवर्ड डालें।"],
        ["ལམ་སྟོན།", "ཁྱེད་ཀྱི་ལམ་སྟོན་པ་དང་ཚོགས་འདུ། སྒོ་བརྒྱབ་ཡོད་ན་ལམ་སྟོན་ཁ་ཕྱེ་མནན་ནས་གསང་ཨང་འཇུག"],
      ),
    ],
  },
  {
    id: "quiz",
    route: "/quizzes/[slug]",
    roles: LEGACY,
    steps: [
      title(
        ["Your quiz", "You see one question at a time. Choose one answer, or every right answer where it says so."],
        ["आपकी क्विज़", "एक समय में एक प्रश्न दिखता है। एक उत्तर चुनें, या जहाँ लिखा हो वहाँ हर सही उत्तर चुनें।"],
        ["ཁྱེད་ཀྱི་ཚོད་ལྟ།", "ཐེངས་རེར་དྲི་བ་གཅིག་མངོན། ལན་གཅིག་འདེམས། གང་དུ་བཤད་ཡོད་པར་ལན་ཡང་དག་ཚང་མ་འདེམས།"],
      ),
      step(
        "[data-testid='quiz-countdown']",
        ["Time remaining", "This quiz is timed. When the time reaches zero, your answers are submitted automatically."],
        ["शेष समय", "यह क्विज़ समय वाली है। समय शून्य होते ही आपके उत्तर अपने-आप जमा हो जाते हैं।"],
        ["ལྷག་མའི་དུས་ཚོད།", "ཚོད་ལྟ་འདིར་དུས་ཚོད་ཡོད། དུས་ཚོད་ཚར་ན་ལན་རང་འགུལ་གྱིས་ཕུལ།"],
      ),
      step(
        "[data-testid='mobile-quiz-countdown']",
        ["Time remaining", "This quiz is timed. When the time reaches zero, your answers are submitted automatically."],
        ["शेष समय", "यह क्विज़ समय वाली है। समय शून्य होते ही आपके उत्तर अपने-आप जमा हो जाते हैं।"],
        ["ལྷག་མའི་དུས་ཚོད།", "ཚོད་ལྟ་འདིར་དུས་ཚོད་ཡོད། དུས་ཚོད་ཚར་ན་ལན་རང་འགུལ་གྱིས་ཕུལ།"],
      ),
      step(
        "[data-tour='quiz-runner']",
        ["Move between questions", "Choose an answer, then press Next. Press Previous to check an earlier one."],
        ["प्रश्नों के बीच जाएँ", "उत्तर चुनकर अगला दबाएँ। पिछला प्रश्न देखने के लिए पिछला दबाएँ।"],
        ["དྲི་བ་བརྗེ།", "ལན་འདེམས་ནས་རྗེས་མ་མནན། སྔོན་མ་ལྟ་བར་སྔོན་མ་མནན།"],
      ),
      step(
        "[data-tour='quiz-runner']",
        ["Submit at the end", "On the last question, submitting sends this attempt for marking. It is final: check your answers first."],
        ["अंत में जमा करें", "अंतिम प्रश्न पर जमा करने से यह प्रयास जाँच के लिए चला जाता है। यह अंतिम है: पहले उत्तर जाँच लें।"],
        ["མཇུག་ཏུ་ཕུལ།", "དྲི་བ་མཐའ་མར་ཕུལ་ན་ཐེངས་འདི་བཏང་འགྲོ། དེ་མཐའ་མ་ཡིན། སྔོན་ལ་ལན་ཞིབ་བཤེར་བྱོས།"],
      ),
    ],
  },
  {
    id: "quiz-history",
    route: "/quizzes/[slug]/history",
    roles: LEGACY,
    steps: [
      title(
        ["Your attempts", "Every time you have submitted this quiz is listed here."],
        ["आपके प्रयास", "आपने यह क्विज़ जितनी बार जमा की, सब यहाँ दिखता है।"],
        ["ཁྱེད་ཀྱི་ཐེངས།", "ཁྱེད་ཀྱིས་ཚོད་ལྟ་འདི་ཕུལ་བའི་ཐེངས་རྣམས་འདིར་མངོན།"],
      ),
      step(
        "[data-testid='quiz-history-table']",
        ["Scores", "Each line shows the date, score and result. Press View result for the detail."],
        ["अंक", "हर पंक्ति में तारीख़, अंक और नतीजा है। विवरण के लिए परिणाम देखें दबाएँ।"],
        ["ཐོབ་སྐར།", "ཐིག་རེར་ཚེས་གྲངས། ཐོབ་སྐར། གྲུབ་འབྲས་ཡོད། ཞིབ་ཕྲར་གྲུབ་འབྲས་ལྟ་མནན།"],
      ),
      step(
        "[data-testid='quiz-history-empty']",
        ["No attempts yet", "Press Start the quiz to make your first attempt."],
        ["अभी कोई प्रयास नहीं", "पहला प्रयास करने के लिए क्विज़ शुरू करें दबाएँ।"],
        ["ད་དུང་ཐེངས་མེད།", "ཐེངས་དང་པོའི་ཆེད་ཚོད་ལྟ་འགོ་འཛུགས་མནན།"],
      ),
      step(
        "[data-tour='history-actions']",
        ["What next", "Take the quiz again if it is open and attempts remain, or go back to your dashboard."],
        ["आगे क्या", "क्विज़ खुली हो और प्रयास बचे हों तो फिर दें, या डैशबोर्ड पर लौटें।"],
        ["རྗེས་མ་ག་རེ།", "ཐེངས་ལྷག་ན་ཡང་བསྐྱར་བྱོས། ཡང་ན་མདུན་ངོས་སུ་ལོག"],
      ),
    ],
  },
  {
    id: "quiz-result",
    route: "/quizzes/[slug]/result/[submissionId]",
    roles: LEGACY,
    steps: [
      title(
        ["Quiz results", "This is how you did on this attempt."],
        ["क्विज़ परिणाम", "इस प्रयास में आपका प्रदर्शन यह है।"],
        ["ཚོད་ལྟའི་གྲུབ་འབྲས།", "ཐེངས་འདིའི་གྲུབ་འབྲས་འདི་ཡིན།"],
      ),
      step(
        "[data-testid='quiz-result-grade']",
        ["Your score", "Your score and whether you passed."],
        ["आपके अंक", "आपके अंक और आप पास हुए या नहीं।"],
        ["ཁྱེད་ཀྱི་ཐོབ་སྐར།", "ཐོབ་སྐར་དང་ཐོན་མིན།"],
      ),
      step(
        "[data-testid='quiz-result-breakdown']",
        ["Question by question", "See how each answer went. Correct answers appear only after you pass or have no attempts left."],
        ["प्रश्न-वार", "हर उत्तर का नतीजा देखें। सही उत्तर पास होने या प्रयास ख़त्म होने के बाद ही दिखते हैं।"],
        ["དྲི་བ་རེ་རེ།", "ལན་རེ་རེའི་གྲུབ་འབྲས་ལྟ། ལན་དྲང་མ་ཐོན་པའམ་ཐེངས་ཚར་རྗེས་ཁོ་ན་མངོན།"],
      ),
      step(
        "[data-tour='result-actions']",
        ["What next", "Retake it if attempts remain, view your history, or carry on with your learning."],
        ["आगे क्या", "प्रयास बचे हों तो फिर दें, इतिहास देखें, या आगे पढ़ाई जारी रखें।"],
        ["རྗེས་མ་ག་རེ།", "ཐེངས་ལྷག་ན་ཡང་བསྐྱར་བྱོས། ལོ་རྒྱུས་ལྟ། ཡང་ན་སློབ་སྦྱོང་མུ་མཐུད།"],
      ),
    ],
  },
  {
    id: "activity",
    route: "/scorm/[id]",
    roles: LEGACY,
    steps: [
      title(
        ["Interactive activity", "Work through this activity on this page."],
        ["इंटरैक्टिव गतिविधि", "यह गतिविधि इसी पेज पर पूरी करें।"],
        ["ཕན་ཚུན་འབྲེལ་བའི་བྱ་འགུལ།", "བྱ་འགུལ་འདི་ཤོག་ངོས་འདིར་སྒྲུབ།"],
      ),
      step(
        "[data-tour='activity-player']",
        ["Saving your progress", "Progress is saved as you go. If a warning says it is not saved, keep this page open until you are back online."],
        ["प्रगति सहेजना", "प्रगति साथ-साथ सहेजी जाती है। चेतावनी दिखे तो ऑनलाइन होने तक यह पेज खुला रखें।"],
        ["ཡར་རྒྱས་ཉར་ཚགས།", "ཡར་རྒྱས་རང་འགུལ་གྱིས་ཉར། ཉེན་བརྡ་བྱུང་ན་དྲ་རྒྱ་ཕྱིར་མ་ཐོབ་བར་ཤོག་ངོས་ཁ་ཕྱེ་ནས་བཞག"],
      ),
      step(
        "[data-tour='activity-back']",
        ["Back to the subject", "You can leave and come back later. It opens where you stopped."],
        ["विषय पर वापस", "आप छोड़कर बाद में आ सकते हैं। गतिविधि वहीं से खुलती है जहाँ छोड़ी थी।"],
        ["སློབ་ཚན་ལ་ཕྱིར་ལོག", "བཞག་ནས་རྗེས་སུ་ཡོང་ཆོག མཚམས་བཞག་སར་ཁ་ཕྱེ།"],
      ),
    ],
  },
  {
    id: "uploads",
    route: "/uploads",
    roles: LEGACY,
    steps: [
      title(
        ["Send a video", "Use this page to send a video, by WhatsApp or by uploading it here."],
        ["वीडियो भेजें", "इस पेज से वीडियो WhatsApp से या यहीं अपलोड करके भेजें।"],
        ["བརྙན་ཕབ་གཏོང་།", "ཤོག་ངོས་འདི་ནས་ WhatsApp བརྒྱུད་དམ་འདིར་འགྲེམས་སྤེལ་བྱས་ཏེ་བརྙན་ཕབ་གཏོང་།"],
      ),
      step(
        "[data-testid='upload-target']",
        ["What is it for?", "First say what the video is for. Check it before you send. Something else links it to nothing."],
        ["यह किसके लिए है?", "पहले चुनें कि वीडियो किसके लिए है। भेजने से पहले जाँच लें। कुछ और चुनने पर यह किसी से नहीं जुड़ता।"],
        ["འདི་ཅིའི་ཆེད།", "ཐོག་མར་བརྙན་ཕབ་ཅིའི་ཆེད་ཡིན་པ་འདེམས། མ་བཏང་གོང་ཞིབ་བཤེར་བྱོས།"],
      ),
      step(
        "[data-tour='uploads-cards']",
        ["Choose how to send", "Send it by WhatsApp if that option is shown, or upload a file here."],
        ["भेजने का तरीका", "विकल्प दिखे तो WhatsApp से भेजें, या यहीं फ़ाइल अपलोड करें।"],
        ["གཏོང་ཐབས་འདེམས།", "WhatsApp བརྒྱུད་གཏོང་བའམ་འདིར་ཡིག་ཆ་འགྲེམས་སྤེལ།"],
      ),
      step(
        "[data-testid='mobile-upload-runner']",
        ["On your phone", "Record now or pick a video from your gallery. Keep the page open while it uploads."],
        ["फ़ोन पर", "अभी रिकॉर्ड करें या गैलरी से चुनें। अपलोड होने तक पेज खुला रखें।"],
        ["ཁ་པར་སྟེང་།", "ད་ལྟ་བརྙན་ཕབ་བམ་པར་མཛོད་ནས་འདེམས། འགྲེམས་སྤེལ་ཚར་བར་ཤོག་ངོས་ཁ་ཕྱེ་ནས་བཞག"],
      ),
      step(
        "[data-tour='uploads-recent']",
        ["My recent uploads", "See the state of each video here. An unlinked video can be attached; choose carefully, as you cannot move it again from here."],
        ["मेरे हाल के अपलोड", "हर वीडियो की स्थिति यहाँ देखें। बिना जुड़े वीडियो को जोड़ सकते हैं; ध्यान से चुनें, यहाँ से दोबारा नहीं बदल सकते।"],
        ["ངའི་ཉེ་ཆར་གྱི་འགྲེམས་སྤེལ།", "བརྙན་ཕབ་རེའི་གནས་སྟངས་འདིར་ལྟ། མ་སྦྲེལ་བ་སྦྲེལ་ཆོག གཟབ་ནས་འདེམས། འདི་ནས་བརྗེ་མི་ཐུབ།"],
      ),
    ],
  },
  {
    id: "videos",
    route: "/videos",
    roles: LEGACY,
    steps: [
      title(
        ["Video library", "The videos you are allowed to see are listed here. Every view is recorded."],
        ["वीडियो लाइब्रेरी", "जो वीडियो आप देख सकते हैं वे यहाँ हैं। हर बार देखना दर्ज होता है।"],
        ["བརྙན་ཕབ་མཛོད།", "ཁྱེད་ལ་ལྟ་ཆོག་པའི་བརྙན་ཕབ་འདིར་ཡོད། ལྟ་ཐེངས་རེ་རེ་ཐོ་འགོད་བྱེད།"],
      ),
      step(
        "[data-testid='upload-trigger']",
        ["Upload", "Press this to see how to send a video."],
        ["अपलोड", "वीडियो कैसे भेजें, यह देखने के लिए इसे दबाएँ।"],
        ["འགྲེམས་སྤེལ།", "བརྙན་ཕབ་གཏོང་སྟངས་ལྟ་བར་འདི་མནན།"],
      ),
      step(
        "[data-tour='videos-filter']",
        ["Narrow the list", "Filter by state, or choose a source and press Apply."],
        ["सूची छाँटें", "स्थिति से छाँटें, या स्रोत चुनकर लागू करें दबाएँ।"],
        ["ཐོ་གཞུང་འདེམས་སྒྲུག", "གནས་སྟངས་སམ་འབྱུང་ཁུངས་འདེམས་ནས་ལག་བསྟར་མནན།"],
      ),
      step(
        "[data-tour='videos-list']",
        ["Open a video", "Choose a card to open the video. One that is still being processed can be played later."],
        ["वीडियो खोलें", "खोलने के लिए कार्ड चुनें। जिसकी प्रोसेसिंग चल रही है, वह बाद में चलेगा।"],
        ["བརྙན་ཕབ་ཁ་ཕྱེ།", "ཁ་ཕྱེ་བར་ཤོག་བྱང་འདེམས། བཟོ་བཅོས་བྱེད་བཞིན་པ་རྗེས་སུ་གཏོང་ཐུབ།"],
      ),
      step(
        "[data-tour='videos-log']",
        ["WhatsApp ingest log", "Check what has arrived over WhatsApp."],
        ["WhatsApp प्राप्ति लॉग", "WhatsApp से क्या आया है, यहाँ जाँचें।"],
        ["WhatsApp འབྱོར་ཐོ།", "WhatsApp བརྒྱུད་འབྱོར་བ་འདིར་ཞིབ་བཤེར་བྱོས།"],
        ADMINS,
      ),
    ],
  },
  {
    id: "video",
    route: "/videos/[id]",
    roles: LEGACY,
    steps: [
      title(
        ["Watch a video", "The heading says what kind of video this is."],
        ["वीडियो देखें", "शीर्षक बताता है कि यह किस तरह का वीडियो है।"],
        ["བརྙན་ཕབ་ལྟ།", "ཁ་བྱང་གིས་བརྙན་ཕབ་འདིའི་རིགས་སྟོན།"],
      ),
      step(
        "[data-tour='video-player']",
        ["Player", "Press play. You can change speed and quality. If it is still processing, the player appears when it is ready."],
        ["प्लेयर", "चलाएँ। गति और गुणवत्ता बदल सकते हैं। प्रोसेसिंग चल रही हो तो तैयार होने पर प्लेयर दिखेगा।"],
        ["གཏོང་ཆས།", "གཏོང་། མྱུར་ཚད་དང་སྤུས་ཚད་བསྒྱུར་ཆོག གྲ་སྒྲིག་ཚར་རྗེས་གཏོང་ཆས་མངོན།"],
      ),
      step(
        "[data-tour='video-notice']",
        ["Keep it private", "Your name shows over the video and each view is recorded. Please do not share or re-record it."],
        ["इसे निजी रखें", "वीडियो पर आपका नाम दिखता है और हर बार देखना दर्ज होता है। इसे साझा या रिकॉर्ड न करें।"],
        ["གསང་བ་སྲུང་།", "བརྙན་ཕབ་སྟེང་ཁྱེད་ཀྱི་མིང་མངོན། ལྟ་བ་ཐོ་འགོད་བྱེད། གཞན་ལ་མ་སྤྲོད། ཡང་བསྐྱར་པར་མ་ལེན།"],
      ),
      step(
        "[data-tour='video-details']",
        ["Details", "Where the video came from, its state, length and date."],
        ["विवरण", "वीडियो कहाँ से आया, उसकी स्थिति, अवधि और तारीख़।"],
        ["ཞིབ་ཕྲ།", "བརྙན་ཕབ་ཀྱི་འབྱུང་ཁུངས། གནས་སྟངས། དུས་ཡུན། ཚེས་གྲངས།"],
      ),
    ],
  },
  {
    id: "forms",
    route: "/forms",
    roles: LEGACY,
    steps: [
      title(
        ["Feedback forms", "Forms for the mentorship cycle are listed on this page."],
        ["फ़ीडबैक फॉर्म", "मेंटरशिप चक्र के फॉर्म इस पेज पर हैं।"],
        ["བསམ་འཆར་ཤོག་བྱང་།", "ལམ་སྟོན་འཁོར་རིམ་གྱི་ཤོག་བྱང་འདིར་ཡོད།"],
      ),
      step(
        "[data-testid='forms-locked']",
        ["Password needed", "Follow the link here and enter the mentorship password to answer."],
        ["पासवर्ड चाहिए", "उत्तर देने के लिए यहाँ का लिंक खोलें और मेंटरशिप पासवर्ड डालें।"],
        ["གསང་ཨང་དགོས།", "ལན་འདེབས་པར་སྦྲེལ་ཐག་མནན་ནས་ལམ་སྟོན་གསང་ཨང་འཇུག"],
      ),
      step(
        "[data-tour='forms-list']",
        ["Your forms", "Each line shows whether it is answered. Choose a form or a name to open it."],
        ["आपके फॉर्म", "हर पंक्ति बताती है कि उत्तर दिया गया या नहीं। खोलने के लिए फॉर्म या नाम चुनें।"],
        ["ཁྱེད་ཀྱི་ཤོག་བྱང་།", "ཐིག་རེར་ལན་བཏབ་མིན་སྟོན། ཁ་ཕྱེ་བར་ཤོག་བྱང་ངམ་མིང་འདེམས།"],
      ),
    ],
  },
  {
    id: "form",
    route: "/forms/[slug]",
    roles: LEGACY,
    steps: [
      title(
        ["Fill in the form", "Answer the questions on this page."],
        ["फॉर्म भरें", "इस पेज के प्रश्नों के उत्तर दें।"],
        ["ཤོག་བྱང་འགེངས།", "ཤོག་ངོས་འདིའི་དྲི་བར་ལན་འདེབས།"],
      ),
      step(
        "[data-testid='form-about']",
        ["Who it is about", "Check that this is the right person and quarter before you answer."],
        ["किसके बारे में", "उत्तर देने से पहले जाँच लें कि व्यक्ति और तिमाही सही है।"],
        ["སུའི་སྐོར།", "ལན་མ་བཏབ་གོང་མི་དང་དུས་ཚིགས་འགྲིག་མིན་ཞིབ་བཤེར་བྱོས།"],
      ),
      step(
        "[data-tour='form-status']",
        ["Saved as a draft", "Your answers are saved as you type, so you can leave and come back."],
        ["ड्राफ़्ट में सहेजा", "उत्तर लिखते ही सहेजे जाते हैं, इसलिए आप छोड़कर वापस आ सकते हैं।"],
        ["ཟིན་བྲིས་སུ་ཉར།", "ལན་འབྲི་བཞིན་ཉར་ཚགས་བྱེད། བཞག་ནས་ཕྱིར་ཡོང་ཆོག"],
      ),
      step(
        "[data-tour='form-body']",
        ["The questions", "Work through each question. On a phone you see one at a time."],
        ["प्रश्न", "हर प्रश्न का उत्तर दें। फ़ोन पर एक समय में एक दिखता है।"],
        ["དྲི་བ།", "དྲི་བ་རེ་རེར་ལན་འདེབས། ཁ་པར་སྟེང་ཐེངས་རེར་གཅིག་མངོན།"],
      ),
      step(
        "[data-testid='form-renderer-submit']",
        ["Submit", "Nothing goes into the record until you press Submit. For a quarterly form, submitting again replaces your earlier answers."],
        ["जमा करें", "जमा करें दबाने तक कुछ रिकॉर्ड में नहीं जाता। तिमाही फॉर्म दोबारा जमा करने पर पिछले उत्तर बदल जाते हैं।"],
        ["ཕུལ།", "ཕུལ་མ་མནན་བར་ཐོ་ནང་མི་འཇུག དུས་ཚིགས་ཤོག་བྱང་ཡང་བསྐྱར་ཕུལ་ན་ལན་སྔ་མའི་ཚབ་བྱེད།"],
      ),
      step(
        "[data-testid='mobile-form-footer']",
        ["Move and submit", "Use Next and Previous. After the review screen, Submit sends it into the record."],
        ["आगे बढ़ें और जमा करें", "अगला और पिछला से चलें। समीक्षा के बाद जमा करें दबाने से उत्तर रिकॉर्ड में जाते हैं।"],
        ["འགྲོ་དང་ཕུལ།", "རྗེས་མ་དང་སྔོན་མ་བེད་སྤྱོད། བསྐྱར་ཞིབ་རྗེས་ཕུལ་མནན་ན་ཐོ་ནང་འཇུག"],
      ),
    ],
  },
  {
    id: "form-thanks",
    route: "/forms/[slug]/thanks",
    roles: LEGACY,
    steps: [
      title(
        ["Response saved", "Your answers have been recorded."],
        ["उत्तर सहेजा गया", "आपके उत्तर दर्ज हो गए हैं।"],
        ["ལན་ཉར་ཚགས་བྱས་ཟིན།", "ཁྱེད་ཀྱི་ལན་ཐོ་འགོད་བྱས་ཟིན།"],
      ),
      step(
        "[data-tour='thanks-next']",
        ["What next", "Go back to mentorship, or open another form."],
        ["आगे क्या", "मेंटरशिप पर लौटें, या दूसरा फॉर्म खोलें।"],
        ["རྗེས་མ་ག་རེ།", "ལམ་སྟོན་ལ་ལོག་པའམ་ཤོག་བྱང་གཞན་ཁ་ཕྱེ།"],
      ),
    ],
  },
  {
    id: "programmes",
    route: "/programmes",
    steps: [
      title(
        ["My programmes", "Your enrolments, sessions and progress are recorded here."],
        ["मेरे कार्यक्रम", "आपका नामांकन, सत्र और प्रगति यहाँ दर्ज है।"],
        ["ངའི་ལས་རིམ།", "ཁྱེད་ཀྱི་ཞུགས་མིང་། དུས་ཚོད། ཡར་རྒྱས་འདིར་ཐོ་འགོད་བྱས་ཡོད།"],
      ),
      step(
        "[data-tour='prog-journey']",
        ["Your ASCEND journey", "The steps from enrolment to completion, and where you are now."],
        ["आपकी ASCEND यात्रा", "नामांकन से पूर्णता तक के चरण, और आप अभी कहाँ हैं।"],
        ["ཁྱེད་ཀྱི་ ASCEND འགྲུལ་བཞུད།", "ཞུགས་པ་ནས་ཚར་བའི་བར་གྱི་རིམ་པ་དང་ད་ལྟ་གང་དུ་ཡོད་པ།"],
      ),
      step(
        "[data-tour='prog-tasks']",
        ["My ASCEND tasks", "Your consent form, baseline questionnaire and endline questionnaire, each with its state. Use the button beside one to open it."],
        ["मेरे ASCEND कार्य", "सहमति पत्र, आधार रेखा और समापन प्रश्नावली, हर एक की स्थिति के साथ। खोलने के लिए पास का बटन दबाएँ।"],
        ["ངའི་ ASCEND ལས་འགན།", "ཆོག་མཆན་ཡིག་ཆ་དང་དྲི་ཤོག་རྣམས་གནས་སྟངས་བཅས་མངོན། ཁ་ཕྱེ་བར་འགྲམ་གྱི་མཐེབ་མནན།"],
      ),
      step(
        "[data-tour='prog-enrolment']",
        ["Attendance and completion", "Sessions held and attended, your phases, and what is still needed to complete."],
        ["उपस्थिति और पूर्णता", "आयोजित और उपस्थित सत्र, आपके चरण, और पूरा करने के लिए क्या बाकी है।"],
        ["ཚོགས་འཛུལ་དང་མཇུག་འཁྱོལ།", "ཚོགས་པ་དང་ཞུགས་པའི་དུས་ཚོད། རིམ་པ། ཚར་བར་ད་དུང་དགོས་པ།"],
      ),
      step(
        "[data-tour='prog-consent']",
        ["Consent form", "This part stays in English. It shows the state of your form. If one is still needed, fill it in online, or send a PDF or photo of a signed paper form."],
        ["सहमति पत्र", "यह हिस्सा अंग्रेज़ी में रहता है। यहाँ पत्र की स्थिति दिखती है। ज़रूरत हो तो ऑनलाइन भरें, या हस्ताक्षरित कागज़ी पत्र की PDF या फ़ोटो भेजें।"],
        ["ཆོག་མཆན་ཡིག་ཆ།", "ཆ་ཤས་འདི་དབྱིན་ཡིག་ཡིན། དགོས་ན་དྲ་ཐོག་ཏུ་འགེངས། ཡང་ན་མཚན་རྟགས་བཀོད་པའི་ཤོག་བྱང་གི་ PDF འམ་པར་གཏོང་།"],
      ),
      step(
        "[data-tour='prog-sessions']",
        ["Sessions", "Dates, places and links for your sessions, with your attendance."],
        ["सत्र", "आपके सत्रों की तारीख़, स्थान और लिंक, आपकी उपस्थिति के साथ।"],
        ["དུས་ཚོད།", "དུས་ཚོད་ཀྱི་ཚེས་གྲངས། ས་ཆ། སྦྲེལ་ཐག་དང་ཁྱེད་ཀྱི་ཚོགས་འཛུལ།"],
      ),
      step(
        "[data-tour='prog-links']",
        ["Profile and tasks", "My profile shows what is on record about you. My tasks holds your assignments."],
        ["प्रोफ़ाइल और कार्य", "मेरी प्रोफ़ाइल में आपकी दर्ज जानकारी है। मेरे कार्य में आपके असाइनमेंट हैं।"],
        ["ཁྱད་ཡིག་དང་ལས་འགན།", "ངའི་ཁྱད་ཡིག་ནང་ཁྱེད་ཀྱི་ཐོ་དང་། ངའི་ལས་འགན་ནང་ལས་བགོས་ཡོད།"],
      ),
    ],
  },
  // Her programme's quizzes (spec 174, D9).
  {
    id: "assessments",
    route: "/programmes/assessments",
    steps: [
      title(
        ["Assessments", "The quizzes of your programme are listed here. They do not count towards anything."],
        ["आकलन", "आपके कार्यक्रम की क्विज़ यहाँ हैं। इनकी गिनती किसी चीज़ में नहीं होती।"],
        ["དཔྱད་རྒྱུགས།", "ཁྱེད་ཀྱི་ལས་རིམ་གྱི་དྲི་བ་འདིར་ཡོད། འདི་དག་གང་དུའང་བརྩི་མི་བྱེད།"],
      ),
      step(
        "[data-tour='assessments-list']",
        ["Each quiz", "Take it or practise it while it is open, or see your results."],
        ["हर क्विज़", "खुली होने पर दें या अभ्यास करें, या अपने परिणाम देखें।"],
        ["དྲི་བ་རེ་རེ།", "ཁ་ཕྱེ་སྐབས་རྒྱུགས་གཏོང་བའམ་སྦྱོང་བརྡར་བྱེད། ཡང་ན་འབྲས་བུ་ལྟ།"],
      ),
    ],
  },
  {
    id: "assessment-quiz",
    route: "/programmes/assessments/[slug]",
    steps: [
      title(
        ["Your quiz", "You see one question at a time. Where it says so, choose every right answer."],
        ["आपकी क्विज़", "एक समय में एक प्रश्न दिखता है। जहाँ लिखा हो, हर सही उत्तर चुनें।"],
        ["ཁྱེད་ཀྱི་དྲི་བ།", "ཐེངས་རེར་དྲི་བ་གཅིག་མངོན། གང་དུ་བཤད་ཡོད་པར་ལན་ཡང་དག་ཚང་མ་འདེམས།"],
      ),
      step(
        "[data-tour='quiz-runner']",
        ["Answer each question", "Choose, then go on. A marked quiz is submitted at the end; practice checks each answer at once and saves nothing."],
        ["हर प्रश्न का उत्तर दें", "चुनकर आगे बढ़ें। अंक वाली क्विज़ अंत में जमा होती है; अभ्यास हर उत्तर तुरंत जाँचता है और कुछ नहीं सहेजता।"],
        ["དྲི་བ་རེ་རེར་ལན་སྤྲོད།", "འདེམས་ནས་མུ་མཐུད། སྐར་སྤྲོད་དྲི་བ་མཇུག་ཏུ་ཕུལ། སྦྱོང་བརྡར་གྱིས་ལན་རེ་རེ་འཕྲལ་དུ་ཞིབ་བཤེར་བྱེད་ཅིང་ཅི་ཡང་ཉར་མི་བྱེད།"],
      ),
    ],
  },
  {
    id: "assessment-history",
    route: "/programmes/assessments/[slug]/history",
    steps: [
      title(
        ["Your attempts", "Every time you have submitted this quiz is listed here."],
        ["आपके प्रयास", "आपने यह क्विज़ जितनी बार जमा की, सब यहाँ दिखता है।"],
        ["ཁྱེད་ཀྱི་ཐེངས།", "ཁྱེད་ཀྱིས་དྲི་བ་འདི་ཕུལ་བའི་ཐེངས་རྣམས་འདིར་མངོན།"],
      ),
      step(
        "[data-testid='quiz-history-table']",
        ["Scores", "Each line shows the date, score and result. Press View result for the detail."],
        ["अंक", "हर पंक्ति में तारीख़, अंक और नतीजा है। विवरण के लिए परिणाम देखें दबाएँ।"],
        ["ཐོབ་སྐར།", "ཐིག་རེར་ཚེས་གྲངས། ཐོབ་སྐར། གྲུབ་འབྲས་ཡོད། ཞིབ་ཕྲར་གྲུབ་འབྲས་ལྟ་མནན།"],
      ),
    ],
  },
  {
    id: "assessment-result",
    route: "/programmes/assessments/[slug]/result/[submissionId]",
    steps: [
      title(
        ["Quiz results", "This is how you did on this attempt."],
        ["क्विज़ परिणाम", "इस प्रयास में आपका प्रदर्शन यह है।"],
        ["དྲི་བའི་གྲུབ་འབྲས།", "ཐེངས་འདིའི་གྲུབ་འབྲས་འདི་ཡིན།"],
      ),
      step(
        "[data-testid='quiz-result-breakdown']",
        ["Question by question", "See how each answer went. Correct answers appear only after you pass or have no attempts left."],
        ["प्रश्न-वार", "हर उत्तर का नतीजा देखें। सही उत्तर पास होने या प्रयास ख़त्म होने के बाद ही दिखते हैं।"],
        ["དྲི་བ་རེ་རེ།", "ལན་རེ་རེའི་གྲུབ་འབྲས་ལྟ། ལན་དྲང་མ་ཐོན་པའམ་ཐེངས་ཚར་རྗེས་ཁོ་ན་མངོན།"],
      ),
    ],
  },
  {
    id: "tasks",
    route: "/programmes/assignments",
    steps: [
      title(
        ["My tasks", "Assignments set for your programme are listed here."],
        ["मेरे कार्य", "आपके कार्यक्रम के असाइनमेंट यहाँ हैं।"],
        ["ངའི་ལས་འགན།", "ཁྱེད་ཀྱི་ལས་རིམ་གྱི་ལས་བགོས་འདིར་ཡོད།"],
      ),
      step(
        "[data-tour='tasks-list']",
        ["Each task", "See the due date, whether it is reviewed, its state and any feedback."],
        ["हर कार्य", "अंतिम तिथि, समीक्षा होगी या नहीं, स्थिति और टिप्पणी देखें।"],
        ["ལས་འགན་རེ་རེ།", "དུས་ཚོད་མཇུག་དང་གནས་སྟངས། བསམ་འཆར་ལྟ།"],
      ),
      step(
        "[data-tour='tasks-list']",
        ["Start or continue", "Press Start, Continue or Open. Nothing is sent until you send it from the task's page."],
        ["शुरू करें या जारी रखें", "शुरू करें, जारी रखें या खोलें दबाएँ। कार्य के पेज से जमा करने तक कुछ नहीं भेजा जाता।"],
        ["འགོ་འཛུགས་དང་མུ་མཐུད།", "འགོ་འཛུགས། མུ་མཐུད། ཁ་ཕྱེ་མནན། ལས་འགན་ཤོག་ངོས་ནས་མ་ཕུལ་བར་གང་ཡང་མི་འགྲོ།"],
      ),
    ],
  },
  {
    id: "task-attempt",
    route: "/programmes/assignments/[submissionId]",
    steps: [
      title(
        ["Your attempt", "The line under the heading shows the attempt number and its state."],
        ["आपका प्रयास", "शीर्षक के नीचे प्रयास संख्या और स्थिति दिखती है।"],
        ["ཁྱེད་ཀྱི་ཚོད་ལྟ།", "ཁ་བྱང་འོག་ཚོད་ལྟའི་ཨང་དང་གནས་སྟངས་མངོན།"],
      ),
      step(
        "[data-tour='attempt-instructions']",
        ["The task", "Read what you are asked to do."],
        ["कार्य", "पढ़ें कि आपको क्या करना है।"],
        ["ལས་འགན།", "ག་རེ་བྱེད་དགོས་པ་ཀློག"],
      ),
      step(
        "[data-tour='attempt-files']",
        ["Your files", "Choose a file or take a photo, then press Add file."],
        ["आपकी फ़ाइलें", "फ़ाइल चुनें या फ़ोटो लें, फिर फ़ाइल जोड़ें दबाएँ।"],
        ["ཁྱེད་ཀྱི་ཡིག་ཆ།", "ཡིག་ཆ་འདེམས་སམ་པར་ལེན། དེ་ནས་ཡིག་ཆ་སྣོན་མནན།"],
      ),
      step(
        "[data-tour='attempt-form']",
        ["Your answer", "Write your answer, and add a web link if you want to."],
        ["आपका उत्तर", "अपना उत्तर लिखें, और चाहें तो वेब लिंक जोड़ें।"],
        ["ཁྱེད་ཀྱི་ལན།", "ལན་འབྲི། དགོས་ན་སྦྲེལ་ཐག་སྣོན།"],
      ),
      step(
        "[data-tour='attempt-send']",
        ["Save or send", "Save draft keeps your work so you can return. Send is final: a sent attempt cannot be changed."],
        ["सहेजें या जमा करें", "मसौदा सहेजें से काम बचा रहता है। जमा करें अंतिम है: जमा किया प्रयास बदला नहीं जा सकता।"],
        ["ཉར་བའམ་ཕུལ།", "ཟིན་བྲིས་ཉར་གྱིས་ལས་ཀ་ཉར། ཕུལ་ནི་མཐའ་མ་ཡིན། ཕུལ་ཟིན་པ་བསྒྱུར་མི་ཐུབ།"],
      ),
      step(
        "[data-tour='attempt-feedback']",
        ["Feedback", "The reviewer's comments appear here. If another attempt is allowed, a button to start it is shown."],
        ["टिप्पणी", "समीक्षक की टिप्पणी यहाँ दिखती है। दूसरा प्रयास संभव हो तो उसे शुरू करने का बटन दिखता है।"],
        ["ལྡོག་འཕྲིན།", "ཞིབ་འཇུག་པའི་བསམ་འཆར་འདིར་མངོན།"],
      ),
    ],
  },
  {
    id: "consent",
    route: "/programmes/consent",
    steps: [
      title(
        ["Consent form", "This page shows the form to fill in, or the record of the one you already sent."],
        ["सहमति पत्र", "यहाँ भरने का फॉर्म, या पहले भेजे गए पत्र का रिकॉर्ड दिखता है।"],
        ["ཆོག་མཆན་ཡིག་ཆ།", "འདིར་འགེངས་རྒྱུའི་ཤོག་བྱང་ངམ་བཏང་ཟིན་པའི་ཐོ་མངོན།"],
      ),
      step(
        "[data-tour='consent-notice']",
        ["Before you start", "Read this note. If you prefer paper, go back to My programmes and send the signed form there."],
        ["शुरू करने से पहले", "यह सूचना पढ़ें। कागज़ पसंद हो तो मेरे कार्यक्रम पर लौटकर हस्ताक्षरित पत्र वहीं भेजें।"],
        ["འགོ་མ་བཙུགས་གོང་།", "བརྡ་འདི་ཀློག ཤོག་བྱང་འདོད་ན་ངའི་ལས་རིམ་ལ་ལོག་ནས་དེར་གཏོང་།"],
      ),
      step(
        "[data-tour='consent-details']",
        ["Your details", "Some may be filled in already. Check them and correct anything wrong."],
        ["आपका विवरण", "कुछ पहले से भरा हो सकता है। जाँचें और गलत को सुधारें।"],
        ["ཁྱེད་ཀྱི་ཞིབ་ཕྲ།", "ཁ་ཤས་སྔོན་ནས་བཀང་ཡོད་སྲིད། ཞིབ་བཤེར་བྱས་ནས་ནོར་བ་བཅོས།"],
      ),
      step(
        "[data-tour='consent-commitments']",
        ["Tick each box", "Read every statement and tick its box yourself."],
        ["हर बॉक्स पर निशान लगाएँ", "हर कथन पढ़ें और उसके बॉक्स पर स्वयं निशान लगाएँ।"],
        ["སྒྲོམ་རེ་རེར་རྟགས་རྒྱག", "ཚིག་རེ་རེ་ཀློག་ནས་རང་གིས་རྟགས་རྒྱག"],
      ),
      step(
        "[data-tour='consent-sign']",
        ["Name and place", "Tick the declaration, then type your full name and place."],
        ["नाम और स्थान", "घोषणा पर निशान लगाएँ, फिर अपना पूरा नाम और स्थान लिखें।"],
        ["མིང་དང་ས་ཆ།", "ཁས་ལེན་ལ་རྟགས་རྒྱག དེ་ནས་མིང་ཆ་ཚང་དང་ས་ཆ་འབྲི།"],
      ),
      step(
        "[data-tour='consent-submit']",
        ["Submit consent", "This is final: once sent, you cannot edit it. Read everything first."],
        ["सहमति जमा करें", "यह अंतिम है: भेजने के बाद आप इसे बदल नहीं सकते। पहले सब पढ़ लें।"],
        ["Submit consent", "འདི་མཐའ་མ་ཡིན། བཏང་རྗེས་བསྒྱུར་མི་ཐུབ། སྔོན་ལ་ཚང་མ་ཀློག"],
      ),
    ],
  },
  {
    id: "programme-profile",
    route: "/programmes/profile",
    steps: [
      title(
        ["My profile", "What is on record about you in the programme."],
        ["मेरी प्रोफ़ाइल", "कार्यक्रम में आपके बारे में दर्ज जानकारी।"],
        ["ངའི་ཁྱད་ཡིག", "ལས་རིམ་ནང་ཁྱེད་ཀྱི་སྐོར་གྱི་ཐོ།"],
      ),
      step(
        "[data-tour='profile-details']",
        ["Your details", "Check these. To correct anything here, ask your programme coordinator."],
        ["आपका विवरण", "इन्हें जाँचें। सुधार के लिए अपने कार्यक्रम समन्वयक से कहें।"],
        ["ཁྱེད་ཀྱི་ཞིབ་ཕྲ།", "ཞིབ་བཤེར་བྱོས། བཟོ་བཅོས་དགོས་ན་ལས་རིམ་མཉམ་འབྲེལ་པར་གསུངས།"],
      ),
      step(
        "[data-tour='profile-designation']",
        ["Your designation", "You can change this yourself, then press Save."],
        ["आपका पदनाम", "इसे आप स्वयं बदल सकते हैं, फिर सहेजें दबाएँ।"],
        ["ཁྱེད་ཀྱི་གོ་གནས།", "འདི་རང་གིས་བསྒྱུར་ཆོག དེ་ནས་ཉར་ཚགས་མནན།"],
      ),
    ],
  },
  {
    id: "questionnaire",
    route: "/programmes/survey/[kind]",
    steps: [
      title(
        ["Your questionnaire", "If it is open you can fill it in here. After submitting, you see your answers but cannot change them."],
        ["आपकी प्रश्नावली", "खुली हो तो यहाँ भरें। जमा करने के बाद आप उत्तर देख सकते हैं, बदल नहीं सकते।"],
        ["ཁྱེད་ཀྱི་དྲི་ཤོག", "ཁ་ཕྱེ་ཡོད་ན་འདིར་འགེངས། ཕུལ་རྗེས་ལན་ལྟ་ཆོག བསྒྱུར་མི་ཆོག"],
      ),
      step(
        "[data-tour='survey-instructions']",
        ["Instructions", "Read these first. The questions are in English."],
        ["निर्देश", "पहले इन्हें पढ़ें। प्रश्न अंग्रेज़ी में हैं।"],
        ["ལམ་སྟོན།", "ཐོག་མར་འདི་ཀློག དྲི་བ་རྣམས་དབྱིན་ཡིག་ཡིན།"],
      ),
      step(
        "[data-tour='survey-progress']",
        ["How far you are", "The section you are on and how many questions you have answered."],
        ["आप कहाँ तक पहुँचे", "आप किस खंड में हैं और कितने प्रश्नों के उत्तर दिए।"],
        ["ག་ཚོད་སླེབས།", "ད་ལྟའི་ཆ་ཤས་དང་ལན་བཏབ་པའི་གྲངས།"],
      ),
      step(
        "[data-tour='survey-questions']",
        ["Answer each question", "Choose one number for each question."],
        ["हर प्रश्न का उत्तर दें", "हर प्रश्न के लिए एक संख्या चुनें।"],
        ["དྲི་བ་རེར་ལན་འདེབས།", "དྲི་བ་རེར་ཨང་གཅིག་འདེམས།"],
      ),
      step(
        "[data-tour='survey-actions']",
        ["Save and submit", "Next and Save draft keep your answers. After Review answers, Submit questionnaire is final."],
        ["सहेजें और जमा करें", "अगला और ड्राफ़्ट सहेजें उत्तर सहेजते हैं। उत्तरों की समीक्षा के बाद प्रश्नावली जमा करें अंतिम है।"],
        ["ཉར་དང་ཕུལ།", "རྗེས་མ་དང་ཟིན་བྲིས་ཉར་གྱིས་ལན་ཉར། ལན་ཞིབ་བཤེར་རྗེས་དྲི་ཤོག་ཕུལ་ནི་མཐའ་མ་ཡིན།"],
      ),
    ],
  },
  {
    id: "inbox",
    route: "/inbox",
    steps: [
      title(
        ["Inbox", "Your notices from the last 90 days."],
        ["इनबॉक्स", "पिछले 90 दिनों की आपकी सूचनाएँ।"],
        ["ཡིག་སྡུད།", "ཉིན་ ༩༠ ནང་གི་ཁྱེད་ཀྱི་བརྡ་ཐོ།"],
      ),
      step(
        "[data-tour='inbox-filter']",
        ["Unread or all", "Choose whether to see only unread notices or all of them."],
        ["अपठित या सभी", "केवल अपठित या सभी सूचनाएँ देखें।"],
        ["མ་ཀློག་པའམ་ཚང་མ།", "མ་ཀློག་པ་ཁོ་ན་འམ་ཚང་མ་འདེམས།"],
      ),
      step(
        "[data-tour='inbox-mark']",
        ["Mark all read", "Marks every notice as read."],
        ["सभी को पढ़ा हुआ चिह्नित करें", "सभी सूचनाओं को पढ़ा हुआ कर देता है।"],
        ["ཚང་མ་ཀློག་ཟིན་པར་རྟགས་རྒྱག", "བརྡ་ཐོ་ཚང་མ་ཀློག་ཟིན་པར་བཟོ།"],
      ),
      step(
        "[data-tour='inbox-list']",
        ["Open a notice", "Choose one to mark it read and go to what it is about."],
        ["सूचना खोलें", "किसी को चुनें; वह पढ़ी हुई हो जाती है और संबंधित पेज खुलता है।"],
        ["བརྡ་ཐོ་ཁ་ཕྱེ།", "གཅིག་འདེམས། ཀློག་ཟིན་དུ་འགྱུར་ཞིང་འབྲེལ་བའི་ས་ལ་འགྲོ།"],
      ),
    ],
  },
  {
    id: "settings",
    route: "/settings",
    steps: [
      title(
        ["Your preferences", "Changes are saved to your account as you make them."],
        ["आपकी पसंद", "आप जो बदलते हैं वह खाते में तुरंत सहेजा जाता है।"],
        ["ཁྱེད་ཀྱི་འདེམས་ཀ", "བསྒྱུར་མ་ཐག་རྩིས་ཐོར་ཉར་ཚགས་བྱེད།"],
      ),
      step(
        "[data-testid='password-required-banner']",
        ["Choose your own password", "Do this first. Other pages open after you save a new password."],
        ["अपना पासवर्ड चुनें", "पहले यह करें। नया पासवर्ड सहेजने के बाद बाकी पेज खुलते हैं।"],
        ["རང་གི་གསང་ཨང་འདེམས།", "ཐོག་མར་འདི་བྱོས། གསང་ཨང་གསར་པ་ཉར་རྗེས་ཤོག་ངོས་གཞན་ཁ་ཕྱེ།"],
      ),
      step(
        "[data-tour='settings-display']",
        ["Display", "Turn on High contrast for bright light, or Reduced motion to stop animations."],
        ["प्रदर्शन", "तेज़ रोशनी के लिए उच्च कंट्रास्ट, या एनिमेशन रोकने के लिए कम एनिमेशन चालू करें।"],
        ["མངོན་སྟོན།", "འོད་ཆེན་པོར་ཁྱད་པར་མཐོ་བ། འགུལ་སྐྱོད་འགོག་པར་འགུལ་སྐྱོད་ཉུང་བ་ཁ་ཕྱེ།"],
      ),
      step(
        "[data-tour='settings-language']",
        ["Language", "Choose English, Hindi or Bhoti for menus and buttons."],
        ["भाषा", "मेनू और बटन के लिए English, हिन्दी या བོད་ཡིག चुनें।"],
        ["སྐད་ཡིག", "དཀར་ཆག་དང་མཐེབ་ཀྱི་ཆེད་ English། हिन्दी། བོད་ཡིག་འདེམས།"],
      ),
      step(
        "[data-testid='watermark-always-on']",
        ["Privacy", "Videos always carry your name while you watch them."],
        ["गोपनीयता", "वीडियो देखते समय उन पर हमेशा आपका नाम रहता है।"],
        ["སྒེར་དོན།", "བརྙན་ཕབ་ལྟ་སྐབས་རྟག་ཏུ་ཁྱེད་ཀྱི་མིང་མངོན།"],
      ),
      step(
        "#change-password",
        ["Password", "Change your password here."],
        ["पासवर्ड", "अपना पासवर्ड यहाँ बदलें।"],
        ["གསང་ཨང་།", "གསང་ཨང་འདིར་བསྒྱུར།"],
      ),
      step(
        "[data-tour='settings-account']",
        ["Account", "See your role, replay the welcome tour, or sign out. Sign out on shared devices."],
        ["खाता", "अपनी भूमिका देखें, परिचय फिर देखें, या साइन आउट करें। साझा डिवाइस पर साइन आउट ज़रूर करें।"],
        ["རྩིས་ཐོ།", "འགན་ཁུར་ལྟ། ངོ་སྤྲོད་བསྐྱར་ལྟ། ཕྱིར་འཐོན། མཉམ་སྤྱོད་འཕྲུལ་ཆས་སྟེང་ཕྱིར་འཐོན་བྱོས།"],
      ),
    ],
  },
  {
    id: "menu",
    route: "/menu",
    steps: [
      title(
        ["Menu", "Every page you can open is listed here."],
        ["मेनू", "आप जो भी पेज खोल सकते हैं, सब यहाँ हैं।"],
        ["དཀར་ཆག", "ཁྱེད་ཀྱིས་ཁ་ཕྱེ་ཐུབ་པའི་ཤོག་ངོས་ཚང་མ་འདིར་ཡོད།"],
      ),
      step(
        "[data-tour='menu-list']",
        ["Choose a page", "Pages are grouped by heading. Choose one to open it."],
        ["पेज चुनें", "पेज शीर्षकों के नीचे समूहों में हैं। खोलने के लिए एक चुनें।"],
        ["ཤོག་ངོས་འདེམས།", "ཤོག་ངོས་རྣམས་ཁ་བྱང་ལྟར་བགོས་ཡོད། ཁ་ཕྱེ་བར་གཅིག་འདེམས།"],
      ),
    ],
  },
  // ---------------- The ASCEND workbook (spec 174) ----------------
  {
    id: "learn",
    route: "/programmes/learn",
    steps: [
      title(
        ["My learning", "Your activities are here, module by module. You can stop an activity and come back to it."],
        ["मेरा अधिगम", "आपकी गतिविधियाँ यहाँ मॉड्यूल के हिसाब से हैं। गतिविधि बीच में छोड़कर बाद में लौट सकते हैं।"],
        ["ངའི་སློབ་སྦྱོང་།", "ཁྱེད་ཀྱི་བྱེད་སྒོ་རྣམས་སློབ་ཚན་རེ་རེ་ལྟར་འདིར་ཡོད། མཚམས་བཞག་ནས་རྗེས་སུ་མུ་མཐུད་ཆོག"],
      ),
      step(
        "[data-module]",
        ["Each module", "The count shows how many required activities you have done. Choose the module name to see it on its own page."],
        ["हर मॉड्यूल", "गिनती बताती है कि आपने कितनी आवश्यक गतिविधियाँ पूरी कीं। मॉड्यूल का अलग पेज देखने के लिए उसका नाम चुनें।"],
        ["སློབ་ཚན་རེ་རེ།", "དགོས་ངེས་ཀྱི་བྱེད་སྒོ་ག་ཚོད་ཚར་བ་གྲངས་ཀས་སྟོན། སློབ་ཚན་གྱི་མིང་མནན་ནས་དེའི་ཤོག་ངོས་ལྟ།"],
      ),
      step(
        "[data-module] li",
        ["Each activity", "You see its state, whether it is required, and any due date. Choose its name to open it."],
        ["हर गतिविधि", "उसकी स्थिति, आवश्यक है या नहीं, और अंतिम तिथि दिखती है। खोलने के लिए नाम चुनें।"],
        ["བྱེད་སྒོ་རེ་རེ།", "གནས་སྟངས། དགོས་ངེས་ཡིན་མིན། དུས་ཚོད་མཇུག་བཅས་མངོན། ཁ་ཕྱེ་བར་མིང་མནན།"],
      ),
      step(
        "[data-tour='learn-next']",
        ["Do this next", "This button opens the activity to do now."],
        ["आगे यह करें", "यह बटन अभी करने वाली गतिविधि खोलता है।"],
        ["རྗེས་མར་འདི་བྱོས།", "མཐེབ་འདིས་ད་ལྟ་བྱེད་དགོས་པའི་བྱེད་སྒོ་ཁ་ཕྱེ།"],
      ),
      step(
        "[data-tour='learn-notes']",
        ["My notes", "Your private notes and saved copies are kept here. Only you can see them."],
        ["मेरे नोट", "आपके निजी नोट और सहेजी गई प्रतियाँ यहाँ रहती हैं। इन्हें केवल आप देख सकते हैं।"],
        ["ངའི་ཟིན་བྲིས།", "ཁྱེད་ཀྱི་སྒེར་གྱི་ཟིན་བྲིས་དང་ཉར་བའི་ངོ་བཤུས་འདིར་ཡོད། ཁྱེད་རང་གཅིག་པུས་མཐོང་ཐུབ།"],
      ),
    ],
  },
  {
    id: "learn-module",
    route: "/programmes/learn/[module]",
    steps: [
      title(
        ["One module", "This page shows one module and its activities."],
        ["एक मॉड्यूल", "इस पेज पर एक मॉड्यूल और उसकी गतिविधियाँ हैं।"],
        ["སློབ་ཚན་གཅིག", "ཤོག་ངོས་འདིར་སློབ་ཚན་གཅིག་དང་དེའི་བྱེད་སྒོ་ཡོད།"],
      ),
      step(
        "[data-tour='learn-outcomes']",
        ["Learning outcomes", "What this module sets out to help you do."],
        ["सीखने के परिणाम", "यह मॉड्यूल आपको क्या करने में मदद करना चाहता है।"],
        ["སློབ་སྦྱོང་གི་གྲུབ་འབྲས།", "སློབ་ཚན་འདིས་ཁྱེད་ལ་ཅི་ཞིག་བྱེད་ཐུབ་པར་རོགས་བྱེད་པ།"],
      ),
      step(
        "[data-module]",
        ["Activities", "They are grouped as before, in and after the session. Choose a name to open one."],
        ["गतिविधियाँ", "ये सत्र से पहले, सत्र में और सत्र के बाद के समूहों में हैं। खोलने के लिए नाम चुनें।"],
        ["བྱེད་སྒོ།", "འདུ་ཚོགས་ཀྱི་སྔོན། སྐབས། རྗེས་བཅས་སུ་དབྱེ་ཡོད། ཁ་ཕྱེ་བར་མིང་མནན།"],
      ),
      step(
        "[data-tour='learn-next']",
        ["Do this next", "This button opens the activity to do now."],
        ["आगे यह करें", "यह बटन अभी करने वाली गतिविधि खोलता है।"],
        ["རྗེས་མར་འདི་བྱོས།", "མཐེབ་འདིས་ད་ལྟ་བྱེད་དགོས་པའི་བྱེད་སྒོ་ཁ་ཕྱེ།"],
      ),
      step(
        "[data-tour='learn-back']",
        ["Back", "Return to all your modules."],
        ["वापस", "अपने सभी मॉड्यूल पर लौटें।"],
        ["ཕྱིར་ལོག", "ཁྱེད་ཀྱི་སློབ་ཚན་ཡོངས་ལ་ལོག"],
      ),
    ],
  },
  {
    id: "learn-activity",
    route: "/programmes/learn/[module]/[activity]",
    steps: [
      title(
        ["An activity", "The label beside the title shows where you stand."],
        ["एक गतिविधि", "शीर्षक के पास का लेबल बताता है कि आप कहाँ तक पहुँचे हैं।"],
        ["བྱེད་སྒོ་གཅིག", "ཁ་བྱང་འགྲམ་གྱི་རྟགས་ཀྱིས་ཁྱེད་གང་དུ་སླེབས་པ་སྟོན།"],
      ),
      step(
        "[data-tour='learn-start']",
        ["Start", "Press Start when you are ready. You can stop and come back at any time."],
        ["शुरू करें", "तैयार होने पर शुरू करें दबाएँ। आप कभी भी रुककर बाद में लौट सकते हैं।"],
        ["མགོ་རྩོམ།", "གྲ་སྒྲིག་ཡོད་ན་མགོ་རྩོམ། མནན། ནམ་ཡང་མཚམས་བཞག་ནས་ལོག་ཆོག"],
      ),
      step(
        "[data-part]",
        ["One part at a time", "This line shows which part you are on and how many there are."],
        ["एक बार में एक हिस्सा", "यह पंक्ति बताती है कि आप कौन-से हिस्से पर हैं और कुल कितने हैं।"],
        ["ཐེངས་རེར་ཆ་ཤས་རེ།", "ཐིག་འདིས་ཆ་ཤས་ཨང་དུ་པར་ཡོད་པ་དང་བསྡོམས་ག་ཚོད་ཡོད་པ་སྟོན།"],
      ),
      step(
        "[data-video]",
        ["Video", "Play it when you like. Where they are provided, you can turn on captions, open the transcript or read instead."],
        ["वीडियो", "जब चाहें चलाएँ। जहाँ उपलब्ध हों, कैप्शन चालू करें, लिखित पाठ खोलें या इसके बजाय पढ़ें।"],
        ["བརྙན་ཕབ།", "འདོད་དུས་གཏོང་། ཡོད་སར་འོག་ཡིག་ཕྱེ། ཡིག་བྲིས་ཚིག་ཡིག་ཁ་ཕྱེ། ཡང་ན་དེའི་ཚབ་ཏུ་ཀློག"],
      ),
      step(
        "[data-player] [data-private]",
        ["Private boxes", "Only you can see what you write here. GML staff have no screen, report or download that shows it."],
        ["निजी खाने", "यहाँ लिखा केवल आप देख सकते हैं। GML कर्मचारियों के पास इसे दिखाने वाली कोई स्क्रीन, रिपोर्ट या डाउनलोड नहीं है।"],
        ["སྒེར་གྱི་སྒྲོམ།", "འདིར་བྲིས་པ་ཁྱེད་རང་གཅིག་པུས་མཐོང་ཐུབ། GML ལས་བྱེད་པ་ལ་འདི་སྟོན་པའི་ངོས་དང་སྙན་ཐོ་དང་ཕབ་ལེན་གང་ཡང་མེད།"],
      ),
      step(
        "[data-check]",
        ["Check and submit", "Read your answers and the lines about who can read them. After you press Submit you can change them only if a reviewer asks for changes. This tour does not press it."],
        ["जाँचें और जमा करें", "अपने उत्तर पढ़ें, और यह भी कि उन्हें कौन पढ़ सकता है। जमा करें दबाने के बाद उत्तर तभी बदल सकते हैं जब समीक्षक बदलाव माँगे। यह टूर उसे नहीं दबाता।"],
        ["ཞིབ་བཤེར་དང་ཕུལ།", "ཁྱེད་ཀྱི་ལན་དང་སུས་ཀློག་ཐུབ་པའི་ཐིག་ཀློག ཕུལ། མནན་རྗེས་བསྐྱར་ཞིབ་པས་བཟོ་བཅོས་དགོས་ཞེས་བཤད་ན་མ་གཏོགས་ལན་བསྒྱུར་མི་ཐུབ། ཁྲིད་འདིས་དེ་མི་མནན།"],
      ),
      step(
        "[data-tour='learn-nav']",
        ["Move and leave", "Next and Back change the part. Save and leave keeps your place. The line above the buttons says whether your text is saved."],
        ["आगे-पीछे और बाहर", "आगे और पीछे से हिस्सा बदलता है। सहेजें और बाहर जाएँ से आपकी जगह बनी रहती है। बटनों के ऊपर की पंक्ति बताती है कि आपका लिखा सहेजा गया या नहीं।"],
        ["སྤོ་བ་དང་ཕྱིར་ཐོན།", "རྗེས་མ། དང་ཕྱིར། གྱིས་ཆ་ཤས་བརྗེ། ཉར་ཚགས་བྱས་ཏེ་ཕྱིར་ཐོན། གྱིས་ཁྱེད་ཀྱི་གནས་ཉར། མཐེབ་སྟེང་གི་ཐིག་གིས་ཡི་གེ་ཉར་ཟིན་མིན་སྟོན།"],
      ),
    ],
  },
  {
    id: "learn-notes",
    route: "/programmes/notes",
    steps: [
      title(
        ["My notes", "Your private notes, each beside its question. Only you can see them."],
        ["मेरे नोट", "आपके निजी नोट, हर एक अपने प्रश्न के साथ। इन्हें केवल आप देख सकते हैं।"],
        ["ངའི་ཟིན་བྲིས།", "ཁྱེད་ཀྱི་སྒེར་གྱི་ཟིན་བྲིས་རེ་རེ་རང་གི་དྲི་བ་དང་མཉམ་དུ། ཁྱེད་རང་གཅིག་པུས་མཐོང་ཐུབ།"],
      ),
      step(
        "[data-tour='notes-module']",
        ["By module", "Notes are grouped by module, then by activity."],
        ["मॉड्यूल के हिसाब से", "नोट पहले मॉड्यूल, फिर गतिविधि के हिसाब से रखे हैं।"],
        ["སློབ་ཚན་ལྟར།", "ཟིན་བྲིས་རྣམས་སློབ་ཚན་དང་དེ་ནས་བྱེད་སྒོ་ལྟར་བགོས་ཡོད།"],
      ),
      step(
        "[data-tour='notes-module'] textarea",
        ["Change a note", "Type to change it. It saves as you write."],
        ["नोट बदलें", "बदलने के लिए लिखें। लिखते-लिखते सहेजा जाता है।"],
        ["ཟིན་བྲིས་བསྒྱུར།", "བསྒྱུར་བར་འབྲི། འབྲི་བཞིན་དུ་ཉར་འགྲོ"],
      ),
      step(
        "[data-tour='notes-open']",
        ["Open the activity", "Go back to the activity a note came from."],
        ["गतिविधि खोलें", "उस गतिविधि पर लौटें जहाँ से नोट आया है।"],
        ["ལས་འགུལ་ཁ་ཕྱེ།", "ཟིན་བྲིས་གང་ནས་བྱུང་བའི་བྱེད་སྒོར་ལོག"],
      ),
      step(
        "[data-tour='notes-copies']",
        ["Saved copies", "Text that did not become your answer is kept here. Delete asks you to confirm first."],
        ["सहेजी गई प्रतियाँ", "जो लिखा आपका उत्तर नहीं बना, वह यहाँ रखा जाता है। हटाएँ दबाने पर पहले पुष्टि माँगी जाती है।"],
        ["ཉར་བའི་ངོ་བཤུས།", "ཁྱེད་ཀྱི་ལན་དུ་མ་གྱུར་པའི་ཡི་གེ་འདིར་ཉར། སུབ། མནན་ན་སྔོན་ལ་གཏན་འཁེལ་དྲི།"],
      ),
    ],
  },
];
