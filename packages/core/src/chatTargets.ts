import { sectionNumbers, readQuotes } from "./chatDecisions.js";
import { speakerForLabel } from "./importDecisions.js";
import { ALL_WORD, BELOW, END_WORD, HERE, REST, TOP_WORD, bare, bareNumbers, kindInWords, namedText, residualOf, subjectOf, withoutQuotes, type ChatPlan, type ChatTurn } from "./chatPlan.js";

/** `text`: the wording in the language shown; `others`: in the languages beside it. */
type Worded = { text: string; others?: readonly { language: string; text: string }[] };

/** A section as the rules see it. */
export type ChatSection = Worded & { block: string; n: number; ns?: number[]; visible: boolean; speaker?: string; kind?: string };

/** Without spaces and punctuation, for matching typed text against a section ("Troparion, 4.Ton" = "Troparion, 4. Ton"); a sign ("☦") counts. */
const squash = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{S}\d]+/gu, "");

/**
 * Where words are: in the language shown, else in others (then named), else
 * nowhere. Every look-up of words in an instruction goes through here.
 */
export function findWords<T extends Worded>(sections: readonly T[], has: (text: string) => boolean): { hits: T[]; languages: string[] } {
  const shown = sections.filter((s) => has(s.text));
  if (shown.length > 0) return { hits: shown, languages: [] };
  const hits = sections.filter((s) => s.others?.some((o) => has(o.text)));
  return { hits, languages: [...new Set(hits.flatMap((s) => s.others!.filter((o) => has(o.text)).map((o) => o.language)))] };
}

/** One letter or digit, a sign, punctuation: too little is left to match loosely, so it is matched as typed. */
const isShort = (quote: string) => squash(quote).length < 2;
/** Edits require whole words and every sign. Whitespace can span lines. */
export function find(text: string, quote: string): { start: number; end: number } | null {
  const words = quote.trim();
  if (!words) return null;
  const literal = words.split(/\s+/u).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  const left = /^[\p{L}\p{M}\p{N}]/u.test(words) ? "(?<![\\p{L}\\p{M}\\p{N}])" : "";
  const right = /[\p{L}\p{M}\p{N}]$/u.test(words) ? "(?![\\p{L}\\p{M}\\p{N}])" : "";
  const match = new RegExp(left + literal + right, "iu").exec(text);
  return match && { start: match.index, end: match.index + match[0].length };
}

/** A Block can be located with looser spelling than an edit permits. */
export function holdsWords(words: string, at: "within" | "start" = "within"): (text: string) => boolean {
  const quote = bare(words);
  if (isShort(quote)) return at === "start" ? (t) => find(t.trimStart(), quote)?.start === 0 : (t) => !!find(t, quote);
  const key = squash(quote);
  return at === "start" ? (t) => squash(t).startsWith(key) : (t) => squash(t).includes(key);
}

const speakerOf = (quote: string, names: Readonly<Record<string, string>>) =>
  speakerForLabel(quote) ?? names[quote.toLowerCase()] ?? quote.toLowerCase();

/** The quote says what to give, not where: the speaker or Kind of this very change. */
function givesValue(quote: string, plan: ChatPlan, names: Readonly<Record<string, string>> = {}): boolean {
  if (plan.action === "setSpeaker") return speakerOf(quote, names) === plan.speaker;
  if (plan.action !== "setKind" || !plan.kind) return false;
  return (kindInWords(quote) ?? squash(quote)) === (kindInWords(plan.kind) ?? squash(plan.kind));
}

/**
 * What the wording names and these sections do not have: a number, or quoted
 * words to look for. Said to the user; the change never goes to another Block
 * instead. `speakerNames`: the draft's own, lower case → id.
 */
