// The words AROUND the approved consent text on the participant's page: notices,
// button, error messages. Always English and Hindi together, whatever language
// the rest of the site is in (the consent section stays English-first, AP-K, and
// the approved form is bilingual). Not part of the hashed instrument: the form's
// own text is in consent-form-content.ts.
//
// Hindi here is an engineer's draft beside the approved wording; the programme
// owner has it to review before release (decisions R-04).

export type Pair = { readonly en: string; readonly hi: string };

export const CONSENT_CHROME = {
  typedNotice: {
    en: "This is a typed acknowledgement. Typing your name and ticking each box records your consent here. It is not a handwritten signature and is not legally equivalent to one. If you prefer to sign on paper, upload the signed paper form on your programme page instead.",
    hi: "यह एक टाइप की गई स्वीकृति है। अपना नाम टाइप करने और प्रत्येक बॉक्स पर सही का निशान लगाने से आपकी सहमति यहाँ दर्ज होती है। यह हस्तलिखित हस्ताक्षर नहीं है और कानूनी रूप से उसके समतुल्य नहीं है। यदि आप कागज़ पर हस्ताक्षर करना चाहते हैं, तो अपने कार्यक्रम पृष्ठ पर हस्ताक्षरित कागज़ी प्रपत्र अपलोड करें।",
  },
  prefillNote: {
    en: "Some details are filled in from your profile. Please check them and correct anything that is wrong.",
    hi: "कुछ विवरण आपकी प्रोफ़ाइल से भरे गए हैं। कृपया उन्हें जाँचें और जो गलत हो उसे सुधारें।",
  },
  yes: { en: "Yes", hi: "हाँ" },
  no: { en: "No", hi: "नहीं" },
  details: { en: "Details", hi: "विवरण" },
  nameTyped: { en: "Your full name (typed)", hi: "आपका पूरा नाम (टाइप किया हुआ)" },
  date: { en: "Date (recorded automatically)", hi: "दिनांक (अपने-आप दर्ज)" },
  place: { en: "Place", hi: "स्थान" },
  submit: { en: "Submit consent", hi: "सहमति जमा करें" },
  fixFields: { en: "Please correct the marked fields.", hi: "कृपया चिह्नित स्थानों को सुधारें।" },
  errors: {
    required: { en: "This is required.", hi: "यह आवश्यक है।" },
    invalid: { en: "Please check this value.", hi: "कृपया इस मान की जाँच करें।" },
    too_long: { en: "This is too long.", hi: "यह बहुत लंबा है।" },
    must_agree: { en: "Please tick “I agree” to continue.", hi: "आगे बढ़ने के लिए कृपया “मैं सहमत हूँ” पर सही का निशान लगाएँ।" },
  },
  submitErrors: {
    forbidden: { en: "Only a participant can fill in this form with her own login.", hi: "यह प्रपत्र केवल प्रतिभागी अपने स्वयं के लॉगिन से भर सकते हैं।" },
    not_found: { en: "No participant profile was found for your login.", hi: "आपके लॉगिन के लिए कोई प्रतिभागी प्रोफ़ाइल नहीं मिली।" },
    not_enrolled: {
      en: "You are not enrolled in ASCEND at the moment, so the form is closed. Please contact your programme team.",
      hi: "आप इस समय ASCEND में नामांकित नहीं हैं, इसलिए प्रपत्र बंद है। कृपया अपनी कार्यक्रम टीम से संपर्क करें।",
    },
    conflict: { en: "A consent form is already on file for you.", hi: "आपका सहमति प्रपत्र पहले से दर्ज है।" },
    failed: { en: "The form could not be saved. Please try again.", hi: "प्रपत्र सहेजा नहीं जा सका। कृपया पुनः प्रयास करें।" },
  },
  record: {
    heading: { en: "Your submitted consent", hi: "आपकी जमा की गई सहमति" },
    submittedOn: { en: "Submitted on", hi: "जमा करने की तिथि" },
    typedName: { en: "Typed name", hi: "टाइप किया गया नाम" },
    agreed: { en: "I agree", hi: "मैं सहमत हूँ" },
    status: {
      received: { en: "Submitted. The programme team will review it.", hi: "जमा हो गया। कार्यक्रम टीम इसकी समीक्षा करेगी।" },
      verified: { en: "Submitted and verified by the programme team.", hi: "जमा हो गया और कार्यक्रम टीम द्वारा सत्यापित है।" },
    },
  },
  rejected: {
    en: "The programme team could not accept your earlier form. You can fill it in again below.",
    hi: "कार्यक्रम टीम आपका पिछला प्रपत्र स्वीकार नहीं कर सकी। आप नीचे उसे फिर से भर सकते हैं।",
  },
  paperOnFile: {
    en: "A paper consent form is already on file for you. You do not need to fill this form in.",
    hi: "आपका कागज़ी सहमति प्रपत्र पहले से दर्ज है। आपको यह प्रपत्र भरने की आवश्यकता नहीं है।",
  },
  back: { en: "Back to my programme", hi: "मेरे कार्यक्रम पर वापस जाएँ" },
  fillOnline: { en: "Fill in the consent form online", hi: "सहमति प्रपत्र ऑनलाइन भरें" },
  viewRecord: { en: "View the form you submitted", hi: "आपके द्वारा जमा किया गया प्रपत्र देखें" },
  unavailable: {
    en: "The form cannot be shown right now because the view could not be recorded. Please try again in a moment.",
    hi: "प्रपत्र अभी नहीं दिखाया जा सकता क्योंकि इस दृश्य को दर्ज नहीं किया जा सका। कृपया थोड़ी देर बाद पुनः प्रयास करें।",
  },
  gone: { en: "This consent has been erased. Nothing personal is kept.", hi: "यह सहमति मिटा दी गई है। कोई व्यक्तिगत जानकारी नहीं रखी गई है।" },
} as const;
