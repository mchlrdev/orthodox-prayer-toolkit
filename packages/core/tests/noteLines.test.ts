import { describe, expect, it } from "vitest";
import { plainText, toggleNoteLines, toRuns } from "../src/textRuns.js";

const notes = (lines: ReturnType<typeof toggleNoteLines>) =>
  lines.map((l) => toRuns(l).filter((r) => r.t === "note").map((r) => r.v).join("|"));

describe("Note over verse lines", () => {
  // "eins zwei\ndrei vier": from "zwei" into "drei".
  const lines = ["eins zwei", "drei vier"];

  it("marks each line's part", () => {
    const next = toggleNoteLines(lines, 5, 14);
    expect(notes(next)).toEqual(["zwei", "drei"]);
    expect(next.map(plainText)).toEqual(lines);
  });

  it("removes them again, also when only one line has one", () => {
    expect(notes(toggleNoteLines(toggleNoteLines(lines, 5, 14), 5, 14))).toEqual(["", ""]);
    expect(notes(toggleNoteLines(toggleNoteLines(lines, 5, 9), 0, 19))).toEqual(["", ""]);
  });

  it("leaves lines outside the range", () => {
    expect(notes(toggleNoteLines(["a b", "c d", "e f"], 4, 7))).toEqual(["", "c d", ""]);
  });
});
