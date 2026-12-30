import { describe, expect, it } from "vitest";
import {
  copyLayoutStyle,
  printDocumentInput,
  removeBlockOverride,
  resetBlockOverride,
  restyleLayout,
  sanitizeLayout,
  setBlockOverride,
  setBlockValue,
  setKindValue,
  type Prayer,
  type PrayerLayout,
} from "../src/index.js";

const prayer: Prayer = {
  id: "p",
  variants: [{ lang: "de", variant: "a", title: "T", license: "", source: "" }],
  structure: ["one", "two"].map((id) => ({ id, kind: "verse", translations: [{ lang: "de", variant: "a", text: id }] })),
} as Prayer;

const sizes = (layout: PrayerLayout) =>
  printDocumentInput(prayer, { columns: [{ lang: "de", variant: "a" }], styles: {}, layout })
    .rows.filter((r) => r.id === "one" || r.id === "two")
    .map((r) => r.cells[0]!.look.size);

describe("Block override", () => {
  const big = setBlockValue({}, "one", "size", 20);

  it("sets one Block apart and follows the Kind in what it does not set", () => {
    const [one, two] = sizes(big);
    expect(one).not.toBe(two);
    const leading = setKindValue(big, "verse", "size", 8);
    expect(sizes(leading)[0]).toBe(one);
    expect(sizes(leading)[1]).not.toBe(two);
  });

  it("keeps its values while off and prints the Kind then", () => {
    const off = setBlockOverride(big, "one", false);
    expect(new Set(sizes(off)).size).toBe(1);
    expect(off.blocks!.one).toEqual({ on: false, size: 20 });
    expect(sizes(setBlockOverride(off, "one", true))).toEqual(sizes(big));
  });

  it("can follow the Kind again, or go", () => {
    expect(resetBlockOverride(big, "one").blocks).toEqual({ one: { on: true } });
    expect(removeBlockOverride(big, "one")).toEqual({});
    expect(setBlockOverride(setBlockOverride({}, "one", true), "one", false)).toEqual({});
  });

  it("is read from a file, and belongs to its Prayer alone", () => {
    expect(sanitizeLayout(JSON.parse(JSON.stringify(big)))).toEqual(big);
    expect(copyLayoutStyle(big).blocks).toBeUndefined();
    expect(restyleLayout(big, {}).blocks).toEqual(big.blocks);
  });
});
