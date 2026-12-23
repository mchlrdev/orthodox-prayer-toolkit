import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildPrintBook,
  buildPrintCover,
  cropSlugMm,
  decodeDataUrl,
  DEFAULT_KIND_STYLES,
  parsePrintAnchorKey,
  printCells,
  printInsertBoxes,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";

// The addon is built with Rust (pnpm build:addon); without it these tests skip.
const addonFile = fileURLToPath(new URL(`../typeset.${process.platform}-${process.arch}.node`, import.meta.url));
const built = existsSync(addonFile);
const addon = built ? await import("../index.js") : null;
const engine = addon ? new addon.TypesetEngine([addon.bundledFontDir], false) : null;

/** A minimal ICC v2 profile with a `desc` tag (what the PDF/X step checks). */
function iccProfile(space: "CMYK" | "RGB ", deviceClass = "prtr", name = "Test Coated"): Buffer {
  const tagOffset = 144;
  const tagLength = 12 + name.length + 1;
  const bytes = Buffer.alloc(tagOffset + tagLength);
  bytes.writeUInt32BE(bytes.length, 0);
  bytes.write(deviceClass, 12, "latin1");
  bytes.write(space, 16, "latin1");
  bytes.write("Lab ", 20, "latin1");
  bytes.write("acsp", 36, "latin1");
  bytes.writeUInt32BE(1, 128);
  bytes.write("desc", 132, "latin1");
  bytes.writeUInt32BE(tagOffset, 136);
  bytes.writeUInt32BE(tagLength, 140);
  bytes.write("desc", tagOffset, "latin1");
  bytes.writeUInt32BE(name.length + 1, tagOffset + 8);
  bytes.write(name, tagOffset + 12, "latin1");
  return bytes;
}

const prayer: Prayer = {
  id: "p1",
  type: "prayer",
  variants: [
    { lang: "de", variant: "standard", title: "Gebet", license: "x", source: "x" },
    { lang: "cu", variant: "standard", title: "Моли́тва", license: "x", source: "x" },
  ],
  structure: [
    {
      id: "b1",
      kind: "verse",
      translations: [
        { lang: "de", variant: "standard", lines: ["Christus ist erstanden von den Toten"] },
        { lang: "cu", variant: "standard", lines: ["Хрїсто́съ воскре́се и҆з̾ ме́ртвыхъ"] },
      ],
    },
  ],
};

const book = buildPrintBook({
  prayers: [prayer],
  columns: [
    { lang: "de", variant: "standard" },
    { lang: "cu", variant: "standard" },
  ],
  styles: DEFAULT_KIND_STYLES,
});

