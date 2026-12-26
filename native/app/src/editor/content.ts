/** Plain-text editing of a cell that keeps its inline notes (pure). */
import {
  isRunArray,
  packInline,
  plainText,
  replaceRangeInInline,
  splitInline,
  toRuns,
  type InlineContent,
  type TextRun,
} from "@orthodox-prayer-toolkit/core";
import type { EditorContent } from "./types";

function lines(content: EditorContent, lineMode: boolean): InlineContent[] {
  if (!lineMode || typeof content === "string" || isRunArray(content)) {
    return [content as InlineContent];
  }
  return content as InlineContent[];
}

export function contentText(content: EditorContent, lineMode: boolean): string {
  return lines(content, lineMode).map(plainText).join("\n");
}

/** One run list over all lines, "\n" between them. */
export function contentRuns(content: EditorContent, lineMode: boolean): TextRun[] {
  return lines(content, lineMode).flatMap((line, i) => [
    ...(i > 0 ? [{ t: "text" as const, v: "\n" }] : []),
    ...toRuns(line),
  ]);
}

function splitLines(content: InlineContent): InlineContent[] {
  const out: InlineContent[] = [];
  let rest: InlineContent = content;
  for (let at = plainText(rest).indexOf("\n"); at >= 0; at = plainText(rest).indexOf("\n")) {
    const { before, after } = splitInline(rest, at, at + 1);
    out.push(before ?? "");
    rest = after ?? "";
  }
  out.push(rest);
  return out;
}

/** The cell's content after its plain text became `text`: the changed range is replaced. */
export function editContent(content: EditorContent, lineMode: boolean, text: string): EditorContent | null {
  const before = contentText(content, lineMode);
  let start = 0;
  const most = Math.min(before.length, text.length);
  while (start < most && before[start] === text[start]) start++;
  let tail = 0;
  while (tail < most - start && before[before.length - 1 - tail] === text[text.length - 1 - tail]) tail++;
  const runs = contentRuns(content, lineMode);
  const joined = packInline(runs) ?? "";
  const replaced =
    before.length === 0 ? text : replaceRangeInInline(joined, start, before.length - tail, text.slice(start, text.length - tail));
  if (lineMode) return splitLines(replaced);
  return plainText(replaced).length === 0 ? null : replaced;
}

/** Is the range inside a note (for the note button)? */
export function insideNote(content: EditorContent, lineMode: boolean, start: number, end: number): boolean {
  let at = 0;
  for (const run of contentRuns(content, lineMode)) {
    const next = at + run.v.length;
    if (run.t === "note" && start >= at && end <= next && (end > start || (start > at && start < next))) return true;
    at = next;
  }
  return false;
}

export type Segment = { text: string; note: boolean; initial: boolean; match: "current" | "other" | null };

/** The plain text cut wherever its look changes: notes, initial cap, find matches. */
export function segments(
  content: EditorContent,
  lineMode: boolean,
  initialCap: boolean,
  matches: readonly { start: number; end: number; current: boolean }[],
): Segment[] {
  const runs = contentRuns(content, lineMode);
  const text = runs.map((r) => r.v).join("");
  const first = initialCap ? /[\p{L}\p{N}]/u.exec(text) : null;
  const cuts = new Set<number>([0, text.length]);
  let at = 0;
  const notes: [number, number][] = [];
  for (const run of runs) {
    if (run.t === "note") notes.push([at, at + run.v.length]);
    cuts.add(at);
    at += run.v.length;
  }
  if (first) cuts.add(first.index).add(first.index + first[0].length);
  for (const m of matches) cuts.add(Math.min(m.start, text.length)).add(Math.min(m.end, text.length));
  const points = [...cuts].sort((a, b) => a - b);
  const out: Segment[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const start = points[i]!;
    const end = points[i + 1]!;
    if (end <= start) continue;
    const match = matches.find((m) => start >= m.start && end <= m.end);
    out.push({
      text: text.slice(start, end),
      note: notes.some(([a, b]) => start >= a && end <= b),
      initial: first !== null && start === first.index,
      match: match ? (match.current ? "current" : "other") : null,
    });
  }
  return out;
}
