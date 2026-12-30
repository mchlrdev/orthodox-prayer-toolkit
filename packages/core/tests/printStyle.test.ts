import { describe, expect, it } from "vitest";
import {
  printCellStyle,
  printColumnBoxes,
  printDocumentInput,
  resolvePrint,
  DEFAULT_KIND_STYLES,
  type Prayer,
  type PrintInsert,
} from "../src/index.js";

const meta = (lang: string, title: string) => ({ lang, variant: "standard", title, license: "l", source: "s" });

const prayer: Prayer = {
  id: "p",
  type: "prayer",
  variants: [meta("de", "Gebet"), meta("cu", "Моли́тва")],
  structure: [
    {
      id: "b1",
      kind: "heading",
      translations: [{ lang: "de", variant: "standard", text: "Anfang" }],
    },
    {
      id: "b2",
      kind: "verse",
      speaker: "priest",
      translations: [
        { lang: "de", variant: "standard", lines: ["Amen.", [{ t: "note", v: "(leise)" }]] },
        { lang: "cu", variant: "standard", lines: ["Помилуй мѧ, бж҃е, по велицѣй милости твоей"] },
      ],
    },
  ],
};

const options = {
  columns: [
    { lang: "de", variant: "standard" },
    { lang: "cu", variant: "standard" },
  ],
  styles: DEFAULT_KIND_STYLES,
};

/** A 2 × 1 PNG header: enough for its size. */
const png = `data:image/png;base64,${Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 2, 0, 0, 0, 1,
]).toString("base64")}`;

describe("print style", () => {
  it("resolves a Kind as it is printed", () => {
    const print = resolvePrint(undefined, DEFAULT_KIND_STYLES);
    const verse = printCellStyle(meta("cu", "t"), "verse", { print, styles: DEFAULT_KIND_STYLES, fallbackFont: "Source Serif 4" });
    expect(verse).toMatchObject({
      font: "Ponomar",
      fallbackFonts: ["Source Serif 4"],
      size: 10.5,
      lineBox: { mode: "edge", top: 0.67 },
      align: "justify",
      hyphenate: true,
      initialColor: "accent",
      speaker: { weight: 600, color: "accent" },
    });
    expect(verse.pitch).toBeCloseTo(10.5 * 1.17);
    expect(printCellStyle(meta("de", "t"), "@title", { print, styles: DEFAULT_KIND_STYLES }).initialColor).toBeNull();
  });

  it("gives a Prayer as rows with title, speakers, notes and hyphenation points", () => {
    const doc = printDocumentInput(prayer, options);
    expect(doc.title).toBe("Gebet");
    expect(doc.rows.map((r) => r.id)).toEqual(["@title", "b1", "b2"]);
    expect(doc.rows[0]).toMatchObject({ breakBefore: "page", keepWithNext: true });
    expect(doc.rows[1]!.keepWithNext).toBe(true);
    // A column without text still stands, with nothing in it.
    expect(doc.rows[1]!.cells[1]!.spans).toEqual([]);
    const [de, cu] = doc.rows[2]!.cells;
    expect(de!.speaker).toBeDefined();
    expect(de!.spans).toEqual([{ text: "Amen." }, { text: "\n" }, { text: "(leise)", note: true }]);
    expect(cu!.spans[0]!.breaks!.length).toBeGreaterThan(0);
  });

  it("splits two columns by the first column's share", () => {
    const layout = { page: { columnSplit: 60, columnGap: 4 } };
    const [a, b] = printColumnBoxes(resolvePrint(layout, DEFAULT_KIND_STYLES), 2);
    expect(a!.width / (a!.width + b!.width)).toBeCloseTo(0.6);
    expect(b!.x).toBeCloseTo(a!.width + (4 * 72) / 25.4);
  });

  it("carries the page settings, the contents' title and the accent colour", () => {
    const layout = { page: { contents: true, contentsTitle: "Inhalt", padTo: "8" as const, runningHead: false } };
    const doc = printDocumentInput(prayer, { ...options, layout });
    expect(doc.settings).toMatchObject({ contents: true, contentsTitle: "Inhalt", padTo: "8", runningHead: false });
    const plain = printDocumentInput(prayer, options);
    expect(plain.settings.contentsTitle).toBe("Contents");
    expect(plain.settings.runningHead).toBe(true);
    expect(doc.colors.accent).toMatchObject({ name: "Accent", cmyk: [0, 100, 100, 10], spot: false });
    expect(doc.colors.base?.cmyk).toEqual([0, 0, 0, 100]);
    // A layout with its own colours keeps them.
    const own = printDocumentInput(prayer, {
      ...options,
      layout: { colors: { accent: { name: "Rubric Red", cmyk: [0, 100, 100, 10], spot: true } } },
    });
    expect(own.colors.accent).toMatchObject({ name: "Rubric Red", spot: true });
  });

  it("turns inserts into boxes and page breaks", () => {
    const inserts: PrintInsert[] = [
      { id: "i1", type: "image", after: "b1", data: png, width: 50 },
      { id: "i2", type: "pageBreak", after: "b1", to: "right" },
      { id: "i3", type: "blankPage", after: "b2" },
      { id: "i4", type: "image", after: "gone", data: "data:image/svg+xml;base64,PHN2Zy8+" },
    ];
    const doc = printDocumentInput(prayer, { ...options, layout: { inserts } });
    expect(doc.rows.map((r) => r.id)).toEqual(["@title", "b1", "i1", "b2", "i3", "i4"]);
    const image = doc.rows[2]!;
    const text = doc.page.width - doc.page.marginInside - doc.page.marginOutside;
    expect(image.image!.width).toBeCloseTo(text / 2);
    expect(image.height).toBeCloseTo(text / 4);
    expect(doc.rows[3]!.breakBefore).toBe("right");
    expect(doc.rows[4]).toMatchObject({ bare: true, breakBefore: "page" });
    // The one whose Block is gone; its vector picture is read by the kernel.
    expect(doc.problems).toHaveLength(1);
    // Where the break falls, to show and pick it on the pages.
    expect(doc.breaks).toEqual([{ id: "i2", after: "i1" }]);
  });

  it("keeps unchanged rows the same objects, for a view to send only new ones", () => {
    const cache = new Map();
    const inserts: PrintInsert[] = [{ id: "i1", type: "pageBreak", after: "b1" }];
    const first = printDocumentInput(prayer, { ...options, cache });
    const row = (doc: typeof first, id: string) => doc.rows.find((r) => r.id === id)!;

    // A margin changes no row; a page break before a row leaves the cached one alone.
    const margins = printDocumentInput(prayer, { ...options, cache, layout: { page: { marginTop: 30 }, inserts } });
    expect(row(margins, "b1")).toBe(row(first, "b1"));
    expect(row(margins, "b2").breakBefore).toBe("page");
    expect(row(first, "b2").breakBefore).toBe("none");

    // One Kind's size: its rows are new, the others stay.
    const bigger = printDocumentInput(prayer, { ...options, cache, layout: { kinds: { heading: { size: 20 } } } });
    expect(row(bigger, "b1").cells[0]!.look.size).toBe(20);
    expect(row(bigger, "b2")).toBe(row(first, "b2"));

    // A changed Block is new.
    const [a, b] = prayer.structure;
    const edited = { ...prayer, structure: [a!, { ...b!, speaker: undefined }] };
    const after = printDocumentInput(edited, { ...options, cache });
    expect(row(after, "b2").cells[0]!.speaker).toBeUndefined();
    expect(row(after, "b2")).toEqual(printDocumentInput(edited, options).rows.find((r) => r.id === "b2"));
  });
});