export function resolveTargets(
  instruction: string, plan: ChatPlan, sections: readonly ChatSection[],
  options: { chips?: readonly string[]; previous?: ChatTurn; speakerNames?: Readonly<Record<string, string>> } = {},
) {
  const speakerNames = options.speakerNames ?? {};
  const visible = sections.filter((s) => s.visible);
  const hidden = sections.filter((s) => !s.visible);
  const matches = new Map<string, { hits: ChatSection[]; languages: string[] }>();
  const lookup = (quote: string) => {
    const key = bare(quote);
    if (!matches.has(key)) {
      const has = holdsWords(key);
      const restore = plan.action === "include";
      const preferred = findWords(restore ? hidden : visible, has);
      matches.set(key, preferred.hits.length ? preferred : findWords(restore ? visible : hidden, has));
    }
    return matches.get(key)!;
  };
  const last = Math.max(0, ...sections.map((s) => s.n)) || undefined;
  const numbers = [...new Set([...sectionNumbers(instruction, last), ...bareNumbers(instruction)])];
  const gone = numbers.filter((n) => !sections.some((s) => s.n === n || s.ns?.includes(n)));
  // The model can still identify a quoted value (e.g. a Kind). Keep the
  // matches and classify it against the completed plan.
  function reason(plan: ChatPlan) {
    const given = (quote: string) => {
      if (givesValue(quote, plan, speakerNames)) return true;
      // A label the import made into a speaker is answered with exactly that.
      const speaker = speakerOf(quote, speakerNames);
      return plan.action === "removeText" && sections.some((s) => s.speaker === speaker);
    };
    // In a change of wording the second quote is the new one.
    // (A bracket there may be the new one as well.)
    const quotes = plan.action === "editText" ? readQuotes(instruction).quotes.slice(0, 1) : namedText(instruction);
    const missing = quotes.find((raw) => {
      const quote = bare(raw);
      return !given(quote) && lookup(quote).hits.length === 0;
    });
    return gone.length ? `There is no block ${gone.join(" or ")}.`
      : missing === undefined ? null : `„${missing}“ is not in the text.`;
  }
  const absent = reason(plan);
  const found = plan.quote ? lookup(plan.quote) : undefined;
  const targets = gone.length ? [] : select();
  return { absent, targets, found, reason, lookup };

  function select(): string[] | null {
    // Leaving out / taking back in also finds sections that are left out ("already left out").
    const pool = plan.action === "include" || plan.action === "exclude" ? sections : visible;
    const withNext = (ids: string[]) => {
      if (REST.test(instruction) && ids.length >= 1) {
        const at = visible.findIndex((s) => s.block === ids[0]);
        if (at >= 0) return visible.slice(at).map((s) => s.block);
      }
      if (!BELOW.test(instruction) || ids.length !== 1) return ids;
      const at = visible.findIndex((s) => s.block === ids[0]);
      return at >= 0 && visible[at + 1] ? [ids[0]!, visible[at + 1]!.block] : ids;
    };
    if (numbers.length > 0) {
      const hits = sections.filter((s) => numbers.includes(s.n) || s.ns?.some((n) => numbers.includes(n)));
      // "and 8 too" after merging 6 and 7: 6 (now holding 7) and 8.
      const extra = plan.extend && options.previous ? options.previous.blocks.filter((b) => sections.some((s) => s.block === b)) : [];
      // A number that is not there is not replaced by whatever is selected.
      return hits.length > 0 ? withNext([...new Set([...extra, ...hits.map((s) => s.block)])]) : [];
    }
    const chips = options.chips ?? [];
    // Quoted words say where, unless they are what to give (a title, a speaker, a Kind).
    const where = plan.quote && plan.action !== "setTitle" && !givesValue(plan.quote, plan) ? plan.quote : undefined;
    const there = where ? lookup(where).hits : [];
    const nowhere = Boolean(where) && there.length === 0;
    // Named and nowhere: no Block is named, and the selection does not stand in.
    // (A printed label that became a speaker is not in the text any more.)
    if (nowhere && namedText(instruction).length > 0 && !(plan.action === "removeText" && sections.some((s) => s.speaker === speakerOf(where!, {})))) return [];
    // Words that stand only elsewhere name the place; the selection does not.
    if (chips.length > 0 && (!where || nowhere || there.some((s) => chips.includes(s.block)))) return withNext([...chips]);
    // "das hier" without a selection: the user has to point at it.
    if (HERE.test(withoutQuotes(instruction))) return [];
    const outside = withoutQuotes(instruction);
    if (plan.onlySpeaker) return visible.filter((s) => s.speaker === plan.onlySpeaker).map((s) => s.block);
    if (ALL_WORD.test(outside) && !plan.quote) return visible.map((s) => s.block);
    // Several sections start the same ("Kondakion, 4. Ton" on every day): the next one after the previous answer, else the first.
    const order = sections.map((s) => s.block);
    const after = options.previous?.blocks.length ? Math.max(...options.previous.blocks.map((b) => order.indexOf(b))) : -1;
    const nearest = (hits: ChatSection[]) => [(hits.find((h) => order.indexOf(h.block) > after) ?? hits[0]!).block];
    const match = (text: string, max = 5): string[] | null => {
      const q = squash(text);
      if (q.length < 2) return null;
      const find = (has: (text: string) => boolean) => findWords(pool, has).hits;
      const exact = find((t) => squash(t) === q);
      if (exact.length > 0) return exact.length > 1 && !ALL_WORD.test(instruction) && max < 99 && plan.subject ? nearest(exact) : exact.map((s) => s.block);
      const starts = q.length >= 3 ? find((t) => squash(t).startsWith(q)) : [];
      if (starts.length > 1 && max < 99 && !ALL_WORD.test(instruction)) return nearest(starts);
      if (starts.length > 0 && starts.length <= max) return starts.map((s) => s.block);
      const within = q.length >= 4 || (q.length === 3 && /\d/u.test(q)) ? find((t) => squash(t).includes(q)) : [];
      if (within.length > 0 && within.length <= max) return within.map((s) => s.block);
      return null;
    };
    if (plan.quote && (where || !isShort(plan.quote))) {
      const q = plan.quote;
      const whole = isShort(q) ? (t: string) => t.trim().toLowerCase() === q.toLowerCase() : (t: string) => squash(t) === squash(q);
      const hits = lookup(q).hits.filter((s) => pool === sections || s.visible);
      if (hits.length > 0) {
        const exact = hits.filter((s) => [s.text, ...(s.others ?? []).map((o) => o.text)].some(whole));
        // A follow-up keeps to the previous blocks when the quote is there.
        const prev = options.previous?.blocks ?? [];
        const inPrev = hits.filter((s) => prev.includes(s.block));
        return withNext((exact.length > 0 ? exact : plan.followUp && inPrev.length > 0 ? inPrev : hits).map((s) => s.block));
      }
      // Quoted and only in Blocks that are left out: a Kind or speaker brings those back; words cannot change there.
      if (there.length > 0 && namedText(instruction).length > 0) return plan.action === "setKind" || plan.action === "setSpeaker" ? there.map((s) => s.block) : [];
    }
    let subject = plan.subject ?? subjectOf(outside) ?? residualOf(outside);
    // "der letzte Amen", "the first Amen": one of several.
    const pickOne = subject ? /^(?:der |die |das |the )?(letzte[nrs]?|last|erste[nrs]?|first)\s+/iu.exec(subject) : null;
    if (pickOne) subject = subject!.slice(pickOne[0].length);
    if (subject) {
      const hits = match(subject, pickOne ? 99 : 5);
      if (hits) return withNext(pickOne ? (/^(letzt|last)/iu.test(pickOne[1]!) ? hits.slice(-1) : hits.slice(0, 1)) : hits);
    }
    const byWord = () => {
      for (const word of plan.words ?? []) {
        const { hits } = findWords(pool, (t) => t.toLowerCase().includes(word));
        if (hits.length > 0 && hits.length <= 3) return withNext(hits.map((s) => s.block));
      }
      return null;
    };
    const worded = byWord();
    if (worded) return worded;
    // Leaving out "oben"/"am Ende" looks at every section: chrome there may already be left out.
    if (TOP_WORD.test(outside)) return (plan.action === "exclude" ? sections : visible).slice(0, 1).map((s) => s.block);
    if (END_WORD.test(outside) && plan.action === "exclude") {
      const tail: string[] = [];
      for (let i = sections.length - 1; i >= 0 && (!sections[i]!.visible || sections[i]!.kind !== "verse"); i--) tail.unshift(sections[i]!.block);
      return tail;
    }
    if (END_WORD.test(outside)) return visible.slice(-1).map((s) => s.block);
    if (plan.followUp && options.previous && options.previous.blocks.length > 0) return [...options.previous.blocks];
    return null;
  }
}
