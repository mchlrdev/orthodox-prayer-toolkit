/** One run list over a cell's lines. */
import { isRunArray, toRuns, type InlineContent, type TextRun } from "@orthodox-prayer-toolkit/core";
import type { EditorContent } from "./types";

function lines(content: EditorContent, lineMode: boolean): InlineContent[] {
  if (!lineMode || typeof content === "string" || isRunArray(content)) {
    return [content as InlineContent];
  }
  return content as InlineContent[];
}

/** One run list over all lines, "\n" between them. */
export function contentRuns(content: EditorContent, lineMode: boolean): TextRun[] {
  return lines(content, lineMode).flatMap((line, i) => [
    ...(i > 0 ? [{ t: "text" as const, v: "\n" }] : []),
    ...toRuns(line),
  ]);
}
