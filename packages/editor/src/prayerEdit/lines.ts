/**
 * Verse content as lines, without the DOM. Offsets count the lines' plain
 * text joined with "\n", as the editor shows it.
 */
import { isRunArray, packInline, plainText, toRuns, type InlineContent, type TextRun } from "@orthodox-prayer-toolkit/core";

/** Map a plain offset to line index + local offset (`\\n` separators). */
export function mapOffsetToLine(
  lines: InlineContent[],
  offset: number,
): { lineIndex: number; local: number } {
  let remaining = offset;
  for (let i = 0; i < lines.length; i++) {
    const len = plainText(lines[i]!).length;
    if (remaining <= len) {
      return { lineIndex: i, local: remaining };
    }
    remaining -= len;
    if (i < lines.length - 1) {
      if (remaining === 0) {
        return { lineIndex: i + 1, local: 0 };
      }
      remaining -= 1;
    }
  }
  const last = Math.max(0, lines.length - 1);
  return {
    lineIndex: last,
    local: plainText(lines[last] ?? "").length,
  };
}

/** One inline value split at its "\n"s, notes kept. */
export function inlineToLines(content: InlineContent): InlineContent[] {
  const lines: TextRun[][] = [[]];
  for (const run of toRuns(content)) {
    const parts = run.v.split("\n");
    parts.forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part) lines[lines.length - 1]!.push({ ...run, v: part });
    });
  }
  return lines.map((runs) => packInline(runs) ?? "");
}

export function linesToInline(lines: InlineContent[]): InlineContent {
  const runs: TextRun[] = [];
  lines.forEach((line, i) => {
    if (i > 0) runs.push({ t: "text", v: "\n" });
    runs.push(...toRuns(line));
  });
  return packInline(runs) ?? "";
}

/** Content as lines: one inline value is one line. */
export function asLines(content: InlineContent | InlineContent[]): InlineContent[] {
  if (typeof content === "string" || isRunArray(content)) return [content];
  return content;
}
