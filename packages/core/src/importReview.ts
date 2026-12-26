/**
 * What an Import draft does to the wording of its Sources, for the question
 * before it becomes a Prayer: every piece left out, every word that is not
 * from a Source, and every change of order or repetition.
 */
import {
  draftBlockPlainText,
  draftDoubtfulPairs,
  draftUncertainWords,
  draftBlockVisible,
  type DraftBlock,
  type ImportDraft,
} from "./importDraft.js";
import { uncertainDecisions } from "./importDecisions.js";
import { numberRanges } from "./chatPlan.js";
import type { Source, SourceSegment } from "./importSource.js";

export type ImportReview = {
  /** Source text that is in no Block, per passage; `segment` is its number in the draft. */
  leftOut: Array<{ text: string; segment: number }>;
  /** Text typed or handed in, so not from a Source. `block` is its number in the Prayer. */
  added: Array<{ text: string; block: number }>;
  /** Blocks that stand elsewhere than in their Source. */
  moved: Array<{ text: string; block: number }>;
  /** Source text used more than once. */
  repeated: Array<{ text: string; block: number }>;
};

/** "Page 3 has no text", or "" when every page of the Source was read. */
export function unreadPagesNote(source: Pick<Source, "unread"> | undefined): string {
  const pages = source?.unread ?? [];
  if (pages.length === 0) return "";
  return pages.length === 1 ? `Page ${pages[0]} has no text` : `Pages ${numberRanges(pages)} have no text`;
}

const LETTERS = /[^\s]/u;

/** Order in the draft's Sources: segment number, then offset. */
type Position = [segment: number, offset: number];

export function importReview(draft: ImportDraft): ImportReview {
  const segments: SourceSegment[] = draft.sources.flatMap((s) => s.segments);
  const index = new Map(segments.map((s, i) => [s.id, i] as const));
  const excluded = new Set(draft.excluded);
  const used = segments.map(() => [] as Array<{ start: number; end: number }>);
  const out: ImportReview = { leftOut: [], added: [], moved: [], repeated: [] };

  const blocks = draft.blocks.filter((b) => draftBlockVisible(draft, b));
  for (const variant of draft.variants) {
    /** Where each Block's text of this language starts in its Source. */
    const starts: Array<{ block: DraftBlock; n: number; at: Position }> = [];
    blocks.forEach((block, i) => {
      let at: Position | null = null;
      for (const span of block.content[variant.key] ?? []) {
        if (!("seg" in span)) {
          if (LETTERS.test(span.text)) out.added.push({ text: span.text.trim(), block: i + 1 });
          continue;
        }
        const seg = index.get(span.seg);
        if (seg === undefined || excluded.has(span.seg)) continue;
        at ??= [seg, span.start];
        const again = used[seg]!.some((u) => u.start < span.end && span.start < u.end);
        const text = segments[seg]!.text.slice(span.start, span.end);
        if (again && LETTERS.test(text)) out.repeated.push({ text: text.trim(), block: i + 1 });
        used[seg]!.push({ start: span.start, end: span.end });
      }
      if (at) starts.push({ block, n: i + 1, at });
    });
    // Out of order: outside the longest run of Blocks that follow their Source.
    const order = starts.map((s) => s.at);
    const kept = new Set(longestRising(order));
    starts.forEach((s, i) => {
      if (!kept.has(i)) out.moved.push({ text: draftBlockPlainText(draft, s.block, variant.key), block: s.n });
    });
  }

  segments.forEach((segment, i) => {
    let from = 0;
    const gap = (to: number) => {
      const text = segment.text.slice(from, to);
      // A hyphen the Reader took out where a line broke a word is no loss.
      const joined = segment.drop?.some((d) => d.start <= from && d.end >= to);
      if (LETTERS.test(text) && !joined) out.leftOut.push({ text: text.replace(/\s+/g, " ").trim(), segment: i + 1 });
    };
    for (const range of [...used[i]!].sort((a, b) => a.start - b.start)) {
      if (range.start > from) gap(range.start);
      from = Math.max(from, range.end);
    }
    if (from < segment.text.length) gap(segment.text.length);
  });
  return out;
}

const before = (a: Position, b: Position) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);

/** Indices of one longest rising run (not necessarily adjacent). */
function longestRising(values: Position[]): number[] {
  const tails: number[] = [];
  const previous = new Array<number>(values.length).fill(-1);
  for (let i = 0; i < values.length; i++) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (before(values[tails[mid]!]!, values[i]!)) low = mid + 1;
      else high = mid;
    }
    if (low > 0) previous[i] = tails[low - 1]!;
    tails[low] = i;
  }
  const out: number[] = [];
  for (let i = tails[tails.length - 1] ?? -1; i >= 0; i = previous[i]!) out.push(i);
  return out;
}

type Checks = {
  decisions: ReturnType<typeof uncertainDecisions>;
  pairs: ReturnType<typeof draftDoubtfulPairs>;
  words: Map<string, ReturnType<typeof draftUncertainWords>>;
  /** Left out by the sorting: to check however sure it was. */
  out?: true;
};

function indexChecks(draft: ImportDraft) {
  const byBlock = new Map<string, Checks>();
  const pairs = draftDoubtfulPairs(draft);
  const unread = draft.sources.flatMap((source) => {
    const note = unreadPagesNote(source);
    return note ? [{ source, note }] : [];
  });
  const scans = draft.sources.some((s) => s.segments.some((part) => part.uncertain?.length));
  const blocks: string[] = [];
  const uncertain: DraftBlock[] = [];
  const what = new Set<string>();
  const words = draft.blocks.flatMap((block) => {
    if (!draftBlockVisible(draft, block)) {
      if (block.origin.out) {
        what.add("block");
        blocks.push(block.id);
        byBlock.set(block.id, { decisions: [], pairs: [], words: new Map(), out: true });
      }
      return [];
    }
    const decisions = uncertainDecisions(block);
    const own = pairs.filter((pair) => pair.block === block.id);
    const entry: Checks = { decisions, pairs: own, words: new Map() };
    if (decisions.length) uncertain.push(block);
    for (const decision of decisions) what.add(decision.what);
    if (own.length) what.add("pair");
    if (decisions.length || own.length) blocks.push(block.id);
    const found = scans ? draft.variants.flatMap(({ key }) => {
      const ranges = draftUncertainWords(draft, block, key);
      if (ranges.length) entry.words.set(key, ranges);
      return ranges.map((w) => ({ ...w, blockId: block.id, variant: key }));
    }) : [];
    if (found.length || decisions.length || own.length) byBlock.set(block.id, entry);
    return found;
  });
  return { byBlock, blocks, what, words, uncertain, unread };
}

const indexes = new WeakMap<ImportDraft, ReturnType<typeof indexChecks>>();

/** One index per immutable draft, shared by rows, navigation, Save and agents. */
export function draftChecks(draft: ImportDraft) {
  const cached = indexes.get(draft);
  if (cached) return cached;
  const checks = indexChecks(draft);
  indexes.set(draft, checks);
  return checks;
}
