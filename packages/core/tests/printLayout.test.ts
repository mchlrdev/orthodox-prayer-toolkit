import { describe, expect, it } from "vitest";
import {
  buildPrintBook,
  DEFAULT_KIND_STYLES,
  printAnchorKey,
  parsePrintAnchorKey,
  printCells,
  printLineAt,
  printLinesBefore,
  printSpreads,
  printTextLeft,
  type PrintAnchor,
  type Prayer,
} from "../src/index.js";

const prayer: Prayer = {
  id: "p|1",
  type: "prayer",
  variants: [{ lang: "de", variant: "standard", title: "Gebet", license: "x", source: "x" }],
  structure: [
    { id: "b|1", kind: "verse", translations: [{ lang: "de", variant: "standard", lines: ["Amen"] }] },
  ],
};

const { geometry: g } = buildPrintBook({
  prayers: [prayer],
  columns: [{ lang: "de", variant: "standard" }],
  styles: DEFAULT_KIND_STYLES,
});

const anchor = (edge: "s" | "e", page: number, y: number, blockId = "b|1"): PrintAnchor => ({
  value: printAnchorKey({ edge, prayerId: "p|1", blockId, column: 0 }),
  page,
  x: 0,
  y,
});

describe("print layout", () => {
  it("keeps ids with the separator intact", () => {
    const key = { edge: "s" as const, prayerId: "a|b", blockId: "c%7C|d", column: 2 };
    expect(parsePrintAnchorKey(printAnchorKey(key))).toEqual(key);
  });

  it("mirrors the text area: recto pages have the binding on the left", () => {
    expect(printTextLeft(g, 0)).toBe(g.marginInside);
    expect(printTextLeft(g, 1)).toBe(g.marginOutside);
  });

  it("turns start/end markers into a cell, one rect per page", () => {
    const one = printCells([anchor("s", 0, 100), anchor("e", 0, 140)], g);
    expect(one).toHaveLength(1);
    expect(one[0]!.blockId).toBe("b|1");
    expect(one[0]!.rects).toHaveLength(1);
    const [rect] = one[0]!.rects;
    expect(rect).toMatchObject({ page: 0, x: g.marginInside + g.columns[0]!.offset, y: 100, w: g.columns[0]!.width });
    expect(rect!.h).toBeCloseTo(40 + g.baseSize * 0.3);

    const split = printCells([anchor("s", 0, 400), anchor("e", 1, 80)], g)[0]!;
    expect(split.rects.map((r) => r.page)).toEqual([0, 1]);
    expect(split.rects[0]!.h).toBeCloseTo(g.pageHeight - g.marginBottom - 400);
    expect(split.rects[1]!.y).toBe(g.marginTop);
    expect(split.rects[1]!.x).toBe(g.marginOutside + g.columns[0]!.offset);
  });

  it("ignores ends without a start and foreign markers", () => {
    expect(printCells([anchor("e", 0, 10), { value: "opt-content-end", page: 0, x: 0, y: 0 }], g)).toEqual([]);
  });

  it("counts lines on earlier pages", () => {
    // Three lines: first baseline at 0.67em, two more pitches, 0.2em to spare.
    const pieces = [{ h: g.linePitch * 2 + g.baseSize * (0.67 + 0.2) }, { h: 50 }];
    expect(printLinesBefore(pieces, 0, g)).toBe(0);
    expect(printLinesBefore(pieces, 1, g)).toBe(3);
    const cell = { prayerId: "p", blockId: "b", column: 0, rects: [
      { page: 0, x: 0, y: 500, w: 100, h: pieces[0]!.h },
      { page: 1, x: 0, y: 40, w: 100, h: 50 },
    ] };
    expect(printLineAt(cell, 1, 40 + g.linePitch * 1.5, g)).toBe(4);
  });

  it("counts the lines the engine set in each piece over a page break", () => {
    const left = g.marginInside + g.columns[0]!.offset;
    const right = g.marginOutside + g.columns[0]!.offset;
    const other = g.marginInside + g.columns[0]!.offset + g.columns[0]!.width + 20;
    const pages = [
      // Page 1: lines above the cell, three lines in it (two runs on one), the other column.
      { lines: [left, 380, left, 410, left + 30, 410, left, 422, left, 434, other, 410] },
      // Page 2: two lines, then the next Block.
      { lines: [right, 60, right, 72, right, 200] },
    ];
    const split = printCells([anchor("s", 0, 400), anchor("e", 1, 72)], g, pages)[0]!;
    expect(split.rects.map((r) => r.lines)).toEqual([3, 2]);
    expect(printLinesBefore(split.rects, 1, g)).toBe(3);
    // A cell on one page needs no count.
    expect(printCells([anchor("s", 0, 400), anchor("e", 0, 434)], g, pages)[0]!.rects[0]!.lines).toBeUndefined();
  });

  it("lays pages out as spreads with page 1 alone", () => {
    expect(printSpreads(0)).toEqual([]);
    expect(printSpreads(4)).toEqual([[null, 0], [1, 2], [3, null]]);
  });
});
