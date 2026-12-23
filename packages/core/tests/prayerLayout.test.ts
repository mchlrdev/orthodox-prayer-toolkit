import { describe, expect, it } from "vitest";
import {
  addEdition,
  addInsert,
  buildPrintBook,
  colorIdFor,
  copyLayoutStyle,
  dataUrlPixelSize,
  decodeDataUrl,
  DEFAULT_KIND_STYLES,
  encodeBase64,
  imagePixelSize,
  insertImagePath,
  insertsInOrder,
  isEmptyLayout,
  isEmptyLayoutFile,
  layoutEdition,
  layoutFileText,
  moveInsert,
  printInsertBoxes,
  putEdition,
  removeEdition,
  renameEdition,
  renameLayoutFileKind,
  sanitizeLayoutFile,
  sniffImageMime,
  isLayoutPath,
  isPrayerFilename,
  layoutFonts,
  layoutPathFor,
  renameLayoutKind,
  resetKind,
  resolvePrint,
  sanitizeLayout,
  setKindFont,
  setKindValue,
  setLayoutColor,
  setLayoutValue,
  type Prayer,
  type PrayerLayout,
  type PrayerLayoutFile,
  type PrintInsert,
} from "../src/index.js";

const empty: PrayerLayout = {};

describe("layout files", () => {
  it("sit next to their Prayer and are not Prayers", () => {
    expect(layoutPathFor("trisagion.json")).toBe("trisagion.layout.json");
    expect(layoutPathFor("sub/Vater Unser.json")).toBe("sub/Vater Unser.layout.json");
    expect(isLayoutPath("sub/a.layout.json")).toBe(true);
    expect(isPrayerFilename("sub/a.layout.json")).toBe(false);
    expect(isPrayerFilename("a.json")).toBe(true);
  });
});

describe("sanitizeLayout", () => {
  it("keeps valid values, clamps numbers and reports the rest", () => {
    const problems: { path: string }[] = [];
    const layout = sanitizeLayout(
      {
      page: { format: "A6", bleed: 50, marginTop: "x", unknown: 1 },
      text: { size: 11 },
      languages: { cu: { font: "Ponomar", scale: 9 }, "not a tag": { font: "X" } },
      colors: { gold: { name: "Gold", cmyk: [0, 20, 80, 10], spot: true }, Bad: { name: "x" } },
      kinds: { heading: { size: 14, align: "sideways", fonts: { de: "EB Garamond" } } },
      },
      "",
      problems as never,
    );
    expect(layout.page).toEqual({ format: "A6", bleed: 10 });
    expect(layout.text).toEqual({ size: 11 });
    expect(layout.languages).toEqual({ cu: { font: "Ponomar", scale: 2 } });
    expect(Object.keys(layout.colors ?? {})).toEqual(["gold"]);
    expect(layout.kinds).toEqual({ heading: { size: 14, fonts: { de: "EB Garamond" } } });
    expect(problems.map((p) => p.path).sort()).toEqual(
      ["colors.Bad", "kinds.heading.align", "languages.not a tag", "page.bleed", "page.marginTop"].sort(),
    );
  });

  it("reads editions and notices a file from a newer app", () => {
    const { file, problems, newer } = sanitizeLayoutFile({
      formatVersion: 1,
      editions: [
        { id: "a5", name: "A5 booklet", page: { format: "A5" } },
        { id: "a5", name: "Twice" },
        { id: "Not An Id" },
        { id: "a6", page: { format: "A6" } },
      ],
    });
    expect(newer).toBe(false);
    expect(file.editions.map((e) => [e.id, e.name])).toEqual([
      ["a5", "A5 booklet"],
      ["a6", "a6"],
    ]);
    expect(problems.map((p) => p.path)).toEqual(["editions.1", "editions.2"]);
    expect(sanitizeLayoutFile({ formatVersion: 2, editions: [] }).newer).toBe(true);
  });
});

