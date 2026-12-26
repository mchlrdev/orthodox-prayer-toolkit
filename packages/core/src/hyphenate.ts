/**
 * Liang hyphenation for languages the print engine (Typst) has no patterns
 * for. Breaks become soft hyphens (U+00AD) in the print source only, never in
 * the Prayer JSON.
 *
 * Today: Church Slavonic (`cu`, hyph-utf8 patterns, MIT).
 */
import { CU_EXCEPTIONS, CU_HYPHENMINS, CU_PATTERNS } from "./hyph/cu.js";

export const SOFT_HYPHEN = "­";

type Hyphenator = {
  /** Pattern letters (no digits) → digit per gap (length = letters + 1). */
  patterns: Map<string, number[]>;
  exceptions: Map<string, number[]>;
  maxLength: number;
  left: number;
  right: number;
};

const SOURCES: Record<string, () => Hyphenator> = {
  cu: () => compile(CU_PATTERNS, CU_EXCEPTIONS, CU_HYPHENMINS),
};

const cache = new Map<string, Hyphenator>();

function compile(
  source: string,
  exceptionSource: string,
  mins: { left: number; right: number },
): Hyphenator {
  const patterns = new Map<string, number[]>();
  let maxLength = 0;
  for (const pattern of source.split(" ")) {
    if (!pattern) continue;
    const letters: string[] = [];
    const digits: number[] = [0];
    for (const ch of pattern) {
      if (ch >= "0" && ch <= "9") digits[digits.length - 1] = Number(ch);
      else {
        letters.push(ch);
        digits.push(0);
      }
    }
    patterns.set(letters.join(""), digits);
    maxLength = Math.max(maxLength, letters.length);
  }
  const exceptions = new Map<string, number[]>();
  for (const word of exceptionSource.split(" ")) {
    if (!word) continue;
    const letters: string[] = [];
    const breaks: number[] = [];
    for (const ch of word) {
      if (ch === "-") breaks.push(letters.length);
      else letters.push(ch);
    }
    exceptions.set(letters.join(""), breaks);
  }
  return { patterns, exceptions, maxLength, left: mins.left, right: mins.right };
}

function hyphenatorFor(lang: string): Hyphenator | null {
  const base = lang.toLowerCase().split(/[-_]/)[0] ?? "";
  const make = SOURCES[base];
  if (!make) return null;
  let h = cache.get(base);
  if (!h) {
    h = make();
    cache.set(base, h);
  }
  return h;
}

/** Languages {@link hyphenateText} adds breaks for. */
export function hasHyphenationPatterns(lang: string): boolean {
  return Boolean(SOURCES[lang.toLowerCase().split(/[-_]/)[0] ?? ""]);
}

const COMBINING = /\p{M}/u;

/** Break positions (code point index before which a break may go). */
function wordBreaks(h: Hyphenator, chars: string[]): number[] {
  const lower = chars.map((c) => c.toLowerCase());
  const fixed = h.exceptions.get(lower.join(""));
  const candidates = fixed ?? liang(h, lower);
  // Never split a letter from its combining marks (titlo, accents).
  return candidates.filter(
    (i) => i >= h.left && i <= chars.length - h.right && !COMBINING.test(chars[i] ?? ""),
  );
}

function liang(h: Hyphenator, letters: string[]): number[] {
  const word = [".", ...letters, "."];
  const points = new Array<number>(word.length + 1).fill(0);
  for (let start = 0; start < word.length; start++) {
    let key = "";
    for (let end = start; end < Math.min(word.length, start + h.maxLength); end++) {
      key += word[end];
      const digits = h.patterns.get(key);
      if (!digits) continue;
      for (let k = 0; k < digits.length; k++) {
        const at = start + k;
        if (digits[k]! > points[at]!) points[at] = digits[k]!;
      }
    }
  }
  // points[i] is the gap before word[i]; word[0] is the leading dot.
  const breaks: number[] = [];
  for (let i = 1; i < letters.length; i++) {
    if (points[i + 1]! % 2 === 1) breaks.push(i);
  }
  return breaks;
}

/**
 * Text with soft hyphens at the break points of `lang`; unchanged when the
 * language has no patterns here.
 */
export function hyphenateText(text: string, lang: string): string {
  const h = hyphenatorFor(lang);
  if (!h) return text;
  return text.replace(/[\p{L}\p{M}]+/gu, (word) => {
    const chars = Array.from(word);
    if (chars.length < h.left + h.right) return word;
    const breaks = new Set(wordBreaks(h, chars));
    if (breaks.size === 0) return word;
    return chars.map((c, i) => (breaks.has(i) ? SOFT_HYPHEN + c : c)).join("");
  });
}

/**
 * The break points {@link hyphenateText} would add, as UTF-16 offsets into
 * `text` itself (the text is not changed). For setters that keep the text as
 * the editor has it.
 */
export function hyphenationBreaks(text: string, lang: string): number[] {
  if (!hasHyphenationPatterns(lang)) return [];
  const marked = hyphenateText(text, lang);
  const breaks: number[] = [];
  let at = 0;
  for (let i = 0; i < marked.length; i++) {
    // A soft hyphen the text already had stays; an added one is a break.
    if (marked[i] === SOFT_HYPHEN && text[at] !== SOFT_HYPHEN) breaks.push(at);
    else at++;
  }
  return breaks;
}
