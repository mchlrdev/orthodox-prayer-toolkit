import { expect, it } from "vitest";
import { buildPieces, piecesContent, piecesPlain, singleLine, type DraftSpan } from "../src/importContent.js";

it("a single plain span reads exactly as its character pieces", () => {
  const text = "  ÄΩ 🌿 \t ";
  const ctx = {
    segment: (id: string) => ({ id, text, look: {} }),
    excluded: new Set(["hidden"]),
  };
  const spans: DraftSpan[] = [
    { seg: "a", start: 0, end: text.length },
    { seg: "a", start: 2, end: 4 },
    { seg: "hidden", start: 0, end: text.length },
    { text: "  " }, { text: " hello " },
  ];
  for (const span of spans) {
    const line = singleLine([span], ctx);
    const pieces = buildPieces([span], ctx);
    expect(line).toBe(piecesPlain(pieces, true));
    expect(line ? { lines: [line] } : null).toEqual(piecesContent(pieces, true));
    expect(line ? { text: line } : null).toEqual(piecesContent(pieces, false));
  }
  expect(singleLine(spans, ctx)).toBeUndefined();
  expect(singleLine([{ text, note: true }], ctx)).toBeUndefined();
  for (const ch of ["\n", "\r", "\u200b", "\ufeff"]) {
    expect(singleLine([{ text: `a${ch}b` }], ctx)).toBeUndefined();
  }
});