describe("editions", () => {
  const none: PrayerLayoutFile = { formatVersion: 1, editions: [] };

  it("start from the default edition and need no file while it is empty", () => {
    expect(layoutEdition(none, "x")).toMatchObject({ id: "main", name: "Main" });
    expect(isEmptyLayoutFile(none)).toBe(true);
    const set = putEdition(none, { ...setLayoutValue(empty, "page", "format", "A6"), id: "main", name: "Main" });
    expect(isEmptyLayoutFile(set)).toBe(false);
    expect(JSON.parse(layoutFileText(set))).toEqual({
      formatVersion: 1,
      editions: [{ page: { format: "A6" }, id: "main", name: "Main" }],
    });
  });

  it("are added as copies, renamed by name only, and the last one stays", () => {
    const base = putEdition(none, { ...setLayoutValue(empty, "page", "format", "A6"), id: "main", name: "Main" });
    const { file, id } = addEdition(base, "Pocket book", layoutEdition(base, "main"));
    expect(id).toBe("pocket-book");
    expect(layoutEdition(file, id).page).toEqual({ format: "A6" });
    const renamed = renameEdition(file, id, "  Pocket  ");
    expect(layoutEdition(renamed, id)).toMatchObject({ id: "pocket-book", name: "Pocket" });
    const one = removeEdition(renamed, "main");
    expect(one.editions.map((e) => e.id)).toEqual(["pocket-book"]);
    expect(removeEdition(one, "pocket-book")).toBe(one);
    // A new edition of a file without one keeps the default edition.
    expect(addEdition(none, "Big").file.editions.map((e) => e.id)).toEqual(["main", "big"]);
  });

  it("follow a Kind rename in every edition", () => {
    const file = putEdition(
      putEdition(none, { ...setKindValue(empty, "refrain", "italic", true), id: "main", name: "Main" }),
      { ...setKindValue(empty, "refrain", "size", 9), id: "b", name: "B" },
    );
    const renamed = renameLayoutFileKind(file, "refrain", "chorus");
    expect(renamed.editions.map((e) => e.kinds)).toEqual([{ chorus: { italic: true } }, { chorus: { size: 9 } }]);
    expect(renamed.editions.map((e) => e.name)).toEqual(["Main", "B"]);
  });

  it("copy the style of another layout without its inserts", () => {
    const from: PrayerLayout = { page: { format: "A6" }, inserts: [{ id: "i1", type: "pageBreak", after: "b1" }] };
    expect(copyLayoutStyle(from)).toEqual({ page: { format: "A6" } });
  });
});

describe("resolvePrint", () => {
  it("inherits from the Kind style when the layout sets nothing", () => {
    const print = resolvePrint(empty, DEFAULT_KIND_STYLES);
    expect(print.page.width).toBe(148);
    const heading = print.kind("heading");
    expect(heading.size).toBeCloseTo(10.5 * 1.125, 1);
    expect(heading.color).toBe("accent");
    expect(heading.keepWithNext).toBe(true);
    expect(print.kind("verse").initial).toBe(true);
    expect(print.kind("verse").align).toBe("justify");
    expect(print.language("cu").font).toBe("Ponomar");
    expect(print.language("de").font).toBe("Source Serif 4");
  });

  it("lets layout values win and keeps format sizes", () => {
    let layout = setLayoutValue(empty, "page", "format", "A6");
    layout = setLayoutValue(layout, "page", "width", 300);
    layout = setKindValue(layout, "heading", "size", 16);
    layout = setKindFont(layout, "heading", "de", "EB Garamond");
    const print = resolvePrint(layout, DEFAULT_KIND_STYLES);
    expect(print.page.width).toBe(105);
    expect(print.kind("heading").size).toBe(16);
    expect(print.kindFont("heading", "de-AT")).toBe("EB Garamond");
    expect(print.kindFont("heading", "cu")).toBe("Ponomar");
    expect(layoutFonts(layout)).toEqual(["EB Garamond"]);
  });

  it("follows the body size when a Kind sets no size", () => {
    const print = resolvePrint(setLayoutValue(empty, "text", "size", 12), DEFAULT_KIND_STYLES);
    expect(print.kind("verse").size).toBe(12);
    expect(print.kind("verse").spaceBefore).toBeCloseTo(10.8);
  });
});

