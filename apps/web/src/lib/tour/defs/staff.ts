import type { RoleName } from "@gml/shared/auth/roles";
import type { TourDef } from "../types";

// Page tours for approvals, attendance, mentorship, observation, progress, programme records,
// My teaching and training. hi and bo are drafts for native review.

const ADMINS: readonly RoleName[] = ["programme_admin", "super_admin"];
const STAFF: readonly RoleName[] = ["teacher", "observer", "mentor", ...ADMINS];
const NOT_TEACHER: readonly RoleName[] = ["observer", "mentor", ...ADMINS];
const TEACHER: readonly RoleName[] = ["teacher"];
const TEACHER_OR_ADMIN: readonly RoleName[] = ["teacher", ...ADMINS];

export const STAFF_TOURS: readonly TourDef[] = [
  // ---------------- Approvals ----------------
  {
    id: "staff-approvals",
    route: "/approvals",
    steps: [
      {
        target: "h1",
        en: ["Approvals", "Work that people have sent for a decision is listed here. You only see the requests you are allowed to decide."],
        hi: ["स्वीकृतियाँ", "लोगों द्वारा फ़ैसले के लिए भेजा गया काम यहाँ सूची में है। आपको केवल वही अनुरोध दिखते हैं जिन पर आप फ़ैसला ले सकते हैं।"],
        bo: ["ཆོག་མཆན།", "ཐག་གཅོད་ཆེད་ཕུལ་བའི་ལས་ཀ་འདིར་ཡོད། ཁྱེད་ཀྱིས་ཐག་གཅོད་ཆོག་པའི་རེ་ཞུ་ཁོ་ན་མཐོང་།"],
      },
      {
        target: "[data-tour='approvals-status']",
        en: ["Choose a status", "Pending shows what still needs a decision. Approved, Changes requested and Rejected let you look back."],
        hi: ["स्थिति चुनें", "लंबित में वे अनुरोध हैं जिन पर फ़ैसला बाकी है। स्वीकृत, बदलाव माँगे गए और अस्वीकृत से पुराने देखें।"],
        bo: ["གནས་སྟངས་འདེམས།", "སྒུག་བཞིན། ནང་ཐག་མ་ཆོད་པའི་རེ་ཞུ་ཡོད། ཆོག་མཆན་ཐོབ་ཟིན། བཟོ་བཅོས་དགོས། ཆོག་མཆན་མ་ཐོབ། བཅས་ཀྱིས་སྔོན་མ་ལྟ་ཐུབ།"],
      },
      {
        target: "[data-tour='approvals-types']",
        en: ["Narrow by type", "When there is more than one kind of request, pick one to see only those."],
        hi: ["प्रकार चुनें", "जब कई तरह के अनुरोध हों, तो कोई एक प्रकार चुनकर केवल वही देखें।"],
        bo: ["རིགས་འདེམས།", "རེ་ཞུའི་རིགས་མང་པོ་ཡོད་ན། གཅིག་འདེམས་ནས་དེ་ཁོ་ན་ལྟ།"],
      },
      {
        target: "[data-testid='approval-entry']",
        en: ["One request", "Each card shows what was sent and by whom. Open request shows its full history. Open the record shows the work itself."],
        hi: ["एक अनुरोध", "हर कार्ड बताता है कि क्या भेजा गया और किसने भेजा। अनुरोध खोलें से पूरा इतिहास और रिकॉर्ड खोलें से काम देखें।"],
        bo: ["རེ་ཞུ་གཅིག", "ཤོག་བྱང་རེ་རེས་ཅི་ཞིག་དང་སུས་ཕུལ་བ་སྟོན། རེ་ཞུ་ཁ་ཕྱེ། ཡིས་ལོ་རྒྱུས་ཆ་ཚང་དང་། ཡིག་ཐོ་ཁ་ཕྱེ། ཡིས་ལས་ཀ་དེ་ལྟ།"],
      },
      {
        target: "[data-tour='approvals-decide']",
        en: ["Your decision", "Choose Approve, Request changes or Reject. To ask for changes or reject, write a comment first; the sender reads it. A decision is final."],
        hi: ["आपका फ़ैसला", "स्वीकृत करें, बदलाव माँगें या अस्वीकृत करें चुनें। बदलाव या अस्वीकृति के लिए पहले टिप्पणी लिखें; भेजने वाला उसे पढ़ता है। फ़ैसला अंतिम होता है।"],
        bo: ["ཁྱེད་ཀྱི་ཐག་གཅོད།", "ཆོག་མཆན་སྤྲོད། བཟོ་བཅོས་རེ་ཞུ། ཆོག་མཆན་མི་སྤྲོད། གང་རུང་འདེམས། བཟོ་བཅོས་རེ་བའམ་མི་སྤྲོད་ན་སྔོན་ལ་བསམ་འཆར་འབྲི། ཕུལ་མཁན་གྱིས་ཀློག ཐག་གཅོད་ནི་མཐའ་མ་ཡིན།"],
      },
      {
        target: "[data-tour='approvals-decide']",
        roles: ADMINS,
        en: ["Account requests", "Approving an account request creates a new sign-in and shows its first password only once. Note it down before you leave the page."],
        hi: ["खाते के अनुरोध", "खाते का अनुरोध स्वीकृत करने पर नया लॉगिन बनता है और पहला पासवर्ड केवल एक बार दिखता है। पृष्ठ छोड़ने से पहले उसे लिख लें।"],
        bo: ["རྩིས་ཁྲའི་རེ་ཞུ།", "རྩིས་ཁྲའི་རེ་ཞུ་ལ་ཆོག་མཆན་སྤྲད་ན་ནང་འཛུལ་གསར་པ་བཟོ་ཞིང་གསང་ཨང་དང་པོ་ཐེངས་གཅིག་ལས་མི་སྟོན། ཤོག་ངོས་ལས་མ་ཐོན་གོང་འབྲི་འཇོག་གནང་།"],
      },
    ],
  },
  {
    id: "staff-approval-detail",
    route: "/approvals/[id]",
    steps: [
      {
        target: "[data-testid='approval-status']",
        en: ["Where it stands", "This shows whether the request is pending, approved, sent back for changes or rejected."],
        hi: ["अभी की स्थिति", "यह बताता है कि अनुरोध लंबित है, स्वीकृत है, बदलाव के लिए लौटाया गया है या अस्वीकृत है।"],
        bo: ["ད་ལྟའི་གནས་སྟངས།", "རེ་ཞུ་སྒུག་བཞིན་དང་། ཆོག་མཆན་ཐོབ་པ། བཟོ་བཅོས་དགོས་པ། ཆོག་མཆན་མ་ཐོབ་པ་གང་ཡིན་སྟོན།"],
      },
      {
        target: "#approval-request",
        en: ["The request", "What was sent, and who sent it."],
        hi: ["अनुरोध", "क्या भेजा गया और किसने भेजा।"],
        bo: ["རེ་ཞུ།", "ཅི་ཞིག་ཕུལ་བ་དང་སུས་ཕུལ་བ།"],
      },
      {
        target: "#approval-decision",
        en: ["Decision", "If it is still pending and you may decide it, choose here. A decision is final. You cannot decide your own request."],
        hi: ["निर्णय", "अगर अनुरोध लंबित है और आप फ़ैसला ले सकते हैं, तो यहाँ चुनें। फ़ैसला अंतिम होता है। अपने अनुरोध पर आप फ़ैसला नहीं ले सकते।"],
        bo: ["ཐག་གཅོད།", "སྒུག་བཞིན་ཡིན་ཞིང་ཁྱེད་ཀྱིས་ཐག་གཅོད་ཆོག་ན་འདིར་འདེམས། ཐག་གཅོད་ནི་མཐའ་མ་ཡིན། རང་གི་རེ་ཞུ་ལ་ཐག་གཅོད་མི་ཆོག"],
      },
      {
        target: "#approval-history",
        en: ["History", "Every time it was sent, oldest first, with the comments that came back."],
        hi: ["इतिहास", "हर बार जब इसे भेजा गया, सबसे पुराना पहले, लौटी टिप्पणियों के साथ।"],
        bo: ["ལོ་རྒྱུས།", "ཕུལ་བའི་ཐེངས་རེ་རེ། རྙིང་ཤོས་སྔོན་དུ། ཕྱིར་འབྱོར་བའི་བསམ་འཆར་དང་བཅས།"],
      },
    ],
  },

  // ---------------- Attendance ----------------
  {
    id: "staff-attendance",
    route: "/attendance",
    roles: ADMINS,
    steps: [
      {
        target: "h1",
        en: ["RTT attendance", "Pick an RTT session here to record or correct who attended."],
        hi: ["RTT उपस्थिति", "कौन आया, यह दर्ज या ठीक करने के लिए यहाँ से कोई RTT सत्र चुनें।"],
        bo: ["RTT ཚོགས་འཛུལ།", "སུ་འབྱོར་བ་ཐོ་འགོད་དང་ཞུ་དག་བྱེད་པར་འདི་ནས་ RTT དུས་ཚོད་ཅིག་འདེམས།"],
      },
      {
        target: "[data-tour='attendance-filter']",
        en: ["Find a session", "Choose a subject or a date and press Show. Clear brings back the full list."],
        hi: ["सत्र खोजें", "विषय या तारीख़ चुनें और दिखाएँ दबाएँ। साफ़ करें से पूरी सूची लौट आती है।"],
        bo: ["དུས་ཚོད་འཚོལ།", "སློབ་ཚན་ནམ་ཟླ་ཚེས་འདེམས་ནས་སྟོན། མནན། གཙང་སེལ། གྱིས་ཐོ་ཆ་ཚང་ཕྱིར་སྟོན།"],
      },
      {
        target: "[data-tour='attendance-list']",
        en: ["Sessions", "Each card shows how many people have been marked. Tap a session to open its attendance."],
        hi: ["सत्र", "हर कार्ड बताता है कि कितने लोगों की उपस्थिति दर्ज हुई है। खोलने के लिए सत्र दबाएँ।"],
        bo: ["དུས་ཚོད།", "ཤོག་བྱང་རེ་རེས་མི་ག་ཚོད་ལ་རྟགས་བརྒྱབ་ཡོད་སྟོན། ཚོགས་འཛུལ་ཁ་ཕྱེ་བར་དུས་ཚོད་དེར་མནན།"],
      },
    ],
  },
  {
    id: "staff-attendance-session",
    route: "/attendance/[rttSessionId]",
    steps: [
      {
        target: "[data-testid='attendance-tally']",
        en: ["Running count", "How many are present, late, absent, excused and not yet marked."],
        hi: ["गिनती", "कितने उपस्थित, देर से, अनुपस्थित, छूट प्राप्त हैं और कितनों का निशान बाकी है।"],
        bo: ["གྲངས་རྩིས།", "ཚོགས་འཛུལ་བྱས། འབྱོར་འགྱངས། ཚོགས་འཛུལ་མ་བྱས། དགོངས་ཡང་ཐོབ། རྟགས་མ་བརྒྱབ་པ་བཅས་ག་ཚོད་ཡིན་སྟོན།"],
      },
      {
        target: "[data-tour='attendance-roster']",
        roles: ADMINS,
        en: ["Mark each person", "Choose Present, Late, Absent or Excused for each name. Some online sessions also ask for the minutes attended."],
        hi: ["हर व्यक्ति को चिह्नित करें", "हर नाम के लिए उपस्थित, देर से, अनुपस्थित या छूट प्राप्त चुनें। कुछ ऑनलाइन सत्रों में उपस्थित मिनट भी पूछे जाते हैं।"],
        bo: ["མི་རེ་རེར་རྟགས་རྒྱག", "མིང་རེ་རེར་ཚོགས་འཛུལ་བྱས། འབྱོར་འགྱངས། ཚོགས་འཛུལ་མ་བྱས། དགོངས་ཡང་ཐོབ། གང་རུང་འདེམས། དྲ་ཐོག་དུས་ཚོད་ཁ་ཤས་ལ་ཞུགས་པའི་སྐར་མའང་དགོས།"],
      },
      {
        target: "[data-tour='attendance-roster']",
        roles: ["member", "teacher", "mentor", "observer"],
        en: ["The list", "Each name with the mark recorded for it. You can read it but not change it."],
        hi: ["सूची", "हर नाम के साथ उसका दर्ज निशान। आप इसे पढ़ सकते हैं, बदल नहीं सकते।"],
        bo: ["མིང་ཐོ།", "མིང་རེ་རེ་དང་དེའི་ཚོགས་འཛུལ་རྟགས། ཁྱེད་ཀྱིས་ཀློག་ཆོག་ཀྱང་བསྒྱུར་མི་ཆོག"],
      },
      {
        target: "[data-tour='attendance-save']",
        roles: ADMINS,
        en: ["Save your work", "Save attendance keeps your choices. Mark all present also saves, and marks everyone still unmarked as present. You can correct marks later."],
        hi: ["काम सहेजें", "उपस्थिति सहेजें आपके चुनाव रखता है। सभी को उपस्थित चिह्नित करें भी सहेजता है और बाकी सबको उपस्थित कर देता है। निशान बाद में ठीक किए जा सकते हैं।"],
        bo: ["ཉར་ཚགས་གནང་།", "ཚོགས་འཛུལ་ཉར་ཚགས། ཀྱིས་ཁྱེད་ཀྱི་འདེམས་པ་ཉར། ཚང་མ་ཚོགས་འཛུལ་བྱས་པར་རྟགས་འགོད། ཀྱིས་ཉར་ཚགས་བྱས་ཏེ་རྟགས་མེད་པ་ཚང་མ་ཚོགས་འཛུལ་དུ་འགོད། རྗེས་སུ་ཞུ་དག་ཆོག"],
      },
    ],
  },

  // ---------------- Mentorship ----------------
  {
    id: "staff-pairings",
    route: "/mentorship",
    roles: STAFF,
    steps: [
      {
        target: "h1",
        roles: ["teacher", "mentor", ...ADMINS],
        en: ["Pairings", "A pairing links one mentor with one teacher. Open a pairing to see its meetings, videos and commitments."],
        hi: ["जोड़ियाँ", "एक जोड़ी में एक मेंटर और एक शिक्षक होते हैं। बैठकें, वीडियो और प्रतिबद्धताएँ देखने के लिए जोड़ी खोलें।"],
        bo: ["ཟུང་འབྲེལ།", "ཟུང་འབྲེལ་གཅིག་ནང་ལམ་སྟོན་པ་གཅིག་དང་དགེ་རྒན་གཅིག་ཡོད། ཚོགས་འདུ་དང་བརྙན་ཕབ། ཁས་ལེན་ལྟ་བར་ཁ་ཕྱེ།"],
      },
      {
        target: "h1",
        roles: ["observer"],
        en: ["Pairings", "Pairings are shown to mentors, their teachers and administrators, so this list is empty for observers."],
        hi: ["जोड़ियाँ", "जोड़ियाँ मेंटर, उनके शिक्षकों और व्यवस्थापकों को दिखती हैं, इसलिए अवलोकनकर्ता के लिए यह सूची खाली रहती है।"],
        bo: ["ཟུང་འབྲེལ།", "ཟུང་འབྲེལ་ནི་ལམ་སྟོན་པ་དང་ཁོང་གི་དགེ་རྒན། འགན་འཛིན་པ་བཅས་ལ་སྟོན། དེས་ན་བལྟ་ཞིབ་མཁན་ལ་ཐོ་འདི་སྟོང་པ་ཡིན།"],
      },
      {
        target: "[data-tour='pairings-filter']",
        roles: ["teacher", "mentor", ...ADMINS],
        en: ["Filter by status", "Choose a status to shorten the list. The number beside each one is how many there are."],
        hi: ["स्थिति से छाँटें", "सूची छोटी करने के लिए कोई स्थिति चुनें। साथ की संख्या बताती है कि कितनी जोड़ियाँ हैं।"],
        bo: ["གནས་སྟངས་ཐོག་འདེམས།", "ཐོ་ཐུང་དུ་གཏོང་བར་གནས་སྟངས་ཅིག་འདེམས། མཉམ་གྱི་ཨང་གྲངས་ཀྱིས་ག་ཚོད་ཡོད་སྟོན།"],
      },
      {
        target: "[data-tour='pairings-list']",
        roles: ["teacher", "mentor", ...ADMINS],
        en: ["Pairing cards", "Each card shows the two people, the status, the quarter (Q1 to Q4) and the meetings so far. Tap one to open it."],
        hi: ["जोड़ी के कार्ड", "हर कार्ड में दोनों लोग, स्थिति, तिमाही (Q1 से Q4) और अब तक की बैठकें हैं। खोलने के लिए दबाएँ।"],
        bo: ["ཟུང་འབྲེལ་གྱི་ཤོག་བྱང་།", "ཤོག་བྱང་རེ་རེར་མི་གཉིས། གནས་སྟངས། དུས་ཚིགས། (Q1 ནས Q4) དང་ཚོགས་འདུའི་གྲངས་ཡོད། ཁ་ཕྱེ་བར་མནན།"],
      },
      {
        target: "[data-tour='pairings-attention']",
        roles: ["mentor"],
        en: ["Mentees needing attention", "Opens a short list of your mentees who may need a word from you."],
        hi: ["ध्यान देने योग्य मेंटी", "इससे उन मेंटी की छोटी सूची खुलती है जिनसे आपको बात करनी पड़ सकती है।"],
        bo: ["དོ་སྣང་དགོས་པའི་སློབ་མ།", "ཁྱེད་ཀྱིས་གླེང་དགོས་སྲིད་པའི་ལམ་སྟོན་མིའི་ཐོ་ཐུང་ངུ་ཁ་ཕྱེ།"],
      },
    ],
  },
  {
    id: "staff-mentee-attention",
    route: "/mentorship/attention",
    roles: ["mentor"],
    steps: [
      {
        target: "h1",
        en: ["Who may need a word", "Your active mentees, with those who most need you first."],
        hi: ["किससे बात ज़रूरी है", "आपके सक्रिय मेंटी, जिन्हें आपकी सबसे ज़्यादा ज़रूरत है वे पहले।"],
        bo: ["སུ་ལ་གླེང་དགོས།", "ཁྱེད་ཀྱི་ལས་ཀ་བྱེད་པའི་ལམ་སྟོན་མི། རོགས་རམ་དགོས་ཤོས་སྔོན་དུ།"],
      },
      {
        target: "[data-attention]",
        en: ["What the labels mean", "Not started, Nothing for 30 days and No login yet show why someone is on top. You also see lessons done. No marks or scores are shown."],
        hi: ["लेबल का अर्थ", "शुरू नहीं किया, 30 दिनों से कुछ नहीं और अभी लॉगिन नहीं बताते हैं कि कोई ऊपर क्यों है। पूरे किए पाठ भी दिखते हैं। कोई अंक नहीं दिखाए जाते।"],
        bo: ["རྟགས་བྱང་གི་དོན།", "མ་འགོ་བཙུགས། ཉིན་ ༣༠ རིང་ཅི་ཡང་མེད། ད་དུང་ནང་འཛུལ་མེད། བཅས་ཀྱིས་སྔོན་དུ་ཡོད་པའི་རྒྱུ་མཚན་སྟོན། ཚར་བའི་སློབ་ཚན་ཡང་མཐོང་། ཐོབ་སྐར་མི་སྟོན།"],
      },
    ],
  },
  {
    id: "staff-pairing",
    route: "/mentorship/[pairingId]",
    roles: ["teacher", "mentor", ...ADMINS],
    steps: [
      {
        target: "[data-tour='pairing-log']",
        roles: ["mentor", ...ADMINS],
        en: ["Log a meeting", "+ Log meeting records a meeting that happened or is planned."],
        hi: ["बैठक दर्ज करें", "+ बैठक दर्ज करें से हुई या तय बैठक लिखें।"],
        bo: ["ཚོགས་འདུ་ཐོ་འགོད།", "+ ཚོགས་འདུ་ཐོ་འགོད། ཀྱིས་བྱུང་ཟིན་པའམ་འཆར་ཡོད་པའི་ཚོགས་འདུ་འགོད།"],
      },
      {
        target: "[data-tour='pairing-complete']",
        roles: ADMINS,
        en: ["Complete pairing", "This closes the pairing for good. Nothing can be added afterwards, and it does not ask you a second time."],
        hi: ["जोड़ी पूर्ण करें", "इससे जोड़ी हमेशा के लिए बंद हो जाती है। बाद में कुछ नहीं जोड़ा जा सकता, और यह दोबारा नहीं पूछता।"],
        bo: ["ཟུང་འབྲེལ་ལེགས་གྲུབ།", "འདིས་ཟུང་འབྲེལ་གཏན་དུ་ཁ་རྒྱག རྗེས་སུ་ཅི་ཡང་སྣོན་མི་ཐུབ། ཡང་བསྐྱར་དྲི་བ་མི་འདྲི།"],
      },
      {
        target: "[data-testid='quarter-strip']",
        en: ["Four quarters", "Each quarter shows Closed, In progress or Upcoming. The buttons under a quarter open its feedback form or what was sent."],
        hi: ["चार तिमाहियाँ", "हर तिमाही बंद, जारी या आगामी दिखाती है। नीचे के बटन से फ़ीडबैक फॉर्म या जमा किए उत्तर खुलते हैं।"],
        bo: ["དུས་ཚིགས་བཞི།", "དུས་ཚིགས་རེ་རེར་ཁ་བརྒྱབ་ཟིན། འཕྲོ་མུ་ཡོད། ཡོང་རྒྱུ། བཅས་སྟོན། འོག་གི་མཐེབ་གནོན་གྱིས་བསམ་འཆར་ཤོག་བྱང་ངམ་ཕུལ་བའི་ལན་ཁ་ཕྱེ།"],
      },
      {
        target: "[data-tour='pairing-meetings']",
        roles: TEACHER,
        en: ["Your meetings", "Meetings with your mentor are listed here, with any recordings."],
        hi: ["आपकी बैठकें", "आपके मेंटर के साथ बैठकें और उनकी रिकॉर्डिंग यहाँ हैं।"],
        bo: ["ཁྱེད་ཀྱི་ཚོགས་འདུ།", "ཁྱེད་ཀྱི་ལམ་སྟོན་པ་དང་མཉམ་གྱི་ཚོགས་འདུ་དང་ཕབ་ཟིན་པའི་བརྙན་འདིར་ཡོད།"],
      },
      {
        target: "[data-tour='pairing-meetings']",
        roles: ["mentor", ...ADMINS],
        en: ["Meetings", "Mark a meeting held or missed, or attach a recording. Cancel meeting and Remove ask you to confirm and cannot be undone."],
        hi: ["बैठकें", "बैठक को हुई या छूटी दर्ज करें, या रिकॉर्डिंग जोड़ें। बैठक रद्द करें और हटाएँ पुष्टि माँगते हैं और वापस नहीं हो सकते।"],
        bo: ["ཚོགས་འདུ།", "ཚོགས་འདུ་བྱུང་བའམ་བོར་བ་འགོད་དམ། ཕབ་ཟིན་པའི་བརྙན་སྦྲགས། ཚོགས་འདུ་ཕྱིར་འཐེན། དང་འདོར། གྱིས་གཏན་འཁེལ་དགོས་ཤིང་ཕྱིར་སློག་མི་ཐུབ།"],
      },
      {
        target: "[data-testid='quarterly-videos']",
        en: ["Quarterly videos", "One lesson video at the start (Q1) and one at the end (Q4) for the teacher. Upload here; Q4 opens in the fourth quarter."],
        hi: ["तिमाही वीडियो", "शिक्षक के पाठ का एक वीडियो शुरू में (Q1) और एक अंत में (Q4)। यहीं अपलोड करें; Q4 चौथी तिमाही में खुलता है।"],
        bo: ["དུས་ཚིགས་ཀྱི་བརྙན་ཕབ།", "དགེ་རྒན་གྱི་སློབ་ཁྲིད་བརྙན་ཕབ། འགོ་ལ་གཅིག (Q1) མཇུག་ལ་གཅིག (Q4)། འདི་ནས་སྤེལ། Q4 དུས་ཚིགས་བཞི་པར་ཁ་ཕྱེ།"],
      },
      {
        target: "[data-tour='pairing-commitments']",
        en: ["Commitments", "Agreed next steps. While the pairing is open, add one with who does it and a due date, and tick it when done."],
        hi: ["प्रतिबद्धताएँ", "तय किए गए अगले कदम। जोड़ी खुली रहते कोई कदम जोड़ें, कौन करेगा और कब तक लिखें, और पूरा होने पर निशान लगाएँ।"],
        bo: ["ཁས་ལེན།", "གྲོས་མཐུན་བྱུང་བའི་རྗེས་ཀྱི་ལས་དོན། ཟུང་འབྲེལ་ཁ་ཕྱེ་བའི་སྐབས་སུ་སུས་བྱེད་དང་དུས་ཚོད་བཅས་སྣོན། ཚར་ན་རྟགས་རྒྱག"],
      },
    ],
  },
  {
    id: "staff-pairing-responses",
    route: "/mentorship/[pairingId]/responses",
    roles: ["teacher", "mentor", ...ADMINS],
    steps: [
      {
        target: "h1",
        roles: TEACHER,
        en: ["Your feedback", "The feedback forms you have sent for this pairing. They can only be read here."],
        hi: ["आपका फ़ीडबैक", "इस जोड़ी के लिए आपके भेजे फ़ीडबैक फॉर्म। इन्हें यहाँ केवल पढ़ा जा सकता है।"],
        bo: ["ཁྱེད་ཀྱི་བསམ་འཆར།", "ཟུང་འབྲེལ་འདིའི་ཆེད་དུ་ཁྱེད་ཀྱིས་ཕུལ་བའི་ཤོག་བྱང་། འདིར་ཀློག་ཁོ་ན།"],
      },
      {
        target: "h1",
        roles: ["mentor", ...ADMINS],
        en: ["Submitted feedback", "The feedback forms sent for this pairing, newest first. They can only be read here."],
        hi: ["जमा किया गया फ़ीडबैक", "इस जोड़ी के लिए भेजे गए फ़ीडबैक फॉर्म, सबसे नया पहले। इन्हें यहाँ केवल पढ़ा जा सकता है।"],
        bo: ["ཕུལ་ཟིན་པའི་བསམ་འཆར།", "ཟུང་འབྲེལ་འདིའི་ཆེད་དུ་ཕུལ་བའི་ཤོག་བྱང་། གསར་ཤོས་སྔོན་ལ། འདིར་ཀློག་ཁོ་ན།"],
      },
      {
        target: "[data-testid='response']",
        en: ["One form", "Each card shows which form it was, who filled it in, when, and the answers."],
        hi: ["एक फॉर्म", "हर कार्ड बताता है कि कौन-सा फॉर्म था, किसने भरा, कब, और क्या उत्तर दिए।"],
        bo: ["ཤོག་བྱང་གཅིག", "ཤོག་བྱང་རེ་རེས་རིགས་གང་། སུས་བཀང་། ནམ་བཀང་། ལན་གང་ཡིན་སྟོན།"],
      },
    ],
  },

  // ---------------- Observation ----------------
  {
    id: "staff-observations",
    route: "/observation",
    roles: STAFF,
    steps: [
      {
        target: "h1",
        en: ["Observation cycles", "A cycle is one observed lesson: a form before it, the observation, and a form after. You see the cycles that involve you; administrators see all."],
        hi: ["अवलोकन चक्र", "एक चक्र यानी एक देखा गया पाठ: पहले एक फॉर्म, फिर अवलोकन, बाद में एक फॉर्म। आपको अपने से जुड़े चक्र दिखते हैं; व्यवस्थापक को सब।"],
        bo: ["བལྟ་ཞིབ་སྐོར།", "སྐོར་གཅིག་ནི་བལྟ་ཞིབ་བྱས་པའི་སློབ་ཁྲིད་གཅིག་ཡིན། སྔོན་གྱི་ཤོག་བྱང་། བལྟ་ཞིབ། རྗེས་ཀྱི་ཤོག་བྱང་། ཁྱེད་དང་འབྲེལ་བ་མཐོང་། འགན་འཛིན་པས་ཚང་མ་མཐོང་།"],
      },
      {
        target: "[data-tour='observation-nominate']",
        roles: ADMINS,
        en: ["Start a cycle", "Nominate cycle opens a short form to choose the teacher, the observer and the date."],
        hi: ["चक्र शुरू करें", "चक्र नामांकित करें से छोटा फॉर्म खुलता है जिसमें शिक्षक, अवलोकनकर्ता और तारीख़ चुनें।"],
        bo: ["སྐོར་འགོ་འཛུགས།", "བལྟ་ཞིབ་སྐོར་འོས་བསྡུ། ཡིས་དགེ་རྒན། བལྟ་ཞིབ་མཁན། ཟླ་ཚེས་འདེམས་པའི་ཤོག་བྱང་ཁ་ཕྱེ།"],
      },
      {
        target: "[data-tour='observation-filters']",
        en: ["Filter the list", "The first group filters by stage, from Nominated to Complete. The second by kind: Baseline, Developmental or Evaluative."],
        hi: ["सूची छाँटें", "पहला समूह चरण से छाँटता है, नामांकित से पूर्ण तक। दूसरा प्रकार से: आधार रेखा, विकासात्मक या मूल्यांकनात्मक।"],
        bo: ["ཐོ་འདེམས་སྒྲུག", "ཚོ་དང་པོས་རིམ་པ་ཐོག་འདེམས། འོས་བསྡུ་བྱས་ཟིན། ནས་ལེགས་གྲུབ། བར། ཚོ་གཉིས་པས་རིགས་ཐོག་འདེམས།"],
      },
      {
        target: "[data-tour='observation-table']",
        en: ["The cycles", "Each row shows the teacher, subject, kind, stage, date and video. Tap the cycle code to open it."],
        hi: ["चक्रों की सूची", "हर पंक्ति में शिक्षक, विषय, प्रकार, चरण, तारीख़ और वीडियो है। खोलने के लिए चक्र का कोड दबाएँ।"],
        bo: ["སྐོར་གྱི་ཐོ།", "ཕྲེང་རེ་རེར་དགེ་རྒན། སློབ་ཚན། རིགས། རིམ་པ། ཟླ་ཚེས། བརྙན་ཕབ་ཡོད། ཁ་ཕྱེ་བར་སྐོར་གྱི་ཨང་རྟགས་མནན།"],
      },
    ],
  },
  {
    id: "staff-observation-new",
    route: "/observation/new",
    roles: ADMINS,
    steps: [
      {
        target: "[data-tour='nominate-teacher']",
        en: ["The teacher", "Choose the teacher whose lesson will be observed."],
        hi: ["शिक्षक", "वह शिक्षक चुनें जिसके पाठ का अवलोकन होगा।"],
        bo: ["དགེ་རྒན།", "སློབ་ཁྲིད་ལ་བལྟ་ཞིབ་བྱ་རྒྱུའི་དགེ་རྒན་འདེམས།"],
      },
      {
        target: "[data-tour='nominate-observer']",
        en: ["The observer", "Choose who will watch the lesson and write it up."],
        hi: ["अवलोकनकर्ता", "वह व्यक्ति चुनें जो पाठ देखेगा और लिखेगा।"],
        bo: ["བལྟ་ཞིབ་མཁན།", "སློབ་ཁྲིད་ལྟ་ཞིང་ཟིན་བྲིས་འབྲི་མཁན་འདེམས།"],
      },
      {
        target: "[data-tour='nominate-kind']",
        en: ["Kind and date", "Pick Baseline, Developmental or Evaluative, and the date of the observation."],
        hi: ["प्रकार और तारीख़", "आधार रेखा, विकासात्मक या मूल्यांकनात्मक चुनें, और अवलोकन की तारीख़।"],
        bo: ["རིགས་དང་ཟླ་ཚེས།", "རིགས་དང་བལྟ་ཞིབ་ཀྱི་ཟླ་ཚེས་འདེམས།"],
      },
      {
        target: "[data-tour='nominate-topic']",
        en: ["Subject and topic", "These two are optional."],
        hi: ["विषय और प्रकरण", "ये दोनों वैकल्पिक हैं।"],
        bo: ["སློབ་ཚན་དང་བརྗོད་གཞི།", "འདི་གཉིས་གདམ་ཀ་ཡིན།"],
      },
      {
        target: "[data-tour='nominate-submit']",
        en: ["Nominate cycle", "Saving gives the cycle a code. The observer, the teacher and the teacher's mentor can then see it."],
        hi: ["चक्र नामांकित करें", "सहेजने पर चक्र को कोड मिलता है। फिर अवलोकनकर्ता, शिक्षक और उनके मेंटर इसे देख सकते हैं।"],
        bo: ["བལྟ་ཞིབ་སྐོར་འོས་བསྡུ།", "ཉར་ཚགས་བྱས་ན་སྐོར་ལ་ཨང་རྟགས་ཐོབ། དེ་རྗེས་བལྟ་ཞིབ་མཁན། དགེ་རྒན། དགེ་རྒན་གྱི་ལམ་སྟོན་པས་མཐོང་ཐུབ།"],
      },
    ],
  },
  {
    id: "staff-observation-cycle",
    route: "/observation/[cycleId]",
    roles: STAFF,
    steps: [
      {
        target: "[data-tour='cycle-steps']",
        en: ["Where this cycle is", "The five stages of the cycle. A tick marks a finished stage."],
        hi: ["चक्र कहाँ पहुँचा", "चक्र के पाँच चरण। पूरे हुए चरण पर निशान लगा है।"],
        bo: ["སྐོར་འདི་གང་དུ་སླེབས།", "སྐོར་གྱི་རིམ་པ་ལྔ། ཚར་བའི་རིམ་པར་རྟགས་བརྒྱབ་ཡོད།"],
      },
      {
        target: "[data-tour='cycle-forms']",
        roles: TEACHER,
        en: ["Your forms", "Fill in your pre-observation and post-observation forms here when their buttons appear. A sent form cannot be edited unless it is sent back to you."],
        hi: ["आपके फॉर्म", "बटन दिखने पर अवलोकन-पूर्व और अवलोकन-पश्चात फॉर्म यहाँ भरें। जमा फॉर्म तब तक नहीं बदलता जब तक वह आपको लौटाया न जाए।"],
        bo: ["ཁྱེད་ཀྱི་ཤོག་བྱང་།", "མཐེབ་གནོན་མངོན་སྐབས་སྔོན་དང་རྗེས་ཀྱི་ཤོག་བྱང་འདིར་འགེངས། ཕྱིར་མ་བསྐུར་བར་ཕུལ་ཟིན་པ་བསྒྱུར་མི་ཐུབ།"],
      },
      {
        target: "[data-tour='cycle-forms']",
        roles: NOT_TEACHER,
        en: ["Forms", "Sent forms are shown here: pre-observation, the observer's form, then post-observation. The next form appears when its turn comes; sending it is final."],
        hi: ["फॉर्म", "जमा फॉर्म यहाँ दिखते हैं: अवलोकन-पूर्व, अवलोकनकर्ता फॉर्म, फिर अवलोकन-पश्चात। अगला फॉर्म अपनी बारी पर आता है; जमा करना अंतिम है।"],
        bo: ["ཤོག་བྱང་།", "ཕུལ་ཟིན་པའི་ཤོག་བྱང་འདིར་ཡོད། སྔོན། བལྟ་ཞིབ་མཁན། རྗེས། རིམ་པ་སླེབས་སྐབས་རྗེས་མའི་ཤོག་བྱང་མངོན། ཕུལ་བ་མཐའ་མ་ཡིན།"],
      },
      {
        target: "[data-tour='cycle-video']",
        en: ["Lesson video", "Videos of this lesson. Until the cycle is signed off, you can upload one or use the link for recording on a phone."],
        hi: ["पाठ का वीडियो", "इस पाठ के वीडियो। चक्र बंद होने तक वीडियो अपलोड करें या फ़ोन पर रिकॉर्ड करने वाला लिंक इस्तेमाल करें।"],
        bo: ["སློབ་ཁྲིད་ཀྱི་བརྙན་ཕབ།", "སློབ་ཁྲིད་འདིའི་བརྙན་ཕབ། སྐོར་མཇུག་མ་སྒྲིལ་བར་བརྙན་ཕབ་སྤེལ་བའམ་ཁ་པར་ཐོག་བརྙན་ཕབ་བྱེད་པའི་སྦྲེལ་ཐག་བེད་སྤྱོད།"],
      },
      {
        target: "[data-testid='rubric-card']",
        en: ["Rubric scores", "The scores for this lesson. If you may score it, a form to save or revise them is here until sign-off."],
        hi: ["रूब्रिक के अंक", "इस पाठ के अंक। अगर आप अंक दे सकते हैं, तो चक्र बंद होने तक उन्हें सहेजने या बदलने का फॉर्म यहाँ रहता है।"],
        bo: ["ཚད་གཞིའི་ཐོབ་སྐར།", "སློབ་ཁྲིད་འདིའི་ཐོབ་སྐར། ཁྱེད་ཀྱིས་སྐར་སྤྲོད་ཆོག་ན། མིང་རྟགས་མ་བཀོད་བར་ཉར་བའམ་བཅོས་པའི་ཤོག་བྱང་འདིར་ཡོད།"],
      },
      {
        target: "[data-tour='cycle-notes']",
        en: ["Notes", "Written notes, each with its author. Everyone on the cycle can read them, the teacher too. A note cannot be edited or removed once added."],
        hi: ["टिप्पणियाँ", "लिखी गई टिप्पणियाँ, लेखक के नाम के साथ। चक्र से जुड़े सभी, शिक्षक भी, इन्हें पढ़ सकते हैं। जोड़ने के बाद बदली या हटाई नहीं जा सकतीं।"],
        bo: ["ཟིན་བྲིས།", "འབྲི་མཁན་གྱི་མིང་དང་བཅས་པའི་ཟིན་བྲིས། དགེ་རྒན་བཅས་སྐོར་གྱི་མི་ཚང་མས་ཀློག་ཐུབ། བསྣན་རྗེས་བསྒྱུར་བའམ་འདོར་མི་ཐུབ།"],
      },
      {
        target: "[data-testid='signoff-panel']",
        en: ["Sign-off", "The mentor or an administrator decides here. Sign off cycle closes it for good. Send back needs a comment saying what to change."],
        hi: ["हस्ताक्षर", "मेंटर या व्यवस्थापक यहाँ फ़ैसला लेते हैं। हस्ताक्षर करके चक्र बंद करें हमेशा के लिए बंद करता है। वापस भेजें में लिखना होता है कि क्या बदलें।"],
        bo: ["མིང་རྟགས།", "ལམ་སྟོན་པའམ་འགན་འཛིན་པས་འདིར་ཐག་གཅོད། མིང་རྟགས་བཀོད་ནས་མཇུག་སྒྲིལ། ཀྱིས་གཏན་དུ་ཁ་རྒྱག ཕྱིར་གཏོང་། ལ་གང་བཅོས་དགོས་པའི་བསམ་འཆར་དགོས།"],
      },
    ],
  },

  // ---------------- Student progress (administrators) ----------------
  {
    id: "staff-progress",
    route: "/progress/students",
    roles: ADMINS,
    steps: [
      {
        target: "h1",
        en: ["Student progress", "Attendance, marks and classroom sessions held, school by school. The box below explains how the numbers are worked out."],
        hi: ["विद्यार्थी प्रगति", "हर विद्यालय की उपस्थिति, अंक और हुए सत्र। नीचे का बॉक्स बताता है कि संख्याएँ कैसे निकलती हैं।"],
        bo: ["སློབ་ཕྲུག་གི་ཡར་རྒྱས།", "སློབ་གྲྭ་རེ་རེའི་ཚོགས་འཛུལ། ཐོབ་སྐར། བྱས་ཟིན་པའི་དུས་ཚོད། འོག་གི་སྒྲོམ་གྱིས་གྲངས་གང་ལྟར་བརྩིས་པ་འགྲེལ།"],
      },
      {
        target: "[data-tour='progress-filter']",
        en: ["Choose a school", "Narrow by place, or pick a school and press Show."],
        hi: ["विद्यालय चुनें", "जगह से सूची छोटी करें, या विद्यालय चुनकर दिखाएँ दबाएँ।"],
        bo: ["སློབ་གྲྭ་འདེམས།", "ས་གནས་ཐོག་འདེམས་པའམ་སློབ་གྲྭ་འདེམས་ནས་སྟོན། མནན།"],
      },
      {
        target: "[id^='tour-progress-school-']",
        en: ["One school", "Totals for all its classes, then each class. Press Open to see that class student by student."],
        hi: ["एक विद्यालय", "पहले सभी कक्षाओं का जोड़, फिर हर कक्षा। विद्यार्थीवार देखने के लिए खोलें दबाएँ।"],
        bo: ["སློབ་གྲྭ་གཅིག", "འཛིན་གྲྭ་ཚང་མའི་བསྡོམས། དེ་ནས་འཛིན་གྲྭ་རེ་རེ། སློབ་ཕྲུག་རེ་རེ་ལྟ་བར་ཁ་ཕྱེ། མནན།"],
      },
      {
        target: "[data-testid='schools-without-classes']",
        en: ["Schools without classes", "These schools have no classes yet, so there are no figures for them."],
        hi: ["बिना कक्षा वाले विद्यालय", "इन विद्यालयों में अभी कोई कक्षा नहीं है, इसलिए इनके आँकड़े नहीं हैं।"],
        bo: ["འཛིན་གྲྭ་མེད་པའི་སློབ་གྲྭ།", "སློབ་གྲྭ་འདི་དག་ལ་ད་དུང་འཛིན་གྲྭ་མེད་པས་གྲངས་ཀ་མེད།"],
      },
    ],
  },
  {
    id: "staff-progress-class",
    route: "/progress/students/[classId]",
    roles: ADMINS,
    steps: [
      {
        target: "[data-tour='class-figures']",
        en: ["Class figures", "The class as a whole: students, sessions held, attendance and average marks."],
        hi: ["कक्षा के आँकड़े", "पूरी कक्षा: विद्यार्थी, हुए सत्र, उपस्थिति और औसत अंक।"],
        bo: ["འཛིན་གྲྭའི་གྲངས་ཀ", "འཛིན་གྲྭ་ཡོངས། སློབ་ཕྲུག བྱས་ཟིན་པའི་དུས་ཚོད། ཚོགས་འཛུལ། ཐོབ་སྐར་འབྲིང་ཚད།"],
      },
      {
        target: "[data-tour='class-order']",
        en: ["Order the list", "By roll number, or lowest attendance first."],
        hi: ["क्रम चुनें", "रोल नंबर से, या सबसे कम उपस्थिति पहले।"],
        bo: ["གོ་རིམ་འདེམས།", "ཐོ་ཨང་། ཡང་ན་ཚོགས་འཛུལ་ཆུང་ཤོས་སྔོན་དུ།"],
      },
      {
        target: "[data-tour='class-students']",
        en: ["Each student", "Attendance and marks for each one. Low attendance is labelled. Opening this page is recorded."],
        hi: ["हर विद्यार्थी", "हर एक की उपस्थिति और अंक। कम उपस्थिति पर लेबल लगता है। यह पृष्ठ खोलना दर्ज होता है।"],
        bo: ["སློབ་ཕྲུག་རེ་རེ།", "རེ་རེའི་ཚོགས་འཛུལ་དང་ཐོབ་སྐར། ཚོགས་འཛུལ་དམའ་བར་རྟགས་ཡོད། ཤོག་ངོས་འདི་ཁ་ཕྱེ་བ་ཐོ་འགོད་བྱེད།"],
      },
    ],
  },

  // ---------------- Programme records ----------------
  {
    id: "staff-repo",
    route: "/repo",
    roles: STAFF,
    steps: [
      {
        target: "[data-testid='quickfind-trigger']",
        en: ["Find a record", "Press here and type a name to jump straight to a record."],
        hi: ["रिकॉर्ड खोजें", "यहाँ दबाएँ और नाम लिखकर सीधे रिकॉर्ड पर पहुँचें।"],
        bo: ["ཡིག་ཐོ་འཚོལ།", "འདིར་མནན་ནས་མིང་བྲིས་ན་ཡིག་ཐོར་ཐད་ཀར་སླེབས།"],
      },
      {
        target: "[data-tour='repo-stats']",
        roles: TEACHER,
        en: ["Your numbers", "These count your own records: your school, classes and classroom sessions. Subjects and reading material are shared."],
        hi: ["आपकी संख्याएँ", "ये आपके अपने रिकॉर्ड गिनती हैं: आपका विद्यालय, कक्षाएँ और कक्षा सत्र। विषय और पठन सामग्री सबके लिए साझा हैं।"],
        bo: ["ཁྱེད་ཀྱི་གྲངས་ཀ", "འདི་དག་ནི་ཁྱེད་རང་གི་ཡིག་ཐོ་རྩིས། སློབ་གྲྭ། འཛིན་གྲྭ། དུས་ཚོད། སློབ་ཚན་དང་ཀློག་དེབ་ནི་མཉམ་སྤྱོད་ཡིན།"],
      },
      {
        target: "[data-tour='repo-stats']",
        roles: NOT_TEACHER,
        en: ["At a glance", "How many schools, classes, subjects, classroom sessions and resources are on record."],
        hi: ["एक नज़र में", "कितने विद्यालय, कक्षाएँ, विषय, कक्षा सत्र और संसाधन दर्ज हैं।"],
        bo: ["མདོར་བསྡུས།", "སློབ་གྲྭ། འཛིན་གྲྭ། སློབ་ཚན། དུས་ཚོད། ཀློག་ཡིག་ག་ཚོད་ཐོ་འགོད་བྱས་ཡོད།"],
      },
      {
        target: "[data-tour='repo-week']",
        en: ["This week's sessions", "Classroom sessions this week. Tap a date to open one, or press All classroom sessions."],
        hi: ["इस सप्ताह के सत्र", "इस सप्ताह के कक्षा सत्र। कोई सत्र खोलने के लिए तारीख़ दबाएँ, या सभी कक्षा सत्र दबाएँ।"],
        bo: ["གཟའ་འཁོར་འདིའི་དུས་ཚོད།", "གཟའ་འཁོར་འདིའི་འཛིན་གྲྭའི་དུས་ཚོད། ཁ་ཕྱེ་བར་ཟླ་ཚེས་མནན། ཡང་ན་འཛིན་གྲྭའི་དུས་ཚོད་ཚང་མ། མནན།"],
      },
      {
        target: "[data-tour='repo-browse']",
        en: ["Browse", "Each line opens one kind of record, such as schools, subjects or reading material."],
        hi: ["ब्राउज़ करें", "हर पंक्ति एक तरह के रिकॉर्ड खोलती है, जैसे विद्यालय, विषय या पठन सामग्री।"],
        bo: ["བལྟ་ཀློག", "ཕྲེང་རེ་རེས་ཡིག་ཐོའི་རིགས་གཅིག་ཁ་ཕྱེ། དཔེར་ན་སློབ་གྲྭ། སློབ་ཚན། ཀློག་དེབ།"],
      },
    ],
  },
  {
    id: "staff-repo-schools",
    route: "/repo/schools",
    roles: STAFF,
    steps: [
      {
        target: "h1",
        roles: TEACHER,
        en: ["Your school", "Your own school's record is listed here."],
        hi: ["आपका विद्यालय", "आपके अपने विद्यालय का रिकॉर्ड यहाँ है।"],
        bo: ["ཁྱེད་ཀྱི་སློབ་གྲྭ།", "ཁྱེད་རང་གི་སློབ་གྲྭའི་ཡིག་ཐོ་འདིར་ཡོད།"],
      },
      {
        target: "h1",
        roles: NOT_TEACHER,
        en: ["Partner schools", "Every school in the programme. Open one to see its classes, sessions and teachers."],
        hi: ["सहभागी विद्यालय", "कार्यक्रम के सभी विद्यालय। कक्षाएँ, सत्र और शिक्षक देखने के लिए कोई खोलें।"],
        bo: ["མཉམ་ལས་སློབ་གྲྭ།", "ལས་གཞིའི་སློབ་གྲྭ་ཚང་མ། འཛིན་གྲྭ། དུས་ཚོད། དགེ་རྒན་ལྟ་བར་གཅིག་ཁ་ཕྱེ།"],
      },
      {
        target: "[data-tour='schools-filter']",
        en: ["District and name", "Pick a district, or type part of a name and press Search."],
        hi: ["ज़िला और नाम", "ज़िला चुनें, या नाम का कुछ भाग लिखकर खोजें दबाएँ।"],
        bo: ["རྫོང་ཁག་དང་མིང་།", "རྫོང་ཁག་འདེམས། ཡང་ན་མིང་གི་ཆ་ཤས་བྲིས་ནས་འཚོལ། མནན།"],
      },
      {
        target: "[data-testid='mobile-repo-cards-schools'], [data-tour='schools-list']",
        en: ["The list", "Each entry shows the school's code, zone and numbers of teachers, classes and sessions. Tap it to open."],
        hi: ["सूची", "हर प्रविष्टि में विद्यालय का कोड, ज़ोन और शिक्षकों, कक्षाओं व सत्रों की संख्या है। खोलने के लिए दबाएँ।"],
        bo: ["ཐོ།", "རེ་རེར་སློབ་གྲྭའི་ཨང་རྟགས། ས་ཁུལ། དགེ་རྒན་དང་འཛིན་གྲྭ། དུས་ཚོད་གྲངས་ཡོད། ཁ་ཕྱེ་བར་མནན།"],
      },
      {
        target: "[data-tour='schools-export']",
        roles: ADMINS,
        en: ["Download", "CSV downloads the school list as a spreadsheet file."],
        hi: ["डाउनलोड", "CSV से विद्यालयों की सूची स्प्रेडशीट फ़ाइल के रूप में डाउनलोड होती है।"],
        bo: ["ཕབ་ལེན།", "CSV ཡིས་སློབ་གྲྭའི་ཐོ་རེའུ་མིག་ཡིག་ཆར་ཕབ་ལེན་བྱེད།"],
      },
    ],
  },
  {
    id: "staff-repo-school",
    route: "/repo/school/[id]",
    roles: STAFF,
    steps: [
      {
        target: "[data-tour='school-classes']",
        en: ["Classes", "The grades at this school with their student numbers. Open a class from its row."],
        hi: ["कक्षाएँ", "इस विद्यालय की कक्षाएँ और विद्यार्थियों की संख्या। पंक्ति से कक्षा खोलें।"],
        bo: ["འཛིན་གྲྭ།", "སློབ་གྲྭ་འདིའི་འཛིན་རིམ་དང་སློབ་ཕྲུག་གྲངས། ཕྲེང་ནས་འཛིན་གྲྭ་ཁ་ཕྱེ།"],
      },
      {
        target: "[data-tour='school-sessions']",
        en: ["Recent sessions", "The latest classroom sessions, newest first, with topic, teacher and status."],
        hi: ["हाल के सत्र", "सबसे नए कक्षा सत्र पहले, प्रकरण, शिक्षक और स्थिति के साथ।"],
        bo: ["ཉེ་ཆར་གྱི་དུས་ཚོད།", "གསར་ཤོས་སྔོན་དུ། བརྗོད་གཞི། དགེ་རྒན། གནས་སྟངས་བཅས།"],
      },
      {
        target: "[data-tour='school-details']",
        en: ["Details", "Code, zone, district, principal and other facts about the school."],
        hi: ["विवरण", "कोड, ज़ोन, ज़िला, प्रधानाचार्य और विद्यालय की अन्य जानकारी।"],
        bo: ["ཞིབ་ཕྲ།", "ཨང་རྟགས། ས་ཁུལ། རྫོང་ཁག སློབ་དཔོན་གཙོ་བོ་སོགས་སློབ་གྲྭའི་གནས་ཚུལ།"],
      },
      {
        target: "[data-tour='school-teachers']",
        en: ["Teachers", "Tap a name to open that teacher's record."],
        hi: ["शिक्षक", "शिक्षक का रिकॉर्ड खोलने के लिए नाम दबाएँ।"],
        bo: ["དགེ་རྒན།", "དགེ་རྒན་གྱི་ཡིག་ཐོ་ཁ་ཕྱེ་བར་མིང་མནན།"],
      },
    ],
  },
  {
    id: "staff-repo-sessions",
    route: "/repo/sessions",
    roles: STAFF,
    steps: [
      {
        target: "h1",
        en: ["Classroom sessions", "Lessons planned, happening today or completed. Teachers see their own."],
        hi: ["कक्षा सत्र", "नियोजित, आज के या पूरे हुए पाठ। शिक्षक को अपने सत्र दिखते हैं।"],
        bo: ["འཛིན་གྲྭའི་དུས་ཚོད།", "འཆར་གཞི་བཀོད་པ། དེ་རིང་གི། ཚར་བའི་སློབ་ཁྲིད། དགེ་རྒན་གྱིས་རང་གི་མཐོང་།"],
      },
      {
        target: "[data-tour='sessions-filter']",
        en: ["Filter", "Pick All, Planned, Today or Complete. You can also search by topic, subject and dates, then press Apply."],
        hi: ["छाँटें", "सभी, नियोजित, आज या पूर्ण चुनें। प्रकरण, विषय और तारीख़ से भी खोजें, फिर लागू करें दबाएँ।"],
        bo: ["འདེམས་སྒྲུག", "ཚང་མ། འཆར་གཞི་བཀོད་ཟིན། དེ་རིང་། ལེགས་གྲུབ། འདེམས། བརྗོད་གཞི། སློབ་ཚན། ཟླ་ཚེས་ཀྱིས་འཚོལ་ནས་ལག་བསྟར། མནན།"],
      },
      {
        target: "[data-testid='mobile-repo-cards-sessions'], [data-tour='sessions-list']",
        en: ["The sessions", "Open a session to see its details. A second label means it is not approved yet."],
        hi: ["सत्रों की सूची", "विवरण देखने के लिए सत्र खोलें। दूसरा लेबल बताता है कि वह अभी स्वीकृत नहीं हुआ है।"],
        bo: ["དུས་ཚོད་ཀྱི་ཐོ།", "ཞིབ་ཕྲ་ལྟ་བར་དུས་ཚོད་ཁ་ཕྱེ། རྟགས་བྱང་གཉིས་པ་ཡོད་ན་ད་དུང་ཆོག་མཆན་མ་ཐོབ།"],
      },
    ],
  },
  {
    id: "staff-repo-session",
    route: "/repo/session/[id]",
    roles: STAFF,
    steps: [
      {
        target: "[data-tour='session-notes']",
        en: ["Lesson notes", "The topic, the planned lesson and attendance for this session."],
        hi: ["पाठ टिप्पणियाँ", "इस सत्र का प्रकरण, नियोजित पाठ और उपस्थिति।"],
        bo: ["སློབ་ཁྲིད་ཀྱི་ཟིན་བྲིས།", "དུས་ཚོད་འདིའི་བརྗོད་གཞི། འཆར་ཡོད་པའི་སློབ་ཁྲིད། ཚོགས་འཛུལ།"],
      },
      {
        target: "[data-tour='session-cycle']",
        en: ["Linked observation", "This lesson was observed. Open the observation cycle from here."],
        hi: ["जुड़ा हुआ अवलोकन", "इस पाठ का अवलोकन हुआ था। अवलोकन चक्र यहाँ से खोलें।"],
        bo: ["འབྲེལ་བའི་བལྟ་ཞིབ།", "སློབ་ཁྲིད་འདིར་བལྟ་ཞིབ་བྱས་ཡོད། འདི་ནས་བལྟ་ཞིབ་སྐོར་ཁ་ཕྱེ།"],
      },
      {
        target: "[data-testid='session-videos']",
        roles: TEACHER_OR_ADMIN,
        en: ["Videos", "Videos of this lesson. You can add one here."],
        hi: ["वीडियो", "इस पाठ के वीडियो। यहाँ वीडियो जोड़ सकते हैं।"],
        bo: ["བརྙན་ཕབ།", "སློབ་ཁྲིད་འདིའི་བརྙན་ཕབ། འདིར་སྣོན་ཆོག"],
      },
      {
        target: "[data-tour='session-details']",
        en: ["Details", "School, class, subject, teacher, date and attendance. The rounded labels open those records."],
        hi: ["विवरण", "विद्यालय, कक्षा, विषय, शिक्षक, तारीख़ और उपस्थिति। गोल लेबल दबाने से वह रिकॉर्ड खुलता है।"],
        bo: ["ཞིབ་ཕྲ།", "སློབ་གྲྭ། འཛིན་གྲྭ། སློབ་ཚན། དགེ་རྒན། ཟླ་ཚེས། ཚོགས་འཛུལ། རྟགས་བྱང་མནན་ན་ཡིག་ཐོ་དེ་ཁ་ཕྱེ།"],
      },
    ],
  },
  {
    id: "staff-repo-subjects",
    route: "/repo/subjects",
    roles: STAFF,
    steps: [
      {
        target: "h1",
        en: ["Subjects", "The subjects of the curriculum."],
        hi: ["विषय", "पाठ्यक्रम के विषय।"],
        bo: ["སློབ་ཚན།", "སློབ་ཚན་རིམ་པའི་སློབ་ཚན།"],
      },
      {
        target: "[data-tour='subjects-filter']",
        en: ["Find a subject", "Type a name or choose a grade, then press Apply."],
        hi: ["विषय खोजें", "नाम लिखें या कक्षा चुनें, फिर लागू करें दबाएँ।"],
        bo: ["སློབ་ཚན་འཚོལ།", "མིང་བྲིས་པའམ་འཛིན་རིམ་འདེམས་ནས་ལག་བསྟར། མནན།"],
      },
      {
        target: "[data-testid='mobile-repo-cards-subjects'], [data-tour='subjects-list']",
        en: ["The list", "Each subject shows its grades and how many outlines, sessions and readings it has. Tap to open."],
        hi: ["सूची", "हर विषय में कक्षाएँ और रूपरेखाओं, सत्रों व पठन सामग्री की संख्या है। खोलने के लिए दबाएँ।"],
        bo: ["ཐོ།", "སློབ་ཚན་རེ་རེར་འཛིན་རིམ་དང་སྡོམ་གཞི། དུས་ཚོད། ཀློག་དེབ་གྲངས་ཡོད། ཁ་ཕྱེ་བར་མནན།"],
      },
    ],
  },
  {
    id: "staff-repo-subject",
    route: "/repo/subject/[id]",
    roles: STAFF,
    steps: [
      {
        target: "[data-tour='subject-stats']",
        en: ["Summary", "Grades covered and the number of course outlines, sessions and readings."],
        hi: ["सार", "कौन-सी कक्षाएँ, और कितनी रूपरेखाएँ, सत्र और पठन सामग्री।"],
        bo: ["བསྡུས་དོན།", "འཛིན་རིམ་གང་དང་སྡོམ་གཞི། དུས་ཚོད། ཀློག་དེབ་ག་ཚོད་ཡོད།"],
      },
      {
        target: "[data-tour='subject-outlines']",
        en: ["Course outlines", "The term plans for this subject. Open one for its lessons."],
        hi: ["पाठ्यक्रम रूपरेखाएँ", "इस विषय की टर्म योजनाएँ। पाठ देखने के लिए कोई खोलें।"],
        bo: ["སློབ་ཚན་གྱི་སྡོམ་གཞི།", "སློབ་ཚན་འདིའི་སློབ་དུས་འཆར་གཞི། སློབ་ཁྲིད་ལྟ་བར་ཁ་ཕྱེ།"],
      },
      {
        target: "[data-tour='subject-sessions']",
        en: ["Recent sessions", "The latest classroom sessions in this subject."],
        hi: ["हाल के सत्र", "इस विषय के सबसे नए कक्षा सत्र।"],
        bo: ["ཉེ་ཆར་གྱི་དུས་ཚོད།", "སློབ་ཚན་འདིའི་འཛིན་གྲྭའི་དུས་ཚོད་གསར་ཤོས།"],
      },
      {
        target: "[data-tour='subject-reading']",
        en: ["Reading material", "Documents for this subject. Tap a title to read about it and open it."],
        hi: ["पठन सामग्री", "इस विषय के दस्तावेज़। जानने और खोलने के लिए शीर्षक दबाएँ।"],
        bo: ["ཀློག་དེབ།", "སློབ་ཚན་འདིའི་ཡིག་ཆ། སྐོར་ལྟ་བ་དང་ཁ་ཕྱེ་བར་མིང་མནན།"],
      },
      {
        target: "[data-tour='subject-teachers']",
        roles: NOT_TEACHER,
        en: ["Teachers", "Teachers who have held sessions in this subject, with how many."],
        hi: ["शिक्षक", "जिन शिक्षकों ने इस विषय के सत्र लिए हैं, और कितने।"],
        bo: ["དགེ་རྒན།", "སློབ་ཚན་འདིའི་དུས་ཚོད་བྱས་པའི་དགེ་རྒན་དང་དེའི་གྲངས།"],
      },
    ],
  },
  {
    id: "staff-repo-teachers",
    route: "/repo/teachers",
    roles: STAFF,
    steps: [
      {
        target: "h1",
        roles: TEACHER,
        en: ["Your record", "Your own teacher record is listed here."],
        hi: ["आपका रिकॉर्ड", "आपका अपना शिक्षक रिकॉर्ड यहाँ है।"],
        bo: ["ཁྱེད་ཀྱི་ཡིག་ཐོ།", "ཁྱེད་རང་གི་དགེ་རྒན་ཡིག་ཐོ་འདིར་ཡོད།"],
      },
      {
        target: "h1",
        roles: NOT_TEACHER,
        en: ["Teachers", "The teachers in the programme. Open one to see their record."],
        hi: ["शिक्षक", "कार्यक्रम के शिक्षक। रिकॉर्ड देखने के लिए कोई खोलें।"],
        bo: ["དགེ་རྒན།", "ལས་གཞིའི་དགེ་རྒན། ཡིག་ཐོ་ལྟ་བར་གཅིག་ཁ་ཕྱེ།"],
      },
      {
        target: "[data-tour='teachers-filter']",
        roles: NOT_TEACHER,
        en: ["Find a teacher", "Search by name, or choose a school or phase, then press Apply."],
        hi: ["शिक्षक खोजें", "नाम से खोजें, या विद्यालय अथवा चरण चुनें, फिर लागू करें दबाएँ।"],
        bo: ["དགེ་རྒན་འཚོལ།", "མིང་ཐོག་འཚོལ་བའམ་སློབ་གྲྭ་དང་རིམ་པ་འདེམས་ནས་ལག་བསྟར། མནན།"],
      },
      {
        target: "[data-testid='mobile-repo-cards-teachers'], [data-tour='teachers-list']",
        en: ["The list", "Subject, school, phase and sessions held. A dash for observation cycles means that count is not open to you just now."],
        hi: ["सूची", "विषय, विद्यालय, चरण और लिए गए सत्र। अवलोकन चक्र में डैश का अर्थ है कि वह संख्या अभी आपके लिए खुली नहीं है।"],
        bo: ["ཐོ།", "སློབ་ཚན། སློབ་གྲྭ། རིམ་པ། དུས་ཚོད་གྲངས། བལྟ་ཞིབ་སྐོར་དུ་ཐིག་ཡོད་ན་གྲངས་དེ་ད་ལྟ་ཁྱེད་ལ་ཁ་མ་ཕྱེ།"],
      },
    ],
  },
  {
    id: "staff-repo-teacher",
    route: "/repo/teacher/[id]",
    roles: STAFF,
    steps: [
      {
        target: "[data-tour='teacher-sessions']",
        en: ["Sessions taught", "This teacher's latest classroom sessions."],
        hi: ["लिए गए सत्र", "इस शिक्षक के सबसे नए कक्षा सत्र।"],
        bo: ["སློབ་ཁྲིད་བྱས་པའི་དུས་ཚོད།", "དགེ་རྒན་འདིའི་འཛིན་གྲྭའི་དུས་ཚོད་གསར་ཤོས།"],
      },
      {
        target: "[data-tour='teacher-details']",
        en: ["Details", "Subject, current school, grades taught, phase and phone."],
        hi: ["विवरण", "विषय, अभी का विद्यालय, पढ़ाई जाने वाली कक्षाएँ, चरण और फ़ोन।"],
        bo: ["ཞིབ་ཕྲ།", "སློབ་ཚན། ད་ལྟའི་སློབ་གྲྭ། འཛིན་རིམ། རིམ་པ། ཁ་པར།"],
      },
      {
        target: "[data-tour='teacher-postings']",
        en: ["Posting history", "The schools this teacher has worked at, and the years."],
        hi: ["पदस्थापन का इतिहास", "इस शिक्षक ने किन विद्यालयों में और किन वर्षों में काम किया।"],
        bo: ["ལས་གནས་ཀྱི་ལོ་རྒྱུས།", "དགེ་རྒན་འདིས་ལས་ཀ་བྱས་པའི་སློབ་གྲྭ་དང་ལོ།"],
      },
      {
        target: "[data-testid='participation']",
        en: ["Programmes", "Programme enrolments, duties and certificates on record."],
        hi: ["कार्यक्रम", "दर्ज कार्यक्रम नामांकन, दायित्व और प्रमाणन।"],
        bo: ["ལས་གཞི།", "ཐོ་འགོད་བྱས་པའི་ལས་གཞིའི་ཞུགས་པ། ལས་འགན། ལག་ཁྱེར།"],
      },
      {
        target: "[data-tour='teacher-pairing']",
        en: ["Mentor pairing", "Who mentors this teacher. If it shows as locked, open the Mentorship section first."],
        hi: ["मेंटर जोड़ी", "इस शिक्षक का मेंटर कौन है। अगर बंद दिखे, तो पहले मेंटरशिप अनुभाग खोलें।"],
        bo: ["ལམ་སྟོན་པའི་ཟུང་འབྲེལ།", "དགེ་རྒན་འདིའི་ལམ་སྟོན་པ། སྒོ་རྒྱག་པར་སྟོན་ན་སྔོན་ལ་ལམ་སྟོན་སྡེ་ཚན་ཁ་ཕྱེ།"],
      },
      {
        target: "[data-tour='teacher-cycles']",
        en: ["Observation cycles", "Recent observed lessons. If it shows as locked, open the Observation section first."],
        hi: ["अवलोकन चक्र", "हाल के देखे गए पाठ। अगर बंद दिखे, तो पहले अवलोकन अनुभाग खोलें।"],
        bo: ["བལྟ་ཞིབ་སྐོར།", "ཉེ་ཆར་བལྟ་ཞིབ་བྱས་པའི་སློབ་ཁྲིད། སྒོ་རྒྱག་པར་སྟོན་ན་སྔོན་ལ་བལྟ་ཞིབ་སྡེ་ཚན་ཁ་ཕྱེ།"],
      },
    ],
  },
  {
    id: "staff-repo-mentors",
    route: "/repo/mentors",
    roles: STAFF,
    steps: [
      {
        target: "h1",
        roles: TEACHER,
        en: ["Your mentor", "Your own mentor is listed here."],
        hi: ["आपका मेंटर", "आपका अपना मेंटर यहाँ है।"],
        bo: ["ཁྱེད་ཀྱི་ལམ་སྟོན་པ།", "ཁྱེད་རང་གི་ལམ་སྟོན་པ་འདིར་ཡོད།"],
      },
      {
        target: "h1",
        roles: NOT_TEACHER,
        en: ["Mentors", "The mentors in the programme. Open one to see their record."],
        hi: ["मेंटर", "कार्यक्रम के मेंटर। रिकॉर्ड देखने के लिए कोई खोलें।"],
        bo: ["ལམ་སྟོན་པ།", "ལས་གཞིའི་ལམ་སྟོན་པ། ཡིག་ཐོ་ལྟ་བར་གཅིག་ཁ་ཕྱེ།"],
      },
      {
        target: "[data-tour='mentors-search']",
        roles: NOT_TEACHER,
        en: ["Search", "Type part of a name to find a mentor."],
        hi: ["खोजें", "मेंटर खोजने के लिए नाम का कुछ भाग लिखें।"],
        bo: ["འཚོལ།", "ལམ་སྟོན་པ་འཚོལ་བར་མིང་གི་ཆ་ཤས་བྲིས།"],
      },
      {
        target: "[data-testid='mobile-repo-cards-mentors'], [data-tour='mentors-table']",
        en: ["The list", "Tap a mentor to open their record."],
        hi: ["सूची", "रिकॉर्ड खोलने के लिए मेंटर को दबाएँ।"],
        bo: ["ཐོ།", "ཡིག་ཐོ་ཁ་ཕྱེ་བར་ལམ་སྟོན་པར་མནན།"],
      },
      {
        target: "[data-testid='mentors-csv-export']",
        roles: ADMINS,
        en: ["Download", "Download CSV saves all mentors as a spreadsheet file. The download is recorded."],
        hi: ["डाउनलोड", "CSV डाउनलोड करें से सभी मेंटर स्प्रेडशीट फ़ाइल में सहेजे जाते हैं। यह डाउनलोड दर्ज होता है।"],
        bo: ["ཕབ་ལེན།", "CSV ཕབ་ལེན། གྱིས་ལམ་སྟོན་པ་ཚང་མ་རེའུ་མིག་ཡིག་ཆར་ཉར། ཕབ་ལེན་དེ་ཐོ་འགོད་བྱེད།"],
      },
    ],
  },
  {
    id: "staff-repo-mentor",
    route: "/repo/mentor/[id]",
    roles: STAFF,
    steps: [
      {
        target: "[data-tour='mentor-summary']",
        en: ["About the mentor", "Name, where they are based and their areas of expertise."],
        hi: ["मेंटर के बारे में", "नाम, कहाँ रहते हैं और किस काम में निपुण हैं।"],
        bo: ["ལམ་སྟོན་པའི་སྐོར།", "མིང་། སྡོད་ས། མཁས་པའི་ཁྱབ་ཁོངས།"],
      },
      {
        target: "[data-tour='mentor-pairings']",
        en: ["Pairings", "The mentor's pairings, grouped by status. If locked, open the Mentorship section first."],
        hi: ["जोड़ियाँ", "मेंटर की जोड़ियाँ, स्थिति के अनुसार। अगर बंद दिखे, तो पहले मेंटरशिप अनुभाग खोलें।"],
        bo: ["ཟུང་འབྲེལ།", "ལམ་སྟོན་པའི་ཟུང་འབྲེལ། གནས་སྟངས་ལྟར་དབྱེ་ཡོད། སྒོ་རྒྱག་ན་སྔོན་ལ་ལམ་སྟོན་སྡེ་ཚན་ཁ་ཕྱེ།"],
      },
    ],
  },
  {
    id: "staff-repo-outlines",
    route: "/repo/outlines",
    roles: STAFF,
    steps: [
      {
        target: "h1",
        en: ["Course outlines", "Term plans by subject and grade, with learning outcomes and weekly lessons."],
        hi: ["पाठ्यक्रम रूपरेखाएँ", "विषय और कक्षा के अनुसार टर्म योजनाएँ, अधिगम परिणाम और साप्ताहिक पाठ के साथ।"],
        bo: ["སློབ་ཚན་གྱི་སྡོམ་གཞི།", "སློབ་ཚན་དང་འཛིན་རིམ་ལྟར་སློབ་དུས་འཆར་གཞི། གྲུབ་འབྲས་དང་གཟའ་འཁོར་རེའི་སློབ་ཁྲིད་བཅས།"],
      },
      {
        target: "[data-tour='outlines-filter']",
        en: ["Filter", "Search by name, grade, term or status, then press Apply."],
        hi: ["छाँटें", "नाम, कक्षा, टर्म या स्थिति से खोजें, फिर लागू करें दबाएँ।"],
        bo: ["འདེམས་སྒྲུག", "མིང་། འཛིན་རིམ། སློབ་དུས། གནས་སྟངས་ཀྱིས་འཚོལ་ནས་ལག་བསྟར། མནན།"],
      },
      {
        target: "[data-testid='mobile-repo-cards-outlines'], [data-tour='outlines-list']",
        en: ["The outlines", "Open an outline to see what it covers."],
        hi: ["रूपरेखाएँ", "किसमें क्या है, देखने के लिए रूपरेखा खोलें।"],
        bo: ["སྡོམ་གཞི།", "ནང་དོན་ལྟ་བར་སྡོམ་གཞི་ཁ་ཕྱེ།"],
      },
    ],
  },
  {
    id: "staff-repo-outline",
    route: "/repo/outline/[id]",
    roles: STAFF,
    steps: [
      {
        target: "[data-tour='outline-outcomes']",
        en: ["Learning outcomes", "What students should be able to show by the end of the unit."],
        hi: ["अधिगम परिणाम", "इकाई के अंत तक विद्यार्थी क्या करके दिखा सकें।"],
        bo: ["སློབ་སྦྱོང་གི་གྲུབ་འབྲས།", "ཚན་པའི་མཇུག་ལ་སློབ་ཕྲུག་གིས་བསྟན་དགོས་པ།"],
      },
      {
        target: "[data-tour='outline-lessons']",
        en: ["Lessons", "The lessons of this outline in order, with the week for each."],
        hi: ["पाठ", "इस रूपरेखा के पाठ क्रम से, हर एक के सप्ताह के साथ।"],
        bo: ["སློབ་ཁྲིད།", "སྡོམ་གཞི་འདིའི་སློབ་ཁྲིད་གོ་རིམ་ལྟར། གཟའ་འཁོར་དང་བཅས།"],
      },
      {
        target: "[data-tour='outline-sessions']",
        en: ["Sessions held", "Classroom sessions taught from this outline."],
        hi: ["लिए गए सत्र", "इस रूपरेखा से पढ़ाए गए कक्षा सत्र।"],
        bo: ["བྱས་ཟིན་པའི་དུས་ཚོད།", "སྡོམ་གཞི་འདི་ལས་སློབ་ཁྲིད་བྱས་པའི་དུས་ཚོད།"],
      },
      {
        target: "[data-tour='outline-details']",
        en: ["Details", "Subject, grade, term and other facts about the outline."],
        hi: ["विवरण", "विषय, कक्षा, टर्म और रूपरेखा की अन्य जानकारी।"],
        bo: ["ཞིབ་ཕྲ།", "སློབ་ཚན། འཛིན་རིམ། སློབ་དུས་སོགས་སྡོམ་གཞིའི་གནས་ཚུལ།"],
      },
      {
        target: "[data-tour='outline-reading']",
        en: ["Reading material", "The titles of readings for this subject. To open one, use the Reading material page."],
        hi: ["पठन सामग्री", "इस विषय की पठन सामग्री के शीर्षक। खोलने के लिए पठन सामग्री पृष्ठ पर जाएँ।"],
        bo: ["ཀློག་དེབ།", "སློབ་ཚན་འདིའི་ཀློག་དེབ་ཀྱི་མིང་། ཁ་ཕྱེ་བར་ཀློག་དེབ་ཤོག་ངོས་སུ་འགྲོ།"],
      },
    ],
  },
  {
    id: "staff-repo-resources",
    route: "/repo/resources",
    roles: STAFF,
    steps: [
      {
        target: "[data-tour='resources-search']",
        en: ["Search", "Type part of a title to find a document."],
        hi: ["खोजें", "दस्तावेज़ खोजने के लिए शीर्षक का कुछ भाग लिखें।"],
        bo: ["འཚོལ།", "ཡིག་ཆ་འཚོལ་བར་མིང་གི་ཆ་ཤས་བྲིས།"],
      },
      {
        target: "[data-tour='resources-kinds']",
        en: ["Kinds", "Show one kind only, such as policy, guide or worksheet."],
        hi: ["प्रकार", "केवल एक प्रकार देखें, जैसे नीति, मार्गदर्शिका या कार्य-पत्रक।"],
        bo: ["རིགས།", "རིགས་གཅིག་ཁོ་ན་སྟོན། དཔེར་ན་སྲིད་ཇུས། ལམ་སྟོན། སྦྱོང་ཤོག"],
      },
      {
        target: "[data-testid='mobile-repo-cards-resources'], [data-tour='resources-list']",
        en: ["The documents", "Tap a title to read about it and open it."],
        hi: ["दस्तावेज़", "जानने और खोलने के लिए शीर्षक दबाएँ।"],
        bo: ["ཡིག་ཆ།", "སྐོར་ལྟ་བ་དང་ཁ་ཕྱེ་བར་མིང་མནན།"],
      },
    ],
  },
  {
    id: "staff-repo-resource",
    route: "/repo/resource/[id]",
    roles: STAFF,
    steps: [
      {
        target: "[data-tour='resource-open']",
        en: ["Open it", "View PDF opens the document here. Some items have a link to another website instead."],
        hi: ["खोलें", "PDF देखें से दस्तावेज़ यहीं खुलता है। कुछ में इसकी जगह दूसरी वेबसाइट का लिंक होता है।"],
        bo: ["ཁ་ཕྱེ།", "PDF ལྟ་བ། ཡིས་ཡིག་ཆ་འདིར་ཁ་ཕྱེ། ཁ་ཤས་ལ་དྲ་ཚིགས་གཞན་གྱི་སྦྲེལ་མཐུད་ཡོད།"],
      },
      {
        target: "[data-tour='resource-about']",
        en: ["About this document", "What it is, who looks after it and how many subjects it is tagged with."],
        hi: ["इस दस्तावेज़ के बारे में", "यह क्या है, कौन इसे संभालता है और कितने विषयों से जुड़ा है।"],
        bo: ["ཡིག་ཆ་འདིའི་སྐོར།", "ཅི་ཡིན། སུས་འཛིན་སྐྱོང་བྱེད། སློབ་ཚན་ག་ཚོད་དང་འབྲེལ་ཡོད།"],
      },
      {
        target: "[data-tour='resource-details']",
        en: ["Details", "Kind, owner, number of pages, when it was updated, its subjects and tags. Tap a subject to open it."],
        hi: ["विवरण", "प्रकार, संचालक, पृष्ठ, कब अद्यतन हुआ, विषय और टैग। विषय खोलने के लिए उसे दबाएँ।"],
        bo: ["ཞིབ་ཕྲ།", "རིགས། འཛིན་སྐྱོང་བ། ཤོག་ངོས། གསར་བསྒྱུར་ཚེས་གྲངས། སློབ་ཚན། རྟགས་བྱང་། སློབ་ཚན་ཁ་ཕྱེ་བར་མནན།"],
      },
    ],
  },
  {
    id: "staff-repo-resource-view",
    route: "/repo/resource/[id]/view",
    roles: STAFF,
    steps: [
      {
        target: "[data-tour='pdf-viewer']",
        en: ["Read the document", "The document opens here in the page."],
        hi: ["दस्तावेज़ पढ़ें", "दस्तावेज़ इसी पृष्ठ में खुलता है।"],
        bo: ["ཡིག་ཆ་ཀློག", "ཡིག་ཆ་ཤོག་ངོས་འདིར་ཁ་ཕྱེ།"],
      },
      {
        target: "[data-tour='pdf-note']",
        en: ["Your name is on it", "A mark naming you is shown across the pages, and your viewing is recorded. Please do not share copies."],
        hi: ["इस पर आपकी पहचान है", "पन्नों पर आपकी पहचान वाला निशान दिखता है और आपका देखना दर्ज होता है। कृपया प्रतियाँ साझा न करें।"],
        bo: ["ཁྱེད་ཀྱི་ངོས་འཛིན་ཡོད།", "ཤོག་ངོས་སྟེང་ཁྱེད་ངོས་འཛིན་པའི་རྟགས་ཡོད། ཁྱེད་ཀྱིས་བལྟས་པ་ཐོ་འགོད་བྱེད། འདྲ་བཤུས་མ་སྤེལ།"],
      },
    ],
  },
  {
    id: "staff-repo-students",
    route: "/repo/students",
    roles: TEACHER_OR_ADMIN,
    steps: [
      {
        target: "h1",
        en: ["Learners", "A private list of students. Each view is recorded. Teachers see their own students."],
        hi: ["शिक्षार्थी", "विद्यार्थियों की निजी सूची। हर बार देखना दर्ज होता है। शिक्षक को अपने विद्यार्थी दिखते हैं।"],
        bo: ["སློབ་མ།", "སློབ་ཕྲུག་གི་སྒེར་གྱི་ཐོ། ལྟ་ཐེངས་རེ་རེ་ཐོ་འགོད་བྱེད། དགེ་རྒན་གྱིས་རང་གི་སློབ་ཕྲུག་མཐོང་།"],
      },
      {
        target: "[data-tour='students-search']",
        en: ["Search", "Type part of a name and press Search. Clear shows everyone again."],
        hi: ["खोजें", "नाम का कुछ भाग लिखकर खोजें दबाएँ। साफ़ करें से फिर सब दिखते हैं।"],
        bo: ["འཚོལ།", "མིང་གི་ཆ་ཤས་བྲིས་ནས་འཚོལ། མནན། གཙང་སེལ། གྱིས་ཚང་མ་ཡང་སྟོན།"],
      },
      {
        target: "[data-tour='students-table']",
        en: ["The students", "Name, class, school, age, guardian and attendance. Tap a name to open the class."],
        hi: ["विद्यार्थी", "नाम, कक्षा, विद्यालय, आयु, अभिभावक और उपस्थिति। कक्षा खोलने के लिए नाम दबाएँ।"],
        bo: ["སློབ་ཕྲུག", "མིང་། འཛིན་གྲྭ། སློབ་གྲྭ། ལོ། ཕ་མའམ་བདག་པོ། ཚོགས་འཛུལ། འཛིན་གྲྭ་ཁ་ཕྱེ་བར་མིང་མནན།"],
      },
      {
        target: "[data-tour='students-export']",
        roles: ["super_admin"],
        en: ["Export", "Export CSV downloads this personal information as a file. Keep it safe."],
        hi: ["निर्यात", "CSV निर्यात करें से यह निजी जानकारी फ़ाइल में डाउनलोड होती है। उसे सुरक्षित रखें।"],
        bo: ["ཕྱིར་འདྲེན།", "CSV ཕྱིར་འདྲེན། གྱིས་སྒེར་གྱི་གནས་ཚུལ་འདི་ཡིག་ཆར་ཕབ་ལེན་བྱེད། ཉེན་སྲུང་གནང་།"],
      },
    ],
  },
  {
    id: "staff-repo-class",
    route: "/repo/class/[id]",
    roles: STAFF,
    steps: [
      {
        target: "[data-tour='class-subjects']",
        en: ["Subjects", "The subjects taught at this grade."],
        hi: ["विषय", "इस कक्षा में पढ़ाए जाने वाले विषय।"],
        bo: ["སློབ་ཚན།", "འཛིན་རིམ་འདིར་སློབ་ཁྲིད་བྱེད་པའི་སློབ་ཚན།"],
      },
      {
        target: "[data-tour='class-sessions']",
        en: ["Sessions held", "Classroom sessions for this class, most recent first."],
        hi: ["आयोजित सत्र", "इस कक्षा के कक्षा सत्र, सबसे नए पहले।"],
        bo: ["བྱས་ཟིན་པའི་དུས་ཚོད།", "འཛིན་གྲྭ་འདིའི་དུས་ཚོད། གསར་ཤོས་སྔོན་དུ།"],
      },
      {
        target: "[data-testid='session-videos']",
        roles: TEACHER_OR_ADMIN,
        en: ["Videos", "Lesson videos from this class. You can add one for a session."],
        hi: ["वीडियो", "इस कक्षा के पाठ वीडियो। किसी सत्र के लिए वीडियो जोड़ सकते हैं।"],
        bo: ["བརྙན་ཕབ།", "འཛིན་གྲྭ་འདིའི་སློབ་ཁྲིད་བརྙན་ཕབ། དུས་ཚོད་ཅིག་གི་ཆེད་དུ་སྣོན་ཆོག"],
      },
      {
        target: "[data-tour='class-details']",
        en: ["Details", "School, grade, stage, number of students and class teacher."],
        hi: ["विवरण", "विद्यालय, कक्षा, स्तर, विद्यार्थियों की संख्या और कक्षा शिक्षक।"],
        bo: ["ཞིབ་ཕྲ།", "སློབ་གྲྭ། འཛིན་རིམ། སློབ་རིམ། སློབ་ཕྲུག་གྲངས། འཛིན་གྲྭའི་དགེ་རྒན།"],
      },
      {
        target: "[data-tour='class-roster']",
        roles: TEACHER_OR_ADMIN,
        en: ["Student list", "View learners opens the class list. Opening it is recorded."],
        hi: ["विद्यार्थी सूची", "शिक्षार्थी देखें से कक्षा की सूची खुलती है। इसे खोलना दर्ज होता है।"],
        bo: ["སློབ་ཕྲུག་ཐོ།", "སློབ་མ་ལྟ། ཡིས་འཛིན་གྲྭའི་ཐོ་ཁ་ཕྱེ། ཁ་ཕྱེ་བ་ཐོ་འགོད་བྱེད།"],
      },
      {
        target: "[data-tour='class-roster']",
        roles: ["observer", "mentor"],
        en: ["Student list", "The full list is private, so it is not shown to you."],
        hi: ["विद्यार्थी सूची", "पूरी सूची निजी है, इसलिए आपको नहीं दिखाई जाती।"],
        bo: ["སློབ་ཕྲུག་ཐོ།", "ཐོ་ཆ་ཚང་སྒེར་གྱི་ཡིན་པས་ཁྱེད་ལ་མི་སྟོན།"],
      },
    ],
  },
  {
    id: "staff-repo-learners",
    route: "/repo/class/[id]/learners",
    roles: TEACHER_OR_ADMIN,
    steps: [
      {
        target: "h1",
        en: ["Learners", "The students of this class. This is private, and each view is recorded."],
        hi: ["शिक्षार्थी", "इस कक्षा के विद्यार्थी। यह निजी जानकारी है और हर बार देखना दर्ज होता है।"],
        bo: ["སློབ་མ།", "འཛིན་གྲྭ་འདིའི་སློབ་ཕྲུག སྒེར་གྱི་ཡིན། ལྟ་ཐེངས་རེ་རེ་ཐོ་འགོད་བྱེད།"],
      },
      {
        target: "[data-tour='learners-table']",
        en: ["The list", "Roll number, name, section, age, guardian, attendance and status. Up to 80 students are shown."],
        hi: ["सूची", "रोल नंबर, नाम, सेक्शन, आयु, अभिभावक, उपस्थिति और स्थिति। अधिकतम 80 विद्यार्थी दिखते हैं।"],
        bo: ["ཐོ།", "ཐོ་ཨང་། མིང་། ཚན་པ། ལོ། ཕ་མའམ་བདག་པོ། ཚོགས་འཛུལ། གནས་སྟངས། སློབ་ཕྲུག་ ༨༠ བར་སྟོན།"],
      },
    ],
  },

  // ---------------- My teaching ----------------
  {
    id: "staff-teaching",
    route: "/teaching",
    roles: TEACHER,
    steps: [
      {
        target: "[data-tour='teaching-stats']",
        en: ["Your work at a glance", "Each box counts one part of your teaching. Tap a box to open it."],
        hi: ["आपका काम एक नज़र में", "हर बॉक्स आपके शिक्षण का एक हिस्सा गिनता है। खोलने के लिए दबाएँ।"],
        bo: ["ཁྱེད་ཀྱི་ལས་ཀ་མདོར་བསྡུས།", "སྒྲོམ་རེ་རེས་སློབ་ཁྲིད་ཀྱི་ཆ་ཤས་གཅིག་རྩིས། ཁ་ཕྱེ་བར་མནན།"],
      },
      {
        target: "#tour-teaching-returned",
        en: ["Sent back to you", "Work an approver returned, with their comment. Open and fix takes you to it."],
        hi: ["आपको वापस भेजे गए", "स्वीकृति देने वाले का लौटाया काम, टिप्पणी के साथ। खोलें और सुधारें से वहाँ पहुँचें।"],
        bo: ["ཁྱེད་ལ་ཕྱིར་བསྐུར་བ།", "ཆོག་མཆན་སྤྲོད་མཁན་གྱིས་ཕྱིར་བསྐུར་བའི་ལས་ཀ་བསམ་འཆར་དང་བཅས། ཁ་ཕྱེ་ནས་བཟོ་བཅོས། ཀྱིས་དེར་འཁྲིད།"],
      },
      {
        target: "#tour-teaching-pending",
        en: ["Waiting for approval", "How much of your work is still with an approver."],
        hi: ["स्वीकृति की प्रतीक्षा में", "आपका कितना काम अभी स्वीकृति देने वाले के पास है।"],
        bo: ["ཆོག་མཆན་སྒུག་བཞིན།", "ཁྱེད་ཀྱི་ལས་ཀ་ག་ཚོད་ད་དུང་ཆོག་མཆན་སྒུག་བཞིན་ཡོད།"],
      },
    ],
  },
  {
    id: "staff-teaching-classes",
    route: "/teaching/classes",
    roles: TEACHER,
    steps: [
      {
        target: "#tour-classes-list",
        en: ["Your classes", "The classes you teach. Students opens the class list. Remove only takes the class off your list; its students and sessions are kept."],
        hi: ["आपकी कक्षाएँ", "आप जिन कक्षाओं को पढ़ाते हैं। विद्यार्थी से सूची खुलती है। हटाएँ से कक्षा केवल आपकी सूची से हटती है; विद्यार्थी और सत्र बने रहते हैं।"],
        bo: ["ཁྱེད་ཀྱི་འཛིན་གྲྭ།", "ཁྱེད་ཀྱིས་སློབ་ཁྲིད་བྱེད་པའི་འཛིན་གྲྭ། སློབ་ཕྲུག་ཀྱིས་ཐོ་ཁ་ཕྱེ། འདོར། གྱིས་ཁྱེད་ཀྱི་ཐོ་ལས་ཁོ་ན་འདོར། སློབ་ཕྲུག་དང་དུས་ཚོད་ཉར།"],
      },
      {
        target: "#tour-classes-add",
        en: ["Add a class", "Choose the grade, and if you wish a section and subject, then press Add class."],
        hi: ["कक्षा जोड़ें", "कक्षा चुनें, चाहें तो सेक्शन और विषय भी, फिर कक्षा जोड़ें दबाएँ।"],
        bo: ["འཛིན་གྲྭ་སྣོན།", "འཛིན་རིམ་དང་དགོས་ན་ཚན་པ་དང་སློབ་ཚན་འདེམས་ནས་འཛིན་གྲྭ་སྣོན། མནན།"],
      },
    ],
  },
  {
    id: "staff-teaching-students",
    route: "/teaching/students",
    roles: TEACHER,
    steps: [
      {
        target: "[id^='class-']",
        en: ["One class", "Its students. Edit changes a student's details. Remove student takes them off the class list; past attendance and marks are kept."],
        hi: ["एक कक्षा", "इसके विद्यार्थी। संपादित करें से जानकारी बदलें। विद्यार्थी हटाएँ से नाम कक्षा सूची से हटता है; पुरानी उपस्थिति और अंक बने रहते हैं।"],
        bo: ["འཛིན་གྲྭ་གཅིག", "དེའི་སློབ་ཕྲུག བསྒྱུར་བཅོས། ཀྱིས་གནས་ཚུལ་བསྒྱུར། སློབ་ཕྲུག་འདོར། གྱིས་འཛིན་གྲྭའི་ཐོ་ལས་འདོར། སྔར་གྱི་ཚོགས་འཛུལ་དང་ཐོབ་སྐར་ཉར།"],
      },
      {
        target: "[data-tour='students-add']",
        en: ["Add a student", "Add one student to this class."],
        hi: ["विद्यार्थी जोड़ें", "इस कक्षा में एक विद्यार्थी जोड़ें।"],
        bo: ["སློབ་ཕྲུག་སྣོན།", "འཛིན་གྲྭ་འདིར་སློབ་ཕྲུག་གཅིག་སྣོན།"],
      },
      {
        target: "#tour-students-csv",
        en: ["Add many at once", "Press Download template, fill it in, then choose the file and press Upload students."],
        hi: ["कई एक साथ जोड़ें", "टेम्पलेट डाउनलोड करें, उसे भरें, फिर फ़ाइल चुनकर विद्यार्थी अपलोड करें दबाएँ।"],
        bo: ["མང་པོ་མཉམ་དུ་སྣོན།", "དཔེ་ཕབ་ལེན། མནན་ནས་བཀང་། དེ་ནས་ཡིག་ཆ་འདེམས་ཏེ་སློབ་ཕྲུག་སྤྲོད། མནན།"],
      },
    ],
  },
  {
    id: "staff-teaching-progress",
    route: "/teaching/progress",
    roles: TEACHER,
    steps: [
      {
        target: "[data-tour='progress-order']",
        en: ["Order the lists", "By roll number, or lowest attendance first."],
        hi: ["क्रम चुनें", "रोल नंबर से, या सबसे कम उपस्थिति पहले।"],
        bo: ["གོ་རིམ་འདེམས།", "ཐོ་ཨང་། ཡང་ན་ཚོགས་འཛུལ་ཆུང་ཤོས་སྔོན་དུ།"],
      },
      {
        target: "[id^='class-']",
        en: ["One class", "Class figures, then each student's attendance and marks. Low attendance is labelled."],
        hi: ["एक कक्षा", "पहले कक्षा के आँकड़े, फिर हर विद्यार्थी की उपस्थिति और अंक। कम उपस्थिति पर लेबल लगता है।"],
        bo: ["འཛིན་གྲྭ་གཅིག", "འཛིན་གྲྭའི་གྲངས་ཀ དེ་ནས་སློབ་ཕྲུག་རེ་རེའི་ཚོགས་འཛུལ་དང་ཐོབ་སྐར། ཚོགས་འཛུལ་དམའ་བར་རྟགས་ཡོད།"],
      },
      {
        target: "[data-tour='progress-rules']",
        en: ["How it is counted", "This box explains how each number is worked out."],
        hi: ["गिनती कैसे होती है", "यह बॉक्स बताता है कि हर संख्या कैसे निकलती है।"],
        bo: ["རྩིས་སྟངས།", "སྒྲོམ་འདིས་གྲངས་རེ་རེ་གང་ལྟར་བརྩིས་པ་འགྲེལ།"],
      },
    ],
  },
  {
    id: "staff-teaching-sessions",
    route: "/teaching/sessions",
    roles: TEACHER,
    steps: [
      {
        target: "#tour-sessions-plan",
        en: ["Plan a session", "Press Plan a session, fill in the class, subject and date, then Create session."],
        hi: ["सत्र की योजना", "सत्र की योजना बनाएँ दबाएँ, कक्षा, विषय और तारीख़ भरें, फिर सत्र बनाएँ।"],
        bo: ["དུས་ཚོད་འཆར་གཞི།", "དུས་ཚོད་ཀྱི་འཆར་གཞི་བཀོད། མནན། འཛིན་གྲྭ། སློབ་ཚན། ཟླ་ཚེས་བཀང་ནས་དུས་ཚོད་བཟོ། མནན།"],
      },
      {
        target: "#tour-sessions-upcoming",
        en: ["Upcoming", "Sessions still to come. Open one to change it or take attendance."],
        hi: ["आगामी", "आने वाले सत्र। बदलने या उपस्थिति लेने के लिए कोई खोलें।"],
        bo: ["མ་འོངས་པ།", "ཡོང་རྒྱུའི་དུས་ཚོད། བསྒྱུར་བའམ་ཚོགས་འཛུལ་ལེན་པར་ཁ་ཕྱེ།"],
      },
      {
        target: "#tour-sessions-past",
        en: ["Past", "Earlier sessions, with their status and whether they are approved."],
        hi: ["पिछले", "पहले के सत्र, उनकी स्थिति और स्वीकृति के साथ।"],
        bo: ["སྔོན་མ།", "སྔོན་གྱི་དུས་ཚོད། གནས་སྟངས་དང་ཆོག་མཆན་བཅས།"],
      },
    ],
  },
  {
    id: "staff-teaching-session",
    route: "/teaching/sessions/[id]",
    roles: TEACHER_OR_ADMIN,
    steps: [
      {
        target: "[data-tour='session-steps']",
        en: ["Session progress", "Plan, Attendance, Video and Approval: this shows how far the session has got."],
        hi: ["सत्र कहाँ पहुँचा", "योजना, उपस्थिति, वीडियो और स्वीकृति: यह बताता है कि सत्र कितना आगे बढ़ा।"],
        bo: ["དུས་ཚོད་ཀྱི་འཕེལ་རིམ།", "འཆར་གཞི། ཚོགས་འཛུལ། བརྙན་ཕབ། ཆོག་མཆན། དུས་ཚོད་གང་དུ་སླེབས་པ་སྟོན།"],
      },
      {
        target: "[data-tour='session-approval']",
        roles: TEACHER,
        en: ["Approval", "When the session is ready, press Send for approval. While it waits and once approved, the session and attendance are locked."],
        hi: ["स्वीकृति", "सत्र तैयार होने पर स्वीकृति के लिए भेजें दबाएँ। प्रतीक्षा के दौरान और स्वीकृति के बाद सत्र और उपस्थिति बंद रहते हैं।"],
        bo: ["ཆོག་མཆན།", "དུས་ཚོད་གྲ་སྒྲིག་ཚར་ན་ཆོག་མཆན་ཆེད་ཕུལ། མནན། སྒུག་སྐབས་དང་ཆོག་མཆན་ཐོབ་རྗེས་དུས་ཚོད་དང་ཚོགས་འཛུལ་བསྒྱུར་མི་ཐུབ།"],
      },
      {
        target: "[data-tour='session-approval']",
        roles: ADMINS,
        en: ["Approval", "You can read this session but not change it. Open the approvals queue to decide."],
        hi: ["स्वीकृति", "आप यह सत्र पढ़ सकते हैं, बदल नहीं सकते। फ़ैसले के लिए स्वीकृतियों की सूची खोलें।"],
        bo: ["ཆོག་མཆན།", "དུས་ཚོད་འདི་ཀློག་ཆོག་ཀྱང་བསྒྱུར་མི་ཆོག ཐག་གཅོད་ཆེད་ཆོག་མཆན་གྱི་ཐོ་ཁ་ཕྱེ།"],
      },
      {
        target: "#tour-session-details",
        en: ["Session details", "Date, time, subject and notes. If the fields can be edited, press Save after changing them."],
        hi: ["सत्र का विवरण", "तारीख़, समय, विषय और टिप्पणियाँ। अगर खाने बदले जा सकते हों, तो बदलने के बाद सहेजें दबाएँ।"],
        bo: ["དུས་ཚོད་ཀྱི་ཞིབ་ཕྲ།", "ཟླ་ཚེས། དུས་ཚོད། སློབ་ཚན། ཟིན་བྲིས། བསྒྱུར་ཆོག་ན་བསྒྱུར་རྗེས་ཉར་ཚགས། མནན།"],
      },
      {
        target: "#tour-session-attendance",
        en: ["Attendance", "Each student's mark. When it is open for marking, choose a mark for each and press Save attendance."],
        hi: ["उपस्थिति", "हर विद्यार्थी का निशान। जब भरना खुला हो, हर एक के लिए निशान चुनें और उपस्थिति सहेजें दबाएँ।"],
        bo: ["ཚོགས་འཛུལ།", "སློབ་ཕྲུག་རེ་རེའི་རྟགས། འགེངས་ཆོག་སྐབས་རེ་རེར་རྟགས་འདེམས་ནས་ཚོགས་འཛུལ་ཉར་ཚགས། མནན།"],
      },
      {
        target: "[data-testid='session-videos']",
        en: ["Videos", "Videos of this lesson."],
        hi: ["वीडियो", "इस पाठ के वीडियो।"],
        bo: ["བརྙན་ཕབ།", "སློབ་ཁྲིད་འདིའི་བརྙན་ཕབ།"],
      },
    ],
  },
  {
    id: "staff-teaching-plans",
    route: "/teaching/plans",
    roles: TEACHER,
    steps: [
      {
        target: "#tour-plans-mine",
        en: ["My lesson plans", "Your plans and their approval state. Tap a name to open it."],
        hi: ["मेरी पाठ योजनाएँ", "आपकी योजनाएँ और उनकी स्वीकृति की स्थिति। खोलने के लिए नाम दबाएँ।"],
        bo: ["ངའི་སློབ་ཁྲིད་འཆར་གཞི།", "ཁྱེད་ཀྱི་འཆར་གཞི་དང་ཆོག་མཆན་གནས་སྟངས། ཁ་ཕྱེ་བར་མིང་མནན།"],
      },
      {
        target: "#tour-plans-new",
        en: ["Start a new plan", "Make a plan of your own from a blank form."],
        hi: ["नई योजना", "खाली फॉर्म से अपनी योजना बनाएँ।"],
        bo: ["འཆར་གཞི་གསར་པ།", "ཤོག་བྱང་སྟོང་པ་ནས་རང་གི་འཆར་གཞི་བཟོ།"],
      },
      {
        target: "#tour-plans-programme",
        en: ["Programme curriculum", "Ready-made outlines. Start my plan from this outline gives you your own copy to change."],
        hi: ["कार्यक्रम का पाठ्यक्रम", "तैयार रूपरेखाएँ। इस रूपरेखा से अपनी योजना शुरू करें से आपको बदलने के लिए अपनी प्रति मिलती है।"],
        bo: ["ལས་གཞིའི་སློབ་ཚན་རིམ་པ།", "གྲ་སྒྲིག་ཚར་བའི་སྡོམ་གཞི། སྡོམ་གཞི་འདི་ལས་ངའི་འཆར་གཞི་འགོ་འཛུགས། ཀྱིས་བསྒྱུར་ཆོག་པའི་རང་གི་འདྲ་བཤུས་སྤྲོད།"],
      },
    ],
  },
  {
    id: "staff-teaching-plan",
    route: "/teaching/plans/[id]",
    roles: TEACHER_OR_ADMIN,
    steps: [
      {
        target: "[data-tour='plan-programme']",
        en: ["Programme outline", "This outline belongs to the programme and cannot be changed here. A teacher can start their own plan from it."],
        hi: ["कार्यक्रम की रूपरेखा", "यह रूपरेखा कार्यक्रम की है और यहाँ बदली नहीं जा सकती। शिक्षक इससे अपनी योजना शुरू कर सकते हैं।"],
        bo: ["ལས་གཞིའི་སྡོམ་གཞི།", "སྡོམ་གཞི་འདི་ལས་གཞིའི་ཡིན་པས་འདིར་བསྒྱུར་མི་ཐུབ། དགེ་རྒན་གྱིས་འདི་ལས་རང་གི་འཆར་གཞི་འགོ་འཛུགས་ཆོག"],
      },
      {
        target: "[data-tour='plan-approval']",
        roles: TEACHER,
        en: ["Approval", "Add at least one lesson, then Send for approval. The plan is locked while it waits and once approved."],
        hi: ["स्वीकृति", "कम से कम एक पाठ जोड़ें, फिर स्वीकृति के लिए भेजें। प्रतीक्षा के दौरान और स्वीकृति के बाद योजना बंद रहती है।"],
        bo: ["ཆོག་མཆན།", "ཉུང་མཐར་སློབ་ཁྲིད་གཅིག་སྣོན་ནས་ཆོག་མཆན་ཆེད་ཕུལ། སྒུག་སྐབས་དང་ཆོག་མཆན་ཐོབ་རྗེས་བསྒྱུར་མི་ཐུབ།"],
      },
      {
        target: "[data-tour='plan-approval']",
        roles: ADMINS,
        en: ["Approval", "The plan's approval state and history. Decisions are made in Approvals."],
        hi: ["स्वीकृति", "योजना की स्वीकृति की स्थिति और इतिहास। फ़ैसले स्वीकृतियों में होते हैं।"],
        bo: ["ཆོག་མཆན།", "འཆར་གཞིའི་ཆོག་མཆན་གནས་སྟངས་དང་ལོ་རྒྱུས། ཐག་གཅོད་ཆོག་མཆན་ནང་བྱེད།"],
      },
      {
        target: "#tour-plan-details",
        roles: TEACHER,
        en: ["Plan details", "Change and press Save. Delete this plan removes the whole plan with its lessons and cannot be undone."],
        hi: ["योजना का विवरण", "बदलें और सहेजें दबाएँ। यह योजना हटाएँ पूरी योजना को पाठों सहित हटा देता है और वापस नहीं हो सकता।"],
        bo: ["འཆར་གཞིའི་ཞིབ་ཕྲ།", "བསྒྱུར་ནས་ཉར་ཚགས། མནན། འཆར་གཞི་འདི་བསུབ། ཀྱིས་སློབ་ཁྲིད་བཅས་འཆར་གཞི་ཡོངས་བསུབ། ཕྱིར་སློག་མི་ཐུབ།"],
      },
      {
        target: "#tour-plan-outcomes",
        en: ["Learning outcomes", "What students should be able to do by the end."],
        hi: ["अधिगम परिणाम", "अंत तक विद्यार्थी क्या कर सकें।"],
        bo: ["སློབ་སྦྱོང་གི་གྲུབ་འབྲས།", "མཇུག་ལ་སློབ་ཕྲུག་གིས་བྱེད་ཐུབ་དགོས་པ།"],
      },
      {
        target: "#tour-plan-lessons",
        roles: TEACHER,
        en: ["Lessons", "While the plan is open you can add, reorder and edit lessons. Delete lesson removes it at once, without asking again."],
        hi: ["पाठ", "योजना खुली रहते पाठ जोड़ें, क्रम बदलें और संपादित करें। पाठ हटाएँ तुरंत हटा देता है, दोबारा नहीं पूछता।"],
        bo: ["སློབ་ཁྲིད།", "འཆར་གཞི་ཁ་ཕྱེ་སྐབས་སློབ་ཁྲིད་སྣོན། གོ་རིམ་བསྒྱུར། བཅོས་ཆོག སློབ་ཁྲིད་བསུབ། ཀྱིས་ཡང་བསྐྱར་མི་དྲི་བར་དེ་མ་ཐག་བསུབ།"],
      },
      {
        target: "#tour-plan-lessons",
        roles: ADMINS,
        en: ["Lessons", "The lessons of this plan in order."],
        hi: ["पाठ", "इस योजना के पाठ, क्रम से।"],
        bo: ["སློབ་ཁྲིད།", "འཆར་གཞི་འདིའི་སློབ་ཁྲིད་གོ་རིམ་ལྟར།"],
      },
    ],
  },
  {
    id: "staff-marks",
    route: "/teaching/marks",
    roles: TEACHER_OR_ADMIN,
    steps: [
      {
        target: "h1",
        roles: ADMINS,
        en: ["Teachers' marks", "Tests and marks that teachers have recorded. You can read them; decisions are made in Approvals."],
        hi: ["शिक्षकों के अंक", "शिक्षकों की दर्ज की हुई परीक्षाएँ और अंक। आप इन्हें पढ़ सकते हैं; फ़ैसले स्वीकृतियों में होते हैं।"],
        bo: ["དགེ་རྒན་གྱི་ཐོབ་སྐར།", "དགེ་རྒན་གྱིས་ཐོ་འགོད་བྱས་པའི་ཚོད་ལྟ་དང་ཐོབ་སྐར། ཁྱེད་ཀྱིས་ཀློག་ཆོག ཐག་གཅོད་ཆོག་མཆན་ནང་བྱེད།"],
      },
      {
        target: "[data-testid='marks-list'], [data-testid='marks-empty']",
        en: ["Assessments", "Each entry shows the test, class, total marks and its status. Open one to see the marks."],
        hi: ["आकलन", "हर प्रविष्टि में परीक्षा, कक्षा, कुल अंक और स्थिति है। अंक देखने के लिए खोलें।"],
        bo: ["ཚོད་དཔག", "རེ་རེར་ཚོད་ལྟ། འཛིན་གྲྭ། སྐར་ཚང་། གནས་སྟངས་ཡོད། ཐོབ་སྐར་ལྟ་བར་ཁ་ཕྱེ།"],
      },
      {
        target: "[data-testid='new-assessment-form']",
        roles: TEACHER,
        en: ["New assessment", "Fill in the test's details, then press Create and enter marks."],
        hi: ["नया आकलन", "परीक्षा की जानकारी भरें, फिर बनाएँ और अंक दर्ज करें दबाएँ।"],
        bo: ["ཚོད་དཔག་གསར་པ།", "ཚོད་ལྟའི་གནས་ཚུལ་བཀང་ནས་བཟོས་ནས་ཐོབ་སྐར་འགོད། མནན།"],
      },
    ],
  },
  {
    id: "staff-marks-assessment",
    route: "/teaching/marks/[id]",
    roles: TEACHER_OR_ADMIN,
    steps: [
      {
        target: "[data-testid='assessment-status']",
        en: ["Status", "Where these marks are: still a draft, waiting, approved or returned."],
        hi: ["स्थिति", "ये अंक कहाँ हैं: अभी मसौदा, प्रतीक्षा में, स्वीकृत या लौटाए गए।"],
        bo: ["གནས་སྟངས།", "ཐོབ་སྐར་འདི་དག་གང་དུ་ཡོད། ཟིན་བྲིས། སྒུག་བཞིན། ཆོག་མཆན་ཐོབ། ཕྱིར་བསྐུར།"],
      },
      {
        target: "[data-testid='assessment-feedback']",
        en: ["Why it came back", "The approver's comment. Make the changes and send it again."],
        hi: ["क्यों लौटा", "स्वीकृति देने वाले की टिप्पणी। बदलाव करके दोबारा भेजें।"],
        bo: ["ཕྱིར་བསྐུར་བའི་རྒྱུ་མཚན།", "ཆོག་མཆན་སྤྲོད་མཁན་གྱི་བསམ་འཆར། བཅོས་ནས་ཡང་བསྐྱར་ཕུལ།"],
      },
      {
        target: "[data-testid='marks-editor']",
        en: ["Enter marks", "Type each student's mark or tick Absent, add a remark if you like, then press Save marks."],
        hi: ["अंक भरें", "हर विद्यार्थी का अंक लिखें या अनुपस्थित पर निशान लगाएँ, चाहें तो टिप्पणी जोड़ें, फिर अंक सहेजें दबाएँ।"],
        bo: ["ཐོབ་སྐར་འགོད།", "སློབ་ཕྲུག་རེ་རེའི་སྐར་འབྲི་བའམ་ཚོགས་འཛུལ་མ་བྱས་ལ་རྟགས་རྒྱག དགོས་ན་མཆན་སྣོན། དེ་ནས་ཐོབ་སྐར་ཉར་ཚགས། མནན།"],
      },
      {
        target: "[data-testid='assessment-marks']",
        en: ["The marks", "A read-only table of marks, percentages and grades."],
        hi: ["अंक तालिका", "अंक, प्रतिशत और ग्रेड की तालिका, केवल पढ़ने के लिए।"],
        bo: ["ཐོབ་སྐར་རེའུ་མིག", "སྐར། བརྒྱ་ཆ། རིམ་པའི་རེའུ་མིག ཀློག་ཁོ་ན།"],
      },
      {
        target: "[data-testid='submit-assessment-form']",
        en: ["Send for approval", "Save your marks first. Once sent, they are locked until an approver decides."],
        hi: ["स्वीकृति के लिए भेजें", "पहले अंक सहेजें। भेजने के बाद फ़ैसला होने तक अंक बंद रहते हैं।"],
        bo: ["ཆོག་མཆན་ཆེད་ཕུལ།", "སྔོན་ལ་ཐོབ་སྐར་ཉར་ཚགས་གནང་། ཕུལ་རྗེས་ཐག་མ་ཆོད་བར་བསྒྱུར་མི་ཐུབ།"],
      },
      {
        target: "[data-testid='assessment-details-form']",
        en: ["Change the details", "Correct the title, date or other details of this assessment here."],
        hi: ["विवरण बदलें", "इस आकलन का शीर्षक, तारीख़ या अन्य जानकारी यहाँ ठीक करें।"],
        bo: ["ཞིབ་ཕྲ་བསྒྱུར།", "ཚོད་དཔག་འདིའི་མིང་དང་ཟླ་ཚེས་སོགས་འདིར་བཅོས།"],
      },
    ],
  },

  // ---------------- Training ----------------
  {
    id: "staff-training",
    route: "/training",
    steps: [
      {
        target: "h1",
        en: ["Training", "The training sessions you have a duty at. Upcoming ones come first."],
        hi: ["प्रशिक्षण", "वे प्रशिक्षण सत्र जिनमें आपका कोई कार्य है। आगामी सत्र पहले हैं।"],
        bo: ["སྦྱོང་བརྡར།", "ཁྱེད་ལ་ལས་འགན་ཡོད་པའི་སྦྱོང་བརྡར་དུས་ཚོད། མ་འོངས་པ་སྔོན་དུ།"],
      },
      {
        target: "[data-session-id]",
        en: ["One session", "Its date, programme and your duty at it. The buttons below depend on that duty."],
        hi: ["एक सत्र", "तारीख़, कार्यक्रम और उसमें आपका कार्य। नीचे के बटन उसी कार्य पर निर्भर हैं।"],
        bo: ["དུས་ཚོད་གཅིག", "ཟླ་ཚེས། ལས་གཞི། ཁྱེད་ཀྱི་ལས་འགན། འོག་གི་མཐེབ་གནོན་ལས་འགན་དེར་རག་ལས།"],
      },
      {
        target: "[data-session-id] a[href^='/attendance/']",
        en: ["View attendance", "See who attended this session."],
        hi: ["उपस्थिति देखें", "देखें कि इस सत्र में कौन आया।"],
        bo: ["ཡོད་མེད་ལ་ལྟ།", "དུས་ཚོད་འདིར་སུ་འབྱོར་བ་ལྟ།"],
      },
      {
        target: "[data-session-id] a[href^='/training/material/']",
        en: ["Session material", "The modules and readings for the session you teach."],
        hi: ["सत्र की सामग्री", "आप जो सत्र पढ़ाते हैं उसके मॉड्यूल और पठन सामग्री।"],
        bo: ["དུས་ཚོད་ཀྱི་སློབ་རྒྱུ།", "ཁྱེད་ཀྱིས་སློབ་ཁྲིད་བྱེད་པའི་དུས་ཚོད་ཀྱི་ལེ་ཚན་དང་ཀློག་དེབ།"],
      },
      {
        target: "[data-session-id] a[href^='/training/observe/']",
        en: ["Observe the training", "Write your feedback on the trainers at this session."],
        hi: ["प्रशिक्षण का अवलोकन करें", "इस सत्र के प्रशिक्षकों पर अपनी प्रतिक्रिया लिखें।"],
        bo: ["སྦྱོང་བརྡར་ལ་ལྟ་རྟོག", "དུས་ཚོད་འདིའི་སྦྱོང་བརྡར་བའི་སྐོར་ཁྱེད་ཀྱི་བསམ་འཆར་འབྲི།"],
      },
      {
        target: "a[href='/approvals?type=assignment_submission']",
        en: ["Work to review", "Opens the assignments that are waiting for your review."],
        hi: ["समीक्षा का काम", "आपकी समीक्षा की प्रतीक्षा में पड़े असाइनमेंट खुलते हैं।"],
        bo: ["ཞིབ་བཤེར་བྱ་རྒྱུ།", "ཁྱེད་ཀྱི་ཞིབ་བཤེར་སྒུག་བཞིན་པའི་ལས་བྱ་ཁ་ཕྱེ།"],
      },
    ],
  },
  {
    id: "staff-training-material",
    route: "/training/material/[sessionId]",
    steps: [
      {
        target: "[data-tour='material-modules']",
        en: ["Modules", "The modules with their aims and lessons, to prepare from. You can read them only."],
        hi: ["मॉड्यूल", "तैयारी के लिए मॉड्यूल, उनके उद्देश्य और पाठ। इन्हें केवल पढ़ा जा सकता है।"],
        bo: ["ལེ་ཚན།", "གྲ་སྒྲིག་ཆེད་ལེ་ཚན་དང་དམིགས་ཡུལ། སློབ་ཁྲིད། ཀློག་ཁོ་ན།"],
      },
      {
        target: "[data-tour='material-readings']",
        en: ["Readings", "Extra reading for the session. Open the link shows one on another website."],
        hi: ["पठन सामग्री", "सत्र के लिए अतिरिक्त पढ़ाई। लिंक खोलें से वह दूसरी वेबसाइट पर खुलती है।"],
        bo: ["ཀློག་དེབ།", "དུས་ཚོད་ཀྱི་ཀློག་རྒྱུ་ཁ་སྣོན། སྦྲེལ་ཐག་ཁ་ཕྱེ། ཡིས་དྲ་ཚིགས་གཞན་ནས་སྟོན།"],
      },
    ],
  },
  {
    id: "staff-training-observe",
    route: "/training/observe/[sessionId]",
    steps: [
      {
        target: "[data-observed-id]",
        en: ["One card per trainer", "Write under Delivery, Pedagogy, Content and the other headings. Fill what you can."],
        hi: ["हर प्रशिक्षक का एक कार्ड", "प्रस्तुतीकरण, शिक्षण-पद्धति, विषय-वस्तु और अन्य शीर्षकों के नीचे लिखें। जितना हो सके भरें।"],
        bo: ["སྦྱོང་བརྡར་བ་རེར་ཤོག་བྱང་གཅིག", "འགྲེལ་བཤད། སློབ་ཁྲིད་ཐབས་ལམ། ནང་དོན་སོགས་ཀྱི་འོག་ཏུ་འབྲི། གང་ཐུབ་བཀང་།"],
      },
      {
        target: "[data-tour='observe-actions']",
        en: ["Save or submit", "Save draft lets you carry on later. Submit is final and cannot be changed; write something in at least one box first."],
        hi: ["सहेजें या जमा करें", "मसौदा सहेजें से बाद में जारी रखें। जमा करें अंतिम है, बदला नहीं जा सकता; पहले कम से कम एक खाने में लिखें।"],
        bo: ["ཉར་བའམ་ཕུལ།", "ཟིན་བྲིས་ཉར་ཚགས། བྱས་ན་རྗེས་སུ་མུ་མཐུད་ཆོག ཕུལ། ནི་མཐའ་མ་ཡིན་པས་བསྒྱུར་མི་ཐུབ། སྔོན་ལ་ས་སྟོང་གཅིག་ལ་འབྲི།"],
      },
    ],
  },
  // ---------------- The workbook as a trainer reads it (spec 174) ----------------
  {
    id: "cohort-workbook",
    route: "/programmes/cohort-workbook",
    steps: [
      {
        target: "h1",
        en: ["Workbook for trainers", "Read the published activities your cohorts have been given. No participant work is shown."],
        hi: ["प्रशिक्षकों के लिए कार्यपुस्तिका", "आपके समूहों को दी गई प्रकाशित गतिविधियाँ पढ़ें। किसी प्रतिभागी का काम नहीं दिखता।"],
        bo: ["སྦྱོང་སྟོན་པའི་ལས་དེབ།", "ཁྱེད་ཀྱི་ཚོགས་པར་སྤྲད་པའི་འགྲེམས་སྤེལ་བྱས་པའི་བྱེད་སྒོ་ཀློག མཉམ་ཞུགས་པའི་ལས་ཀ་མི་སྟོན།"],
      },
      {
        target: "[data-tour='trainer-cohort']",
        en: ["Your cohorts", "Activities are listed under each cohort. Choose one to read it."],
        hi: ["आपके समूह", "हर समूह के नीचे उसकी गतिविधियाँ हैं। पढ़ने के लिए एक चुनें।"],
        bo: ["ཁྱེད་ཀྱི་ཚོགས་པ།", "ཚོགས་པ་རེའི་འོག་ཏུ་བྱེད་སྒོ་ཡོད། ཀློག་པར་གཅིག་འདེམས།"],
      },
      {
        target: "[data-preview]",
        en: ["As a participant sees it", "Move through the parts. Nothing you press here is saved."],
        hi: ["प्रतिभागी को जैसा दिखता है", "हिस्सों में आगे-पीछे जाएँ। यहाँ दबाया हुआ कुछ भी सहेजा नहीं जाता।"],
        bo: ["མཉམ་ཞུགས་པར་ཇི་ལྟར་མངོན་པ།", "ཆ་ཤས་བརྒྱུད་དེ་འགྲོ། འདིར་མནན་པ་གང་ཡང་མི་ཉར།"],
      },
      {
        target: "[data-tour='trainer-back']",
        en: ["Back to the list", "Return to your cohorts and their activities."],
        hi: ["सूची पर वापस", "अपने समूहों और उनकी गतिविधियों पर लौटें।"],
        bo: ["ཐོ་ལ་ཕྱིར་ལོག", "ཁྱེད་ཀྱི་ཚོགས་པ་དང་བྱེད་སྒོར་ལོག"],
      },
    ],
  },
  // ---------------- A trainer reviews ASCEND work (cycle 1) ----------------
  {
    id: "programme-review",
    route: "/programmes/review",
    steps: [
      {
        target: "h1",
        en: ["Review", "Your cohort's tasks, one word for each person and task. A review is not a mark."],
        hi: ["समीक्षा", "आपके समूह के कार्य, हर व्यक्ति और कार्य के लिए एक शब्द। समीक्षा अंक नहीं है।"],
        bo: ["བསྐྱར་ཞིབ།", "ཁྱེད་ཀྱི་ཚོགས་པའི་ལས་འགན། མི་རེ་དང་ལས་འགན་རེར་ཚིག་རེ། བསྐྱར་ཞིབ་ནི་སྐར་གྲངས་མིན།"],
      },
      {
        target: "[data-tour='review-filters']",
        en: ["Narrow the list", "Choose one task, or tick Not looked at yet, then press Show."],
        hi: ["सूची छोटी करें", "कोई एक कार्य चुनें, या अभी तक नहीं देखे गए पर निशान लगाएँ, फिर दिखाएँ दबाएँ।"],
        bo: ["ཐོ་ཐུང་དུ་གཏོང་།", "ལས་འགན་གཅིག་འདེམས། ཡང་ན་ད་དུང་མ་བལྟས་པར་རྟགས་རྒྱོབ་ནས་སྟོན་ནོན།"],
      },
      {
        target: "[data-tour='review-person']",
        en: ["One person", "Press a task to read what was sent. You never see drafts or private notes."],
        hi: ["एक व्यक्ति", "जमा किया गया काम पढ़ने के लिए कार्य दबाएँ। मसौदे और निजी टिप्पणियाँ आपको कभी नहीं दिखतीं।"],
        bo: ["མི་གཅིག", "ཕུལ་བ་ཀློག་པར་ལས་འགན་ནོན། ཟིན་བྲིས་དང་སྒེར་གྱི་མཆན་ནམ་ཡང་མི་མཐོང་།"],
      },
    ],
  },
  {
    id: "programme-review-work",
    route: "/programmes/review/[enrolment]/[activity]",
    steps: [
      {
        target: "h1",
        en: ["One task of one person", "Read what was sent. Private parts are never shown here."],
        hi: ["एक व्यक्ति का एक कार्य", "जमा किया गया काम पढ़ें। निजी हिस्से यहाँ कभी नहीं दिखते।"],
        bo: ["མི་གཅིག་གི་ལས་འགན་གཅིག", "ཕུལ་བ་ཀློག སྒེར་གྱི་ཆ་ཤས་འདིར་ནམ་ཡང་མི་སྟོན།"],
      },
      {
        target: "[data-tour='review-action']",
        en: ["Say you have read it", "Press Mark as reviewed or Acknowledge, then Save. It cannot be changed later."],
        hi: ["बताएँ कि आपने पढ़ लिया", "समीक्षा या देख लिया वाला बटन दबाएँ, फिर सहेजें। इसे बाद में बदला नहीं जा सकता।"],
        bo: ["ཀློགས་ཟིན་པ་སྟོན།", "བསྐྱར་ཞིབ་བམ་མཐོང་རྟགས་ཀྱི་མཐེབ་གནོན་ནོན་ནས་ཉར་ཚགས་བྱེད། རྗེས་སུ་བསྒྱུར་མི་ཐུབ།"],
      },
      {
        target: "[data-tour='review-back']",
        en: ["Back to the list", "Return to your cohort and choose the next one."],
        hi: ["सूची पर वापस", "अपने समूह पर लौटें और अगला चुनें।"],
        bo: ["ཐོ་ལ་ཕྱིར་ལོག", "ཁྱེད་ཀྱི་ཚོགས་པར་ལོག་ནས་རྗེས་མ་འདེམས།"],
      },
    ],
  },
];