describe.skipIf(!built)("print engine", () => {
  it("ships its print fonts", () => {
    expect(engine!.families()).toEqual(expect.arrayContaining(["Source Serif 4", "Ponomar"]));
  });

  it("adds the fonts of a folder once (a Library's fonts folder)", () => {
    const bare = new addon!.TypesetEngine([], false);
    expect(bare.families()).not.toContain("Ponomar");
    expect(bare.addFontDir(addon!.bundledFontDir)).toBeGreaterThan(0);
    expect(bare.families()).toEqual(expect.arrayContaining(["Source Serif 4", "Ponomar"]));
    expect(bare.addFontDir(addon!.bundledFontDir)).toBe(0);
    expect(bare.addFontDir("/no/such/folder")).toBe(0);
    expect(bare.compile('#set text(font: "Ponomar")\nАминь').warnings).toEqual([]);
  });

  it("sets a book and finds both cell markers of each Block", () => {
    const result = engine!.compile(book.source);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.pages.length).toBeGreaterThan(0);
    const keys = result.anchors.map((a) => parsePrintAnchorKey(a.value)).filter(Boolean);
    for (const column of [0, 1]) {
      expect(keys).toContainEqual({ edge: "s", prayerId: "p1", blockId: "b1", column });
      expect(keys).toContainEqual({ edge: "e", prayerId: "p1", blockId: "b1", column });
    }
    expect(engine!.pageSvg(0)).toContain("<svg");
  });

  it("refuses a page asked for by an older compile", () => {
    const result = engine!.compile(book.source);
    const hash = result.pages[0]!.hash;
    expect(engine!.pageSvg(0, hash)).toContain("<svg");
    expect(() => engine!.pageSvg(0, "0".repeat(32))).toThrow(/stale page/);
  });

  it("makes the PDF from the source it is given, with dates, boxes and PDF 1.6", () => {
    engine!.compile("#set page(width: 50pt, height: 50pt)\nother");
    const pdf = engine!.pdf(book.source).toString("latin1");
    expect(pdf.startsWith("%PDF-1.6")).toBe(true);
    expect(pdf).toContain("/TrimBox");
    expect(pdf).toContain("/BleedBox");
    expect(pdf).toContain("/CreationDate");
    expect(pdf).not.toContain("/OutputIntents");
    // The engine now holds that source too.
    expect(engine!.compile(book.source).pages.length).toBeGreaterThan(0);
  });

  it("refuses to make a PDF from a source with errors", () => {
    expect(() => engine!.pdf("#let x = ")).toThrow(/errors/);
  });

  it("makes PDF/X-4 with a custom CMYK printer profile", () => {
    const pdf = engine!.pdf(book.source, { outputProfile: iccProfile("CMYK") }).toString("latin1");
    expect(pdf).toContain("/OutputIntents");
    expect(pdf).toContain("/GTS_PDFX");
    expect(pdf).toMatch(/OutputConditionIdentifier\s*\(Custom\)/);
    expect(pdf).toMatch(/\/OutputCondition\s*\(Test Coated\)/);
    expect(pdf).not.toContain("/RegistryName");
    expect(pdf).toMatch(/\/Trapped\s*\/False/);
    for (const key of ["pdfxid:GTS_PDFXVersion", "pdf:Trapped", "xmpMM:VersionID", "xmp:CreateDate"]) {
      expect(pdf).toContain(key);
    }
  });

  it("names a registered output condition", () => {
    const pdf = engine!
      .pdf(book.source, { outputProfile: iccProfile("CMYK"), outputCondition: "FOGRA39" })
      .toString("latin1");
    expect(pdf).toMatch(/OutputConditionIdentifier\s*\(FOGRA39\)/);
    expect(pdf).toContain("/RegistryName");
  });

  it("checks output profiles: CMYK printer profiles only", () => {
    expect(addon!.inspectOutputProfile(iccProfile("CMYK"))).toEqual({ description: "Test Coated" });
    expect(() => addon!.inspectOutputProfile(iccProfile("RGB ", "mntr"))).toThrow(/CMYK/);
    expect(() => addon!.inspectOutputProfile(iccProfile("CMYK", "scnr"))).toThrow(/CMYK/);
    expect(() => addon!.inspectOutputProfile(Buffer.from("not a profile at all"))).toThrow(/not an ICC/);
    expect(() => engine!.pdf(book.source, { outputProfile: iccProfile("RGB ", "mntr") })).toThrow(/CMYK/);
  });

  it("sets every Kind print option without errors", () => {
    const all = {
      size: 13, weight: "700", italic: true, color: "gold", tracking: 0.05, leading: 1.4,
      align: "end", hyphenate: false, firstIndent: 1, indent: 5, spaceBefore: 12, spaceAfter: 3,
      caps: "small", initial: true, keepWithNext: true, keepTogether: true, breakBefore: "right",
    } as const;
    const layout = {
      formatVersion: 1,
      page: { format: "custom" as const, width: 120, height: 180, columnSplit: 40, runningHead: false, folio: "center" as const },
      text: { size: 9, leading: 1.3, spacing: 4, hyphenate: false },
      languages: { cu: { scale: 1.2 }, de: { font: "Not An Installed Font" } },
      colors: { gold: { name: "Gold", cmyk: [0, 20, 80, 10] as [number, number, number, number], spot: true } },
      kinds: {
        verse: { ...all, fonts: { de: "Ponomar" } },
        "@title": { caps: "upper" as const, align: "start" as const },
        "@speaker": { caps: "upper" as const, italic: true, color: "base" },
        "@note": { weight: "300", tracking: 0.1 },
      },
    };
    const styled = buildPrintBook({
      prayers: [{ ...prayer, structure: [...prayer.structure, { ...prayer.structure[0]!, id: "b2", speaker: "priest" }] }],
      columns: [
        { lang: "de", variant: "standard" },
        { lang: "cu", variant: "standard" },
      ],
      styles: DEFAULT_KIND_STYLES,
      layout,
    });
    const result = engine!.compile(styled.source);
    expect(result.errors).toEqual([]);
    expect(result.anchors.length).toBe(8);
    // Start on a right page: the verse Block moves to page 3.
    expect(result.anchors.find((a) => a.value.startsWith("s|p1|b1"))!.page).toBe(2);
    expect(result.warnings.join(" ")).toMatch(/unknown font family: not an installed font/i);
  });

  it("sets front matter and pads to a multiple of pages", () => {
    const padded = buildPrintBook({
      prayers: [prayer],
      columns: [{ lang: "de", variant: "standard" }],
      styles: DEFAULT_KIND_STYLES,
      layout: { page: { titlePage: true, contents: true, padTo: "8" } },
    });
    const result = engine!.compile(padded.source);
    expect(result.errors).toEqual([]);
    expect(result.pages.length % 8).toBe(0);
  });

  it("sets Variants with region and script subtags", () => {
    const tagged = buildPrintBook({
      prayers: [
        {
          ...prayer,
          variants: [
            { lang: "en-US", variant: "standard", title: "Prayer", license: "x", source: "x" },
            { lang: "sr-Latn", variant: "standard", title: "Molitva", license: "x", source: "x" },
          ],
          structure: [
            {
              id: "b1",
              kind: "verse",
              translations: [
                { lang: "en-US", variant: "standard", text: "Amen" },
                { lang: "sr-Latn", variant: "standard", text: "Amin" },
              ],
            },
          ],
        },
      ],
      columns: [
        { lang: "en-US", variant: "standard" },
        { lang: "sr-Latn", variant: "standard" },
      ],
      styles: DEFAULT_KIND_STYLES,
    });
    const result = engine!.compile(tagged.source);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("sets every print font at the line pitch the editor uses", () => {
    for (const [lang, words] of [
      ["de", "Herr erbarme dich unser und rette uns "],
      ["cu", "Го́споди поми́луй на́съ и спаси́ на́съ "],
    ] as const) {
      const long = buildPrintBook({
        prayers: [
          {
            id: "p",
            type: "prayer",
            variants: [{ lang, variant: "s", title: "T", license: "x", source: "x" }],
            structure: [{ id: "b", kind: "prose", translations: [{ lang, variant: "s", text: words.repeat(40) }] }],
          },
        ],
        columns: [{ lang, variant: "s" }],
        styles: DEFAULT_KIND_STYLES,
      });
      const result = engine!.compile(long.source);
      const start = result.anchors.find((a) => a.value.startsWith("s"))!;
      const svg = engine!.pageSvg(start.page);
      const ys = [...svg.matchAll(/transform="matrix\(1 0 0 -1 [\d.]+ ([\d.]+)\)"><use/g)].map((m) => Number(m[1]));
      const lines = [...new Set(ys.map((y) => y.toFixed(1)))].map(Number).sort((a, b) => a - b);
      const gaps = lines.slice(1).map((y, i) => y - lines[i]!).sort((a, b) => a - b);
      expect(gaps.length).toBeGreaterThan(10);
      expect(Math.abs(gaps[gaps.length >> 1]! - long.geometry.linePitch)).toBeLessThan(0.1);
    }
  });

  it("counts the lines of a Block on each page it spans", () => {
    // A 60-line verse after 0–12 one-line Blocks: wherever the page breaks
    // (widow and orphan control included), the pieces hold all 60 lines.
    for (let before = 0; before <= 12; before++) {
      const lines = Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`);
      const book = buildPrintBook({
        prayers: [
          {
            id: "p",
            type: "prayer",
            variants: [{ lang: "en", variant: "s", title: "T", license: "x", source: "x" }],
            structure: [
              ...Array.from({ length: before }, (_, i) => ({
                id: `f${i}`,
                kind: "prose" as const,
                translations: [{ lang: "en", variant: "s", text: "Filler" }],
              })),
              { id: "v", kind: "verse", translations: [{ lang: "en", variant: "s", lines }] },
            ],
          },
        ],
        columns: [{ lang: "en", variant: "s" }],
        styles: DEFAULT_KIND_STYLES,
      });
      const result = engine!.compile(book.source);
      const cell = printCells(result.anchors, book.geometry, result.pages).find((c) => c.blockId === "v")!;
      expect(cell.rects.length).toBeGreaterThan(1);
      expect(cell.rects.reduce((sum, r) => sum + (r.lines ?? 0), 0)).toBe(60);
    }
  });

  it("counts the lines of each column on each page, with wrapped text and a speaker", () => {
    // Two columns: verse lines (with a speaker) next to one long wrapped
    // paragraph in Church Slavonic. Each column breaks over the page on its
    // own; every piece must hold the lines Typst set there.
    const verse = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`);
    const prose = "Го́споди поми́луй на́съ и спаси́ на́съ ".repeat(70);
    for (let before = 0; before <= 6; before++) {
      const filler = Array.from({ length: before }, (_, i) => ({
        id: `f${i}`,
        kind: "prose" as const,
        translations: [
          { lang: "en", variant: "s", text: "Filler" },
          { lang: "cu", variant: "s", text: "Ами́нь" },
        ],
      }));
      const book = buildPrintBook({
        prayers: [
          {
            id: "p",
            type: "prayer",
            variants: [
              { lang: "en", variant: "s", title: "T", license: "x", source: "x", speakers: { r: { short: "R" } } },
              { lang: "cu", variant: "s", title: "T", license: "x", source: "x" },
            ],
            structure: [
              ...filler,
              {
                id: "v",
                kind: "verse",
                speaker: "r",
                translations: [
                  { lang: "en", variant: "s", lines: verse },
                  { lang: "cu", variant: "s", text: prose },
                ],
              },
            ],
          },
        ],
        columns: [
          { lang: "en", variant: "s" },
          { lang: "cu", variant: "s" },
        ],
        styles: DEFAULT_KIND_STYLES,
      });
      const g = book.geometry;
      const result = engine!.compile(book.source);
      expect(result.errors).toEqual([]);
      const cells = printCells(result.anchors, g, result.pages).filter((c) => c.blockId === "v");
      expect(cells).toHaveLength(2);
      for (const cell of cells) {
        expect(cell.rects.length).toBeGreaterThan(1);
        // The last piece ends at its last baseline (plus descent): its lines
        // follow from the line pitch, independent of the engine's count.
        const last = cell.rects[cell.rects.length - 1]!;
        const lastLines = Math.round((last.h - 0.3 * g.baseSize - 0.67 * g.baseSize) / g.linePitch) + 1;
        expect(last.lines).toBe(lastLines);
        // Earlier pieces end at the page bottom: the height says how many
        // lines fit; widow and orphan control may move one to the next page.
        for (const rect of cell.rects.slice(0, -1)) {
          const fit = Math.floor((rect.h + 0.5 * g.baseSize) / g.linePitch);
          expect(rect.lines).toBeGreaterThan(0);
          expect(Math.abs(rect.lines! - fit)).toBeLessThanOrEqual(1);
          expect(rect.lines!).toBeLessThanOrEqual(fit);
        }
      }
      const en = cells.find((c) => c.column === 0)!;
      expect(en.rects.reduce((sum, r) => sum + (r.lines ?? 0), 0)).toBe(40);
    }
  });

  it("warns about characters no print font has", () => {
    const result = engine!.compile('#set text(font: "Source Serif 4")\nمرحبا Amen');
    expect(result.ok).toBe(true);
    expect(result.warnings.join("\n")).toMatch(/No print font has these characters.*U\+0645/);
    expect(engine!.compile(book.source).warnings.join("\n")).not.toMatch(/No print font/);
  });

  it("sets inserts: images from the files it is given, page breaks and blank pages", () => {
    const svg = (fill: string) =>
      `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="${fill}"/></svg>`).toString("base64")}`;
    const blocks = ["b0", "b1", "b2", "b3"].map((id) => ({
      ...prayer.structure[0]!,
      id,
    }));
    const withInserts = buildPrintBook({
      prayers: [{ ...prayer, structure: blocks }],
      columns: [
        { lang: "de", variant: "standard" },
        { lang: "cu", variant: "standard" },
      ],
      styles: DEFAULT_KIND_STYLES,
      layout: {
        inserts: [
          { id: "i1", type: "image", after: "b0", data: svg("red"), width: 50, align: "end" },
          { id: "i2", type: "pageBreak", after: "b1" },
          { id: "i3", type: "blankPage", after: "b2" },
          { id: "i4", type: "image", after: "b2", data: svg("blue"), placement: "bleed" },
          { id: "i5", type: "image", after: "b3", data: svg("red"), column: "second" },
        ],
      },
    });
    // Without its files the image cannot be read.
    engine!.setFiles({});
    expect(engine!.compile(withInserts.source).ok).toBe(false);
    engine!.setFiles(Object.fromEntries(Object.entries(withInserts.files).map(([p, d]) => [p, decodeDataUrl(d)])));
    const result = engine!.compile(withInserts.source);
    expect(result.errors).toEqual([]);
    const boxes = printInsertBoxes(result.anchors, withInserts.geometry);
    const byId = Object.fromEntries(boxes.map((b) => [b.id, b]));
    expect(byId.i1).toMatchObject({ shape: "block", page: 0 });
    // Half the text width, 2:1.
    const textWidth = withInserts.geometry.columns[1]!.offset + withInserts.geometry.columns[1]!.width;
    expect(byId.i1!.h).toBeCloseTo(textWidth / 4, 0);
    expect(byId.i2).toMatchObject({ shape: "break", page: 0 });
    expect(byId.i3).toMatchObject({ shape: "page", page: 2 });
    expect(byId.i4).toMatchObject({ shape: "page", page: 3 });
    expect(byId.i5).toMatchObject({ shape: "block", page: 4 });
    expect(result.pages).toHaveLength(5);
    // Other paths stay out of reach.
    expect(() => engine!.setFiles({ "../x.png": new Uint8Array() })).toThrow(/Invalid file path/);
    expect(engine!.compile('#image("/etc/hosts")').ok).toBe(false);
    engine!.setFiles({});
  });

  it("leaves the empty page before a right page without running head and folio", () => {
    const blocks = ["b0", "b1", "b2"].map((id) => ({ ...prayer.structure[0]!, id }));
    const broken = buildPrintBook({
      prayers: [{ ...prayer, structure: blocks }],
      columns: [{ lang: "de", variant: "standard" }],
      styles: DEFAULT_KIND_STYLES,
      layout: {
        page: { folio: "outside", runningHead: true },
        inserts: [
          { id: "i1", type: "pageBreak", after: "b0", to: "right" },
          { id: "i2", type: "pageBreak", after: "b1", to: "right" },
        ],
      },
    });
    const result = engine!.compile(broken.source);
    expect(result.errors).toEqual([]);
    // b0 on 1, vakat 2, b1 on 3, vakat 4, b2 on 5.
    expect(result.pages).toHaveLength(5);
    const pageOf = (id: string) => result.anchors.find((a) => a.value.startsWith(`s|p1|${id}|`))!.page;
    expect([pageOf("b0"), pageOf("b1"), pageOf("b2")]).toEqual([0, 2, 4]);
    expect(result.pages[1]!.lines).toEqual([]);
    expect(result.pages[3]!.lines).toEqual([]);
    // Text pages keep their folio: b1's page has more runs than its one Block line.
    expect(result.pages[2]!.lines.length).toBeGreaterThan(2);
  });

  it("sets the cover as the first and last page of a booklet", () => {
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="150"><rect width="100" height="150" fill="gold"/></svg>').toString("base64")}`;
    for (const [insideCover, frontImagePlacement] of [["blank", "framed"], ["content", "bleed"]] as const) {
      const booklet = buildPrintBook({
        prayers: [prayer],
        columns: [{ lang: "de", variant: "standard" }],
        styles: DEFAULT_KIND_STYLES,
        layout: {
          page: { titlePage: true },
          cover: {
            mode: "pages",
            insideCover,
            frontImagePlacement,
            background: "accent",
            subtitle: "Ostern",
            backText: "Erste Zeile\nZweite Zeile",
            frontImage: { data: svg },
            backImage: { data: svg },
          },
        },
      });
      engine!.setFiles(Object.fromEntries(Object.entries(booklet.files).map(([p, d]) => [p, decodeDataUrl(d)])));
      const result = engine!.compile(booklet.source);
      expect(result.errors).toEqual([]);
      // A multiple of 4, front cover first, back cover last.
      expect(result.pages.length % 4).toBe(0);
      const at = (v: string) => result.anchors.find((a) => a.value === v)?.page;
      expect(at("c|front")).toBe(0);
      expect(at("c|back")).toBe(result.pages.length - 1);
      expect(result.anchors.filter((a) => a.value === "c|inside")).toHaveLength(insideCover === "blank" ? 2 : 0);
      // The title page follows the cover (and the blank inside cover).
      expect(result.anchors.find((a) => a.value.startsWith("s|p1|b1"))!.page).toBe(insideCover === "blank" ? 3 : 2);
    }
    engine!.setFiles({});
  });

  it("sets a cover sheet with spine and crop marks", () => {
    const options = {
      prayers: [prayer],
      columns: [{ lang: "de", variant: "standard" }],
      styles: DEFAULT_KIND_STYLES,
      layout: { cover: { mode: "separate" as const, paperThickness: 0.1, titlePosition: "center" as const } },
    };
    const sheet = buildPrintCover({ ...options, pages: 120 });
    expect(sheet.spine).toBe(6);
    const result = engine!.compile(sheet.source);
    expect(result.errors).toEqual([]);
    expect(result.pages).toHaveLength(1);
    const MM = 72 / 25.4;
    expect(result.pages[0]!.width).toBeCloseTo((2 * 148 + 6) * MM, 1);
    // Bleed + room for the marks.
    expect(result.pages[0]!.bleed).toBeCloseTo((3 + cropSlugMm(3)) * MM, 1);
    expect(sheet.slug).toBeCloseTo(cropSlugMm(3) * MM, 3);
    // The PDF's BleedBox leaves the marks out.
    const pdf = engine!.pdf(sheet.source, { slug: sheet.slug }).toString("latin1");
    const box = (name: string) => /\[([^\]]+)\]/.exec(pdf.slice(pdf.indexOf(`/${name}`)))![1]!.trim().split(/\s+/).map(Number);
    const media = box("MediaBox");
    const bleed = box("BleedBox");
    expect(bleed[0]! - media[0]!).toBeCloseTo(sheet.slug, 1);
    expect(media[2]! - bleed[2]!).toBeCloseTo(sheet.slug, 1);
    // Without marks: no slug.
    const plain = buildPrintCover({ ...options, layout: { cover: { ...options.layout.cover, cropMarks: false } }, pages: 2 });
    expect(plain.slug).toBe(0);
    expect(engine!.compile(plain.source).errors).toEqual([]);
  });

  it("puts crop marks around book pages only when asked, outside the bleed", () => {
    const options = { prayers: [prayer], columns: [{ lang: "de", variant: "standard" }], styles: DEFAULT_KIND_STYLES };
    const plain = buildPrintBook(options);
    const marked = buildPrintBook({ ...options, layout: { page: { cropMarks: true } } });
    expect(plain.slug).toBe(0);
    const a = engine!.compile(plain.source);
    const b = engine!.compile(marked.source);
    expect(b.errors).toEqual([]);
    expect(b.pages[0]!.bleed).toBeCloseTo(marked.geometry.bleed, 2);
    expect(b.pages[0]!.bleed - a.pages[0]!.bleed).toBeCloseTo(marked.slug, 2);
    // The text stands where it stood.
    expect(b.anchors.map((x) => [x.value, x.x, x.y])).toEqual(a.anchors.map((x) => [x.value, x.x, x.y]));
    const pdf = engine!.pdf(marked.source, { slug: marked.slug }).toString("latin1");
    const box = (name: string) => /\[([^\]]+)\]/.exec(pdf.slice(pdf.indexOf(`/${name}`)))![1]!.trim().split(/\s+/).map(Number);
    expect(box("BleedBox")[0]! - box("MediaBox")[0]!).toBeCloseTo(marked.slug, 1);
  });

  it("reports Typst errors without dropping the engine", () => {
    const bad = engine!.compile("#let x = ");
    expect(bad.ok).toBe(false);
    expect(bad.errors.length).toBeGreaterThan(0);
    expect(engine!.compile(book.source).ok).toBe(true);
  });

  it("keeps the book's pages and memoized work while the cover is set in its own slot", () => {
    const slots = new addon!.TypesetEngine([addon!.bundledFontDir], false);
    const long: Prayer = {
      ...prayer,
      structure: Array.from({ length: 120 }, (_, i) => ({
        ...prayer.structure[0]!,
        id: `b${i}`,
        translations: prayer.structure[0]!.translations.map((t) => ({ ...t, lines: [`${i} ${t.lines![0]} ${"und weiter ".repeat(i % 7)}`] })),
      })),
    };
    const options = {
      prayers: [long],
      columns: [{ lang: "de", variant: "standard" }, { lang: "cu", variant: "standard" }],
      styles: DEFAULT_KIND_STYLES,
      layout: { cover: { mode: "separate" as const } },
    };
    const edited = (n: number) => {
      const p = structuredClone(long);
      p.structure[1]!.translations[0]!.lines![0] = "x".repeat(n) + p.structure[1]!.translations[0]!.lines![0];
      return buildPrintBook({ ...options, prayers: [p] }).source;
    };
    const first = slots.compile(edited(0));
    expect(first.ok).toBe(true);
    const plain = [1, 2, 3].map((n) => slots.compile(edited(n)).compileMs);
    const cover = buildPrintCover({ ...options, pages: first.pages.length });
    const sheet = slots.compile(cover.source, "cover");
    expect(sheet.ok).toBe(true);
    expect(sheet.pages).toHaveLength(1);
    // The book's pages are still there, by the hash of the book's compile.
    const last = slots.compile(edited(3));
    expect(slots.pageSvg(0, last.pages[0]!.hash, "main")).toContain("<svg");
    expect(slots.pageSvg(0, sheet.pages[0]!.hash, "cover")).toContain("<svg");
    expect(() => slots.pageSvg(0, sheet.pages[0]!.hash, "main")).toThrow(/stale page/);
    // An edit right after the cover is as quick as one without it (not cold).
    slots.compile(cover.source, "cover");
    const after = slots.compile(edited(4)).compileMs;
    expect(after).toBeLessThan(Math.max(...plain) * 3 + 20);
    expect(after).toBeLessThan(first.compileMs / 2);
  });

  it("stays warm after setting the same book again (PDF of what is shown, view opened again)", () => {
    const warm = new addon!.TypesetEngine([addon!.bundledFontDir], false);
    const many: Prayer = {
      ...prayer,
      structure: Array.from({ length: 120 }, (_, i) => ({
        ...prayer.structure[0]!,
        id: `w${i}`,
        translations: prayer.structure[0]!.translations.map((t) => ({ ...t, lines: [`${i} ${t.lines![0]} ${"wieder ".repeat(i % 5)}`] })),
      })),
    };
    const options = { prayers: [many], columns: [{ lang: "de", variant: "standard" }], styles: DEFAULT_KIND_STYLES };
    const edited = (n: number) => {
      const p = structuredClone(many);
      p.structure[1]!.translations[0]!.lines![0] = "y".repeat(n) + p.structure[1]!.translations[0]!.lines![0];
      return buildPrintBook({ ...options, prayers: [p] }).source;
    };
    const cold = warm.compile(edited(0)).compileMs;
    const plain = warm.compile(edited(1)).compileMs;
    warm.compile(edited(1));
    const after = warm.compile(edited(2)).compileMs;
    expect(after).toBeLessThan(Math.max(plain * 3 + 20, 1));
    expect(after).toBeLessThan(cold / 2);
  });

  it("refuses unknown slots and files named like a slot", () => {
    expect(() => engine!.compile(book.source, "back" as never)).toThrow(/Unknown slot/);
    expect(() => engine!.setFiles({ "cover.typ": new Uint8Array() })).toThrow(/Invalid file path/);
    expect(() => engine!.setFiles({ "main.typ": new Uint8Array() })).toThrow(/Invalid file path/);
  });
});