describe("the cover in the print input", () => {
  // A 1 × 2 px PNG.
  const picture =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAAAAAC86un7AAAADElEQVR4nGNoYGgAAAIEAQHNMi3gAAAAAElFTkSuQmCC";

  it("is null without a cover", () => {
    const input = printDocumentInput(prayer, { ...options, layout: {} });
    expect(input.cover).toBeNull();
  });

  it("resolves the sides, with paper as the title colour on a background", () => {
    const layout = {
      cover: { mode: "separate" as const, background: "accent", backText: "Kloster", frontImage: { data: picture } },
    };
    const input = printDocumentInput(prayer, { ...options, layout });
    const cover = input.cover!;
    expect(cover.title.text).toBe("Gebet");
    expect(cover.title.look.run.color).toBe("paper");
    expect(input.colors.paper?.cmyk).toEqual([0, 0, 0, 0]);
    expect(cover.frontImage).toMatchObject({ ratio: 2, share: 0.7, bleed: false });
    expect(cover.backText?.look.align).toBe("justify");
    expect(cover.spine).toMatchObject({ width: null, down: true });
    expect(cover.spine.perLeaf).toBeCloseTo((0.1 * 72) / 25.4);
  });

  it("puts the subtitle in the title's colour on a coloured background only", () => {
    const subtitle = (cover: object) =>
      printDocumentInput(prayer, { ...options, layout: { cover: { mode: "separate", subtitle: "s", ...cover } } }).cover!
        .subtitle!.look.run.color;
    expect(subtitle({})).toBe("base");
    expect(subtitle({ background: "accent" })).toBe("paper");
    expect(subtitle({ background: "accent", titleColor: "base" })).toBe("base");
  });

  it("names a picture it cannot set, and leaves a vector picture's size to the kernel", () => {
    const svg = "data:image/svg+xml;base64,PHN2Zy8+";
    const layout = {
      cover: { mode: "pages" as const, backImage: { data: "data:image/png;base64,AAAA" }, frontImage: { data: svg } },
      inserts: [{ id: "i1", type: "image" as const, after: null, data: svg }],
    };
    const input = printDocumentInput(prayer, { ...options, layout });
    expect(input.cover?.backImage).toBeNull();
    expect(input.problems).toContain("Back cover image cannot be set");
    expect(input.cover?.frontImage?.ratio).toBe(0);
    const row = input.rows.find((r) => r.id === "i1")!;
    expect(row.image).toMatchObject({ height: 0 });
    expect(row.image!.maxHeight).toBeGreaterThan(row.image!.width);
  });
});

it("tracks the editions and order of equally styled columns in cached rows", () => {
  const variants = ["first", "second"].map(variant => ({
    ...meta("de", variant), variant, speakers: { priest: { short: variant } },
  }));
  const p = { ...prayer, variants, structure: [{ ...prayer.structure[1]!,
    translations: variants.map(({ lang, variant }) => ({ lang, variant, text: variant })),
  }] };
  const cache = new Map();
  for (const columns of [[variants[0]!], [variants[1]!], variants, [...variants].reverse()]) {
    expect(printDocumentInput(p, { ...options, columns, cache })).toEqual(printDocumentInput(p, { ...options, columns }));
  }
});
