"use client";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useLang } from "../i18n";
import { LangToggle } from "../LangToggle";
import { DEV_LOCAL } from "@/lib/devmode";

const COPY = {
  en: {
    pill: "Invite-only",
    title: "Your documents, private and instant.",
    sub: "A locked pocket vault for the files and numbers that matter — open in seconds, shared with no one.",
    cta: "Continue with Google",
    foot: "Access is limited to approved people and devices. Your account is checked against the allow-list, then locked to this device with a passkey.",
    features: [
      { title: "Locked to you", body: "Allow-listed Google account, then a device passkey. No passwords to steal." },
      { title: "Found in seconds", body: "Every file, number and note indexed and one tap from the home screen." },
      { title: "For a trusted few", body: "Up to three people share the vault. No public links, ever." },
    ],
    errors: {
      state: "Your session expired. Please sign in again.",
      google: "Google sign-in failed. Please try again.",
      notallowed: "That Google account isn't on the allow-list. Ask the admin to add you.",
      rate: "Too many attempts. Wait a minute and retry.",
      default: "Sign-in error. Please try again.",
    },
  },
  te: {
    pill: "ఆహ్వానితులకే",
    title: "మీ డాక్యుమెంట్లు, ప్రైవేట్‌గా, వెంటనే.",
    sub: "ముఖ్యమైన ఫైళ్లు, నంబర్ల కోసం లాక్ చేసిన పాకెట్ ఖజానా — సెకన్లలో తెరవండి, ఎవరితోనూ షేర్ చేయకుండా.",
    cta: "Googleతో కొనసాగండి",
    foot: "అనుమతించిన వ్యక్తులు, పరికరాలకే యాక్సెస్. మీ ఖాతా అనుమతి జాబితాతో సరిచూసి, పాస్‌కీతో ఈ పరికరానికి లాక్ చేయబడుతుంది.",
    features: [
      { title: "మీకే పరిమితం", body: "అనుమతించిన Google ఖాతా, ఆపై పరికర పాస్‌కీ. దొంగిలించడానికి పాస్‌వర్డ్‌లు లేవు." },
      { title: "సెకన్లలో దొరుకుతుంది", body: "ప్రతి ఫైల్, నంబర్, గమనిక ఇండెక్స్ అయి హోమ్ స్క్రీన్ నుండి ఒక్క ట్యాప్ దూరంలో." },
      { title: "నమ్మకమైన కొద్దిమందికి", body: "ముగ్గురి వరకు ఖజానాను పంచుకుంటారు. పబ్లిక్ లింక్‌లు అస్సలు లేవు." },
    ],
    errors: {
      state: "మీ సెషన్ ముగిసింది. మళ్ళీ సైన్ ఇన్ చేయండి.",
      google: "Google సైన్ ఇన్ విఫలమైంది. మళ్ళీ ప్రయత్నించండి.",
      notallowed: "ఆ Google ఖాతా అనుమతి జాబితాలో లేదు. అడ్మిన్‌ను చేర్చమని అడగండి.",
      rate: "చాలా ప్రయత్నాలు. ఒక నిమిషం ఆగి మళ్ళీ ప్రయత్నించండి.",
      default: "సైన్ ఇన్ లోపం. మళ్ళీ ప్రయత్నించండి.",
    },
  },
} as const;

const PATHS = [
  "M12 3l7 3v5.2c0 4.3-3 8-7 8.8-4-0.8-7-4.5-7-8.8V6l7-3Zm-1.2 11.2 4.4-4.4-1.3-1.3-3.1 3.1-1.4-1.4-1.3 1.3 2.7 2.7Z",
  "M13 2 4 14h6l-1 8 9-12h-6l1-8Z",
  "M9 11a3.2 3.2 0 1 0 0-6.4A3.2 3.2 0 0 0 9 11Zm7-0.8a2.8 2.8 0 1 0 0-5.6M3 20c0-2.9 2.7-5 6-5s6 2.1 6 5m1-5c2.6 0 5 1.8 5 4.4",
];

function GoogleG() {
  return (
    <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.9 2.4 30.3 0 24 0 14.6 0 6.4 5.4 2.6 13.2l7.9 6.1C12.3 13.2 17.7 9.5 24 9.5Z" />
      <path fill="#4285F4" d="M46.1 24.6c0-1.6-.1-3.1-.4-4.6H24v9.1h12.4c-.5 2.9-2.1 5.4-4.6 7l7.2 5.6c4.2-3.9 6.6-9.6 6.6-16.1Z" />
      <path fill="#FBBC05" d="M10.5 28.3c-.5-1.4-.7-2.9-.7-4.3s.3-3 .7-4.3l-7.9-6.1C.9 16.7 0 20.2 0 24s.9 7.3 2.6 10.4l7.9-6.1Z" />
      <path fill="#34A853" d="M24 48c6.3 0 11.6-2.1 15.5-5.7l-7.2-5.6c-2 1.4-4.6 2.2-8.3 2.2-6.3 0-11.7-3.7-13.5-9.3l-7.9 6.1C6.4 42.6 14.6 48 24 48Z" />
    </svg>
  );
}

function Login() {
  const err = useSearchParams().get("error");
  const { lang, toggle } = useLang();

  const c = COPY[lang];
  return (
    <main className="land">
      <div className="land-inner">
        <header className="land-top">
          <span className="land-mark">Pocket&nbsp;Docs</span>
          <LangToggle lang={lang} onToggle={toggle} />
        </header>

        <section className="land-hero">
          <span className="land-pill">{c.pill}</span>
          <h1 className="land-title">{c.title}</h1>
          <p className="land-sub">{c.sub}</p>
        </section>

        <ul className="land-feats">
          {c.features.map((f, i) => (
            <li className="land-feat" key={f.title}>
              <span className="land-feat-ico" aria-hidden>
                <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d={PATHS[i]} />
                </svg>
              </span>
              <span className="land-feat-txt">
                <strong>{f.title}</strong>
                <span>{f.body}</span>
              </span>
            </li>
          ))}
        </ul>

        <div className="land-cta">
          {err && <p className="land-err">{c.errors[err as keyof typeof c.errors] ?? c.errors.default}</p>}
          <a href="/api/auth/google" className="land-btn">
            <GoogleG />
            <span>{c.cta}</span>
          </a>
          {DEV_LOCAL && (
            <div className="dev-login">
              <span className="dev-login-tag">Local dev</span>
              <div className="dev-login-btns">
                <a className="land-btn" href="/api/auth/dev?as=admin">Sign in as Admin</a>
                <a className="land-btn" href="/api/auth/dev?as=user">Sign in as User</a>
              </div>
            </div>
          )}
          <p className="land-foot">{c.foot}</p>
        </div>
      </div>
    </main>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Login />
    </Suspense>
  );
}
