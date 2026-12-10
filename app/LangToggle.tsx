"use client";
import type { Lang } from "./i18n";

// Compact EN / తె segmented switch, used in every header.
export function LangToggle({ lang, onToggle }: { lang: Lang; onToggle: () => void }) {
  return (
    <div className="lang-toggle" role="group" aria-label="Language / భాష">
      <button type="button" aria-pressed={lang === "en"} onClick={() => lang !== "en" && onToggle()}>EN</button>
      <button type="button" aria-pressed={lang === "te"} onClick={() => lang !== "te" && onToggle()}>తె</button>
    </div>
  );
}
