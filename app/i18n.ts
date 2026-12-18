"use client";
import { useCallback, useEffect, useState } from "react";

// Tiny EN→TE dictionary for the UI chrome. Missing keys fall back to English, so partial is safe.
// User data (titles, folders, notes), dates and amounts are never translated.
export const TE: Record<string, string> = {
  // nav / shell
  Home: "హోమ్", Calendar: "క్యాలెండర్", Vault: "ఖజానా",
  "Search your vault": "మీ ఖజానాలో వెతకండి",
  // home
  All: "అన్నీ", Bills: "బిల్లులు", Files: "ఫైళ్లు", IDs: "ఐడీలు",
  Type: "రకం", Sort: "క్రమం", Newest: "కొత్తవి", Oldest: "పాతవి", Name: "పేరు",
  Overdue: "గడువు మీరింది", "Due soon": "త్వరలో గడువు", "Due this week": "ఈ వారం గడువు",
  "Due this month": "ఈ నెల గడువు", Starred: "గుర్తుపెట్టినవి", Recent: "ఇటీవలివి", Results: "ఫలితాలు",
  "No matches": "సరిపోలలేదు",
  "Your pocket vault is empty": "మీ పాకెట్ ఖజానా ఖాళీగా ఉంది",
  "Save a bill, a file, or an ID you need to find fast.": "త్వరగా కావలసిన బిల్లు, ఫైల్ లేదా ఐడీని సేవ్ చేయండి.",
  "Add your first item": "మీ మొదటి అంశాన్ని చేర్చండి",
  // vault / folders
  "No folders yet": "ఇంకా ఫోల్డర్‌లు లేవు",
  "Create a folder or add an item to get started.": "ప్రారంభించడానికి ఫోల్డర్ సృష్టించండి లేదా అంశం చేర్చండి.",
  "New folder": "కొత్త ఫోల్డర్", "Create folder": "ఫోల్డర్ సృష్టించు", "Folder name": "ఫోల్డర్ పేరు",
  "New folder inside": "లోపల కొత్త ఫోల్డర్", "Delete folder": "ఫోల్డర్ తొలగించు",
  "Move folder to bin?": "ఫోల్డర్‌ను బిన్‌కు తరలించాలా?", "Folder moved to bin": "ఫోల్డర్ బిన్‌కు తరలించబడింది",
  Renamed: "పేరు మార్చబడింది", "Can't move into itself": "దానిలోకే తరలించలేరు",
  Inside: "లోపల", "Root (top level)": "రూట్ (పై స్థాయి)", Root: "రూట్", empty: "ఖాళీ",
  // capture
  Add: "చేర్చు", Attach: "జత చేయి", Scan: "స్కాన్", Photo: "ఫోటో",
  "More options": "మరిన్ని ఎంపికలు", "Fewer options": "తక్కువ ఎంపికలు", Remove: "తీసివేయి",
  // viewer
  Close: "మూసివేయి", ID: "ఐడీ", "Edit details": "వివరాలు సవరించు",
  // move picker
  "Move to": "ఇక్కడికి తరలించు", "Already in": "ఇప్పటికే ఇందులో ఉంది", "No folders in here.": "ఇందులో ఫోల్డర్‌లు లేవు.",
  "This file type can't be previewed.": "ఈ ఫైల్ రకాన్ని ప్రివ్యూ చేయలేం.",
  // actions
  Open: "తెరువు", Copy: "కాపీ", Download: "డౌన్‌లోడ్", Share: "షేర్ చేయి", Move: "తరలించు",
  Star: "గుర్తుపెట్టు", Unstar: "గుర్తు తీసివేయి", Delete: "తొలగించు", Edit: "సవరించు", View: "చూడు",
  "Mark paid": "చెల్లించినట్లు గుర్తించు", "Mark unpaid": "చెల్లించనట్లు గుర్తించు",
  "Mark done": "పూర్తయినట్లు గుర్తించు", "Mark not done": "పూర్తి కానట్లు గుర్తించు",
  Paid: "చెల్లించారు", Done: "పూర్తయింది", Today: "ఈ రోజు", Tomorrow: "రేపు",
  // composer
  "Edit item": "అంశం సవరించు", "New item": "కొత్త అంశం",
  Title: "శీర్షిక", "Due date": "గడువు తేదీ", Folder: "ఫోల్డర్", Tags: "ట్యాగ్‌లు",
  "Attach file": "ఫైల్ జత చేయి", "Choose a file": "ఫైల్ ఎంచుకోండి", "Choose a different file": "వేరే ఫైల్ ఎంచుకోండి",
  Private: "ప్రైవేట్", "Save changes": "మార్పులు సేవ్ చేయి", "Add item": "అంశం చేర్చు", "Saving…": "సేవ్ అవుతోంది…",
  Notes: "గమనికలు", "Notes (optional)": "గమనికలు (ఐచ్ఛికం)", "Value / number": "విలువ / నంబర్", "No folder": "ఫోల్డర్ లేదు",
  "Nothing on this day.": "ఈ రోజు ఏమీ లేదు.",
  Bill: "బిల్లు", File: "ఫైల్", "ID / Number": "ఐడీ / నంబర్", Note: "గమనిక",
  // account menu
  Administrator: "నిర్వాహకుడు", Member: "సభ్యుడు", "Admin panel": "అడ్మిన్ ప్యానెల్",
  "Light mode": "లైట్ మోడ్", "Dark mode": "డార్క్ మోడ్", "Sign out": "సైన్ అవుట్", "Signed in": "సైన్ ఇన్ అయ్యారు",
  Language: "భాష",
  // toasts / errors
  "Couldn't load your items.": "మీ అంశాలను లోడ్ చేయలేకపోయాం.", Retry: "మళ్ళీ ప్రయత్నించు",
  "Network error.": "నెట్‌వర్క్ లోపం.", "Amount must be a number.": "మొత్తం సంఖ్యగా ఉండాలి.", "Couldn't save.": "సేవ్ చేయలేకపోయాం.",
  Copied: "కాపీ అయింది", "Couldn't copy": "కాపీ కాలేదు", "Link copied": "లింక్ కాపీ అయింది",
  Saved: "సేవ్ అయింది", Added: "చేర్చబడింది", Deleted: "తొలగించబడింది", Moved: "తరలించబడింది",
  "Folder created": "ఫోల్డర్ సృష్టించబడింది", "Folder exists": "ఫోల్డర్ ఇప్పటికే ఉంది", "Save failed": "సేవ్ విఫలమైంది",
  Optional: "ఐచ్ఛికం",
  "e.g. Electricity bill": "ఉదా. కరెంటు బిల్లు", "Paste the number / ID / value": "నంబర్ / ఐడీ / విలువ అతికించండి",
  "Notes…": "గమనికలు…", "comma, separated": "కామాతో విభజించండి", "e.g. Taxes": "ఉదా. పన్నులు",
  "This can't be undone.": "దీన్ని రద్దు చేయలేరు.",
  // admin
  Admin: "అడ్మిన్", "Loading…": "లోడ్ అవుతోంది…", Access: "యాక్సెస్", active: "యాక్టివ్",
  "Only people added here can sign in. Each needs a Google account on the allow-list and a registered passkey.":
    "ఇక్కడ చేర్చిన వారే సైన్ ఇన్ చేయగలరు. ప్రతి ఒక్కరికి అనుమతి జాబితాలో Google ఖాతా, నమోదైన పాస్‌కీ అవసరం.",
  admin: "అడ్మిన్", user: "యూజర్", Active: "యాక్టివ్", Disabled: "నిలిపివేయబడింది",
  Disable: "నిలిపివేయి", Enable: "ప్రారంభించు", "Make user": "యూజర్‌గా చేయి", "Make admin": "అడ్మిన్‌గా చేయి",
  "Add a person": "వ్యక్తిని చేర్చండి", Role: "పాత్ర", User: "యూజర్",
  "All items": "అన్ని అంశాలు", "Bills only": "బిల్లులు మాత్రమే", "Files only": "ఫైళ్లు మాత్రమే",
  "IDs & numbers": "ఐడీలు & నంబర్లు", "Notes only": "గమనికలు మాత్రమే",
  "All seats are in use — disable one before adding another.":
    "అన్ని స్థానాలు వాడుకలో ఉన్నాయి — మరొకరిని చేర్చే ముందు ఒకరిని నిలిపివేయండి.",
  "Add failed": "చేర్చడం విఫలమైంది", "Adding…": "చేర్చుతోంది…", "Add user": "యూజర్‌ను చేర్చు",
  "Registered passkeys": "నమోదైన పాస్‌కీలు", "No passkeys registered yet.": "ఇంకా పాస్‌కీలు నమోదు కాలేదు.",
  device: "పరికరం", "Last used": "చివరిసారి వాడింది", "Revoke passkey": "పాస్‌కీ రద్దు చేయి",
  "Recent activity": "ఇటీవలి కార్యకలాపం", "Nothing logged yet.": "ఇంకా ఏమీ నమోదు కాలేదు.",
  "That device will have to register again.": "ఆ పరికరం మళ్ళీ నమోదు కావాలి.",
};

export type Lang = "en" | "te";

// Shared across the three routes (/, /login, /admin). Choice persists in localStorage.
export function useLang() {
  const [lang, setLang] = useState<Lang>("en");
  useEffect(() => {
    try {
      const l = localStorage.getItem("lang");
      if (l === "te" || l === "en") {
        setLang(l);
        document.documentElement.lang = l;
      }
    } catch {
      /* storage blocked */
    }
  }, []);
  const setTo = useCallback((next: Lang) => {
    setLang(next);
    document.documentElement.lang = next;
    try {
      localStorage.setItem("lang", next);
    } catch {
      /* storage blocked — still applies this session */
    }
  }, []);
  const toggle = useCallback(() => setTo(lang === "te" ? "en" : "te"), [lang, setTo]);
  const t = useCallback((s: string) => (lang === "te" ? TE[s] ?? s : s), [lang]);
  return { lang, t, toggle, setTo };
}
