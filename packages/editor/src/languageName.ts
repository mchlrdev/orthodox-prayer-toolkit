import type { ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";

let names: Intl.DisplayNames | null | undefined;

/** For platforms without `Intl.DisplayNames` (the native app's script engine). */
const KNOWN: Record<string, string> = {
  ar: "Arabic",
  bg: "Bulgarian",
  cs: "Czech",
  cu: "Church Slavic",
  de: "German",
  el: "Greek",
  en: "English",
  es: "Spanish",
  et: "Estonian",
  fi: "Finnish",
  fr: "French",
  grc: "Ancient Greek",
  it: "Italian",
  ja: "Japanese",
  ka: "Georgian",
  la: "Latin",
  nl: "Dutch",
  pl: "Polish",
  pt: "Portuguese",
  ro: "Romanian",
  ru: "Russian",
  sk: "Slovak",
  sq: "Albanian",
  sr: "Serbian",
  sv: "Swedish",
  uk: "Ukrainian",
  zh: "Chinese",
};

/** The languages a picker offers beside those of the Library. */
export const KNOWN_LANGUAGES: readonly string[] = Object.keys(KNOWN);

/** "German" for "de"; the code itself when the platform does not know it. */
export function languageName(lang: string): string {
  if (names === undefined) {
    try {
      names = new Intl.DisplayNames(["en"], { type: "language" });
    } catch {
      names = null;
    }
  }
  try {
    const name = names?.of(lang);
    if (name && name.toLowerCase() !== lang.toLowerCase()) return name;
  } catch {
    // Not a language tag the platform takes.
  }
  return KNOWN[lang.toLowerCase()] ?? lang;
}

const isStandard = (variant: string): boolean => !variant || variant === "standard";

/** The label alone, before it is told apart from the others. */
function label(v: ActiveVariant, among: readonly ActiveVariant[]): string {
  const name = languageName(v.lang);
  if (isStandard(v.variant)) {
    return among.some((other) => other.lang === v.lang && !isStandard(other.variant)) ? `${name} (Standard)` : name;
  }
  return `${name} (${v.variant.charAt(0).toUpperCase()}${v.variant.slice(1)})`;
}

/**
 * "German", or "German (Kyiv)" when it is not the standard one. `among` are the
 * languages it stands with: beside another German, "German (Standard)", and
 * where two would read alike ("kyiv", "Kyiv"), each as the file spells it.
 */
export function variantName(v: ActiveVariant, among: readonly ActiveVariant[] = []): string {
  const others = among.filter((o) => o.lang !== v.lang || o.variant !== v.variant);
  const shown = label(v, among);
  if (!others.some((o) => label(o, among) === shown)) return shown;
  const spelled = (o: ActiveVariant) => `${languageName(o.lang)} (${o.variant || "standard"})`;
  if (!others.some((o) => spelled(o) === spelled(v))) return spelled(v);
  return `${languageName(v.lang)} (${v.lang}, ${v.variant || "standard"})`;
}