describe("layout edits", () => {
  it("leave nothing behind when reset", () => {
    let layout = setKindValue(empty, "verse", "size", 12);
    layout = setKindValue(layout, "verse", "size", undefined);
    expect(isEmptyLayout(layout)).toBe(true);
    layout = setKindValue(empty, "verse", "italic", true);
    expect(isEmptyLayout(resetKind(layout, "verse"))).toBe(true);
  });

  it("drop a removed colour from the Kinds that used it", () => {
    let layout = setLayoutColor(empty, "gold", { name: "Gold", cmyk: [0, 20, 80, 10], spot: true });
    layout = setKindValue(layout, "heading", "color", "gold");
    expect(resolvePrint(layout, DEFAULT_KIND_STYLES).kind("heading").color).toBe("gold");
    layout = setLayoutColor(layout, "gold", null);
    expect(layout.kinds).toBeUndefined();
    expect(colorIdFor("Gold", ["gold"])).toBe("gold-2");
  });

  it("move with a Kind rename", () => {
    const layout = renameLayoutKind(setKindValue(empty, "refrain", "italic", true), "refrain", "chorus");
    expect(layout.kinds).toEqual({ chorus: { italic: true } });
  });
});

describe("buildPrintBook with a layout", () => {
  const prayer: Prayer = {
    id: "p1",
    type: "prayer",
    variants: [{ lang: "de", variant: "standard", title: "Gebet", license: "x", source: "x" }],
    structure: [
      { id: "b1", kind: "heading", translations: [{ lang: "de", variant: "standard", text: "Anfang" }] },
      { id: "b2", kind: "verse", translations: [{ lang: "de", variant: "standard", text: "Amen" }] },
    ],
  };
  const columns = [{ lang: "de", variant: "standard" }];

  it("writes one style per Kind and the page settings", () => {
    let layout = setLayoutValue(empty, "page", "format", "A6");
    layout = setKindValue(layout, "heading", "breakBefore", "right");
    layout = setKindValue(layout, "heading", "caps", "small");
    layout = setKindValue(layout, "verse", "initial", false);
    const { source, geometry, kinds } = buildPrintBook({ prayers: [prayer], columns, styles: DEFAULT_KIND_STYLES, layout });
    expect(source).toContain("width: 105mm, height: 148mm");
    expect(source).toMatch(/#let opt-k\d = \(size: 11\.8pt.*caps: "small".*brk: "right"\) \/\/ heading/);
    expect(source).not.toContain("opt-initial(\"A\")");
    expect(geometry.pageWidth).toBeCloseTo((105 * 72) / 25.4);
    expect(kinds.verse!.linePitch).toBeCloseTo(10.5 * 1.17);
  });

  it("splits two columns by the first column's share", () => {
    const two: Prayer = {
      ...prayer,
      variants: [...prayer.variants, { lang: "en", variant: "standard", title: "Prayer", license: "x", source: "x" }],
    };
    const layout = setLayoutValue(empty, "page", "columnSplit", 60);
    const { geometry, source } = buildPrintBook({
      prayers: [two],
      columns: [...columns, { lang: "en", variant: "standard" }],
      styles: DEFAULT_KIND_STYLES,
      layout,
    });
    const [a, b] = geometry.columns;
    expect(a!.width / (a!.width + b!.width)).toBeCloseTo(0.6);
    expect(source).toContain("columns: (60fr, 40fr)");
  });
});

/** A 1×1 PNG. */
const PNG_1PX =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("inserts", () => {
  const blocks = ["b1", "b2", "b3"];

  it("are read only when complete; images only as data URLs the print takes", () => {
    const problems: { path: string; message: string }[] = [];
    const layout = sanitizeLayout(
      {
        inserts: [
          { id: "i1", type: "pageBreak", after: "b1", to: "right" },
          { id: "i2", type: "image", after: null, data: PNG_1PX, name: "dot.png", width: 500, placement: "page" },
          { id: "i3", type: "image", after: "b2", data: "data:text/html;base64,PGI+" },
          { id: "i1", type: "blankPage", after: "b2" },
          { id: "i4", type: "sticker", after: "b2" },
        ],
      },
      "",
      problems,
    );
    expect(layout.inserts).toEqual([
      { id: "i1", type: "pageBreak", after: "b1", to: "right" },
      { id: "i2", type: "image", after: null, data: PNG_1PX, name: "dot.png", width: 100, placement: "page" },
    ]);
    expect(problems.map((p) => p.path)).toEqual(["inserts.2", "inserts.3", "inserts.4"]);
  });

  it("keep their order at one place and move past Blocks one step at a time", () => {
    let list: PrintInsert[] = [];
    list = addInsert(list, { id: "a", type: "pageBreak", after: "b2" });
    list = addInsert(list, { id: "b", type: "blankPage", after: "b1" });
    list = addInsert(list, { id: "c", type: "blankPage", after: "b2" });
    expect(insertsInOrder(list, blocks).map((i) => i.id)).toEqual(["b", "a", "c"]);
    list = moveInsert(list, "c", -1, blocks);
    expect(insertsInOrder(list, blocks).map((i) => i.id)).toEqual(["b", "c", "a"]);
    list = moveInsert(list, "c", -1, blocks);
    expect(list.find((i) => i.id === "c")!.after).toBe("b1");
    expect(insertsInOrder(list, blocks).map((i) => i.id)).toEqual(["b", "c", "a"]);
    list = moveInsert(list, "a", 1, blocks);
    expect(list.find((i) => i.id === "a")!.after).toBe("b3");
    list = moveInsert(list, "b", -1, blocks);
    list = moveInsert(list, "b", -1, blocks);
    expect(list.find((i) => i.id === "b")!.after).toBeNull();
    expect(moveInsert(list, "b", -1, blocks)).toEqual(list);
    // An orphan moves to the last Block.
    const orphan = moveInsert([{ id: "o", type: "pageBreak", after: "gone" }], "o", -1, blocks);
    expect(orphan[0]!.after).toBe("b3");
  });

  it("know image types by content and read pixel sizes", () => {
    const bytes = decodeDataUrl(PNG_1PX);
    expect(sniffImageMime(bytes)).toBe("image/png");
    expect(imagePixelSize(bytes)).toEqual({ width: 1, height: 1 });
    expect(dataUrlPixelSize(PNG_1PX)).toEqual({ width: 1, height: 1 });
    expect(encodeBase64(bytes)).toBe(PNG_1PX.split(",")[1]);
    const svg = new TextEncoder().encode('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(sniffImageMime(svg)).toBe("image/svg+xml");
    expect(sniffImageMime(new TextEncoder().encode("<html>"))).toBeNull();
    expect(insertImagePath(PNG_1PX)).toMatch(/^img\/[0-9a-f]{16}\.png$/);
  });

  it("are set between the Blocks with markers, and their images become files", () => {
    const prayer: Prayer = {
      id: "p1",
      type: "prayer",
      variants: [{ lang: "de", variant: "standard", title: "Gebet", license: "x", source: "x" }],
      structure: blocks.map((id) => ({ id, kind: "verse", translations: [{ lang: "de", variant: "standard", text: id }] })),
    };
    const layout: PrayerLayout = {
      inserts: [
        { id: "i1", type: "image", after: "b1", data: PNG_1PX, width: 50 },
        { id: "i2", type: "pageBreak", after: "b2", to: "right" },
        { id: "i3", type: "blankPage", after: "gone" },
      ],
    };
    const book = buildPrintBook({ prayers: [prayer], columns: [{ lang: "de", variant: "standard" }], styles: DEFAULT_KIND_STYLES, layout });
    const path = insertImagePath(PNG_1PX)!;
    expect(book.files).toEqual({ [path]: PNG_1PX });
    expect(book.orphans).toEqual(["i3"]);
    const at = (s: string) => book.source.indexOf(s);
    expect(at(`#opt-image("i1", "/${path}", width: 50%, col: none`)).toBeGreaterThan(at('"b1"'));
    expect(at('#metadata("i|s|" + "i2")#opt-break-right()')).toBeGreaterThan(at('"b2"'));
    expect(at('#opt-blank-page("i3")')).toBeGreaterThan(at('"b3"'));

    const g = book.geometry;
    const boxes = printInsertBoxes(
      [
        { value: "i|s|i1", page: 0, x: 0, y: 100, },
        { value: "i|e|i1", page: 0, x: 0, y: 160 },
        { value: "i|s|i2", page: 0, x: 0, y: 200 },
        { value: "i|p|i3", page: 3, x: 0, y: 0 },
      ],
      g,
    );
    expect(boxes.map((b) => [b.id, b.shape, b.page, Math.round(b.h)])).toEqual([
      ["i1", "block", 0, 60],
      ["i2", "break", 0, 0],
      ["i3", "page", 3, Math.round(g.pageHeight)],
    ]);
  });
});
