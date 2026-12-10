import { describe, expect, it } from "vitest";
import { groupLineBoxes } from "../src/lineBoxes";

const box = (top: number, bottom: number, left = 0, right = 10) => ({ top, bottom, left, right });

describe("groupLineBoxes", () => {
  it("keeps touching lines apart (tight print line height)", () => {
    // Glyph boxes 16px high on a 13.35px pitch overlap by ~2.6px.
    const lines = groupLineBoxes([box(332, 348), box(346, 362), box(359, 375), box(372, 388), box(386, 402)]);
    expect(lines.map((l) => l.top)).toEqual([332, 346, 359, 372, 386]);
  });

  it("merges the pieces of one line (initial, note span)", () => {
    const lines = groupLineBoxes([box(100, 130, 0, 12), box(110, 126, 12, 80), box(112, 124, 80, 120), box(135, 151)]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual({ top: 100, bottom: 130, left: 0, right: 120 });
  });

  it("separates lines on a normal editor line height", () => {
    expect(groupLineBoxes([box(0, 20), box(28, 48), box(56, 76)])).toHaveLength(3);
  });

  it("ignores empty rects", () => {
    expect(groupLineBoxes([box(5, 5), box(0, 20)])).toEqual([box(0, 20)]);
  });
});
