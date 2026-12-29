import {
  isRunArray,
  keepNotes,
  plainText,
  replaceRangeInInline,
  type InlineContent,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";
import type { ActiveVariant } from "../variant";
import { applyCommittedContent } from "./commitContent";
import { getTranslation, translationEditorContent, usesLines } from "./translations";
import { mapOffsetToLine } from "./lines";

export type FindReplaceOptions = {
  matchCase: boolean;
  wholeWord: boolean;
};

export type FindMatch = {
  blockId: string;
  col: ActiveVariant;
  start: number;
  end: number;
  lineMode: boolean;
};

function asLines(content: InlineContent | InlineContent[]): InlineContent[] {
  if (typeof content === "string" || isRunArray(content)) return [content];
  return content;
}

/** Plain text shown in the editor for one block cell. */
export function editorPlainText(
  content: InlineContent | InlineContent[],
  lineMode: boolean,
): string {
  if (lineMode) {
    return asLines(content)
      .map((line) => plainText(line))
      .join("\n");
  }
  if (typeof content === "string" || isRunArray(content)) {
    return plainText(content);
  }
  return content.map((line) => plainText(line)).join("\n");
}

function isWordChar(ch: string): boolean {
  // A mark (accent, vowel point, titlo) belongs to the word it sits in.
  return /[\p{L}\p{M}\p{N}_']/u.test(ch);
}

function isWholeWordMatch(
  text: string,
  start: number,
  end: number,
): boolean {
  const before = start > 0 ? text[start - 1]! : "";
  const after = end < text.length ? text[end]! : "";
  if (before && isWordChar(before)) return false;
  if (after && isWordChar(after)) return false;
  return true;
}

/**
 * `text` as Find compares it: composed and decomposed letters alike (NFC, per
 * letter with its marks) and, unless case counts, lowercased. `origin` maps
 * each index of the result back into `text`; -1: inside a letter that was
 * composed, where no hit starts or ends. Both changes can change the length.
 */
function fold(text: string, matchCase: boolean): { folded: string; origin: number[] } {
  let folded = "";
  const origin: number[] = [];
  const add = (piece: string, at: number) => {
    const out = matchCase ? piece : piece.toLocaleLowerCase();
    for (let i = 0; i < out.length; i += 1) origin.push(at);
    folded += out;
  };
  for (const { 0: letter, index } of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const composed = letter.normalize("NFC");
    let at = index;
    if (composed === letter) {
      for (const ch of letter) {
        add(ch, at);
        at += ch.length;
      }
    } else {
      [...composed].forEach((ch, i) => add(ch, i === 0 ? at : -1));
    }
  }
  origin.push(text.length);
  return { folded, origin };
}

function findInText(
  text: string,
  query: string,
  options: FindReplaceOptions,
): Array<{ start: number; end: number }> {
  if (query.length === 0) return [];
  const { folded: haystack, origin } = fold(text, options.matchCase);
  const needle = fold(query, options.matchCase).folded;
  const hits: Array<{ start: number; end: number }> = [];
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const index = haystack.indexOf(needle, from);
    if (index === -1) break;
    const start = origin[index]!;
    const end = origin[index + needle.length]!;
    if (start >= 0 && end >= 0 && (!options.wholeWord || isWholeWordMatch(text, start, end))) {
      hits.push({ start, end });
      from = index + needle.length;
    } else from = index + 1;
  }
  return hits;
}

export function findMatchesInPrayer(
  prayer: Prayer,
  visibleVariants: ActiveVariant[],
  query: string,
  options: FindReplaceOptions,
): FindMatch[] {
  if (query.length === 0) return [];
  const matches: FindMatch[] = [];
  for (const block of prayer.structure) {
    const lineMode = usesLines(block.kind);
    for (const col of visibleVariants) {
      const tr = block.translations.find(t => t.lang === col.lang && t.variant === col.variant);
      const content = translationEditorContent(block.kind, tr);
      const text = editorPlainText(content, lineMode);
      for (const hit of findInText(text, query, options)) {
        matches.push({
          blockId: block.id,
          col,
          start: hit.start,
          end: hit.end,
          lineMode,
        });
      }
    }
  }
  return matches;
}

function replaceSingleLine(
  lines: InlineContent[],
  lineIndex: number,
  localStart: number,
  localEnd: number,
  replacement: string,
): InlineContent[] {
  const line = lines[lineIndex];
  if (line === undefined) return lines;
  const nextLine = replaceRangeInInline(line, localStart, localEnd, replacement);
  const next = [...lines];
  if (plainText(nextLine).length === 0) {
    next.splice(lineIndex, 1);
  } else {
    next[lineIndex] = nextLine;
  }
  return next;
}

export function replaceInEditorContent(
  content: InlineContent | InlineContent[],
  lineMode: boolean,
  start: number,
  end: number,
  replacement: string,
): InlineContent | InlineContent[] | null {
  if (!lineMode) {
    const inline =
      typeof content === "string" || isRunArray(content)
        ? content
        : content.map((line) => plainText(line)).join("\n");
    const next = replaceRangeInInline(inline, start, end, replacement);
    return plainText(next).length === 0 ? null : next;
  }

  const lines = asLines(content);
  if (lines.length === 0) {
    return replacement.length === 0 ? null : replacement.split("\n");
  }

  const startMap = mapOffsetToLine(lines, start);
  const endMap = mapOffsetToLine(lines, end);

  if (startMap.lineIndex === endMap.lineIndex) {
    const nextLines = replaceSingleLine(
      lines,
      startMap.lineIndex,
      startMap.local,
      endMap.local,
      replacement,
    );
    return nextLines.length === 0 ? null : nextLines;
  }

  const plain = editorPlainText(content, true);
  const newPlain = plain.slice(0, start) + replacement + plain.slice(end);
  if (newPlain.length === 0) return null;
  // Notes stay on the words that stay.
  return keepNotes(lines, newPlain.split("\n")) as InlineContent[];
}

export function replaceMatchInPrayer(
  prayer: Prayer,
  match: FindMatch,
  replacement: string,
): Prayer {
  const block = prayer.structure.find((b) => b.id === match.blockId);
  if (!block) return prayer;
  const tr = getTranslation(prayer, match.blockId, match.col);
  const content = translationEditorContent(block.kind, tr);
  const nextContent = replaceInEditorContent(
    content,
    match.lineMode,
    match.start,
    match.end,
    replacement,
  );
  return applyCommittedContent(
    prayer,
    match.blockId,
    match.col,
    nextContent,
  );
}

/**
 * The first of `matches` at or after the end of what replaced `done`, in
 * reading order (block, column, place); else the first one. -1: none.
 */
export function matchAfter(
  prayer: Prayer,
  visibleVariants: ActiveVariant[],
  matches: readonly FindMatch[],
  done: FindMatch,
  replacement: string,
): number {
  if (matches.length === 0) return -1;
  const blocks = new Map(prayer.structure.map((block, index) => [block.id, index]));
  const column = (col: ActiveVariant) => visibleVariants.findIndex((v) => v.lang === col.lang && v.variant === col.variant);
  const end = [blocks.get(done.blockId) ?? 0, column(done.col), done.start + replacement.length] as const;
  const at = matches.findIndex((m) => {
    const block = (blocks.get(m.blockId) ?? 0) - end[0];
    if (block !== 0) return block > 0;
    const col = column(m.col) - end[1];
    return col !== 0 ? col > 0 : m.start >= end[2];
  });
  return Math.max(at, 0);
}

export function replaceAllMatchesInPrayer(
  prayer: Prayer,
  matches: FindMatch[],
  replacement: string,
): Prayer {
  if (!matches.length) return prayer;
  const byBlock = new Map<string, FindMatch[]>();
  for (const hit of matches) {
    const group = byBlock.get(hit.blockId);
    if (group) group.push(hit);
    else byBlock.set(hit.blockId, [hit]);
  }
  // Keep the normal commit rules, with just this Block in the working copy.
  let changed = false;
  const structure = prayer.structure.map(block => {
    const group = byBlock.get(block.id);
    if (!group) return block;
    let local = { ...prayer, structure: [block] };
    for (const hit of group.sort((a, b) => b.start - a.start)) {
      local = replaceMatchInPrayer(local, hit, replacement);
    }
    const next = local.structure[0]!;
    if (next !== block) changed = true;
    return next;
  });
  return changed ? { ...prayer, structure } : prayer;
}

export function summarizeReplaceAll(matches: FindMatch[]): {
  count: number;
  blockCount: number;
} {
  const blocks = new Set(matches.map((m) => m.blockId));
  return { count: matches.length, blockCount: blocks.size };
}
