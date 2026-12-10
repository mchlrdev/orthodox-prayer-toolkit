import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildPrintBook,
  DEFAULT_KIND_STYLES,
  parsePrintAnchorKey,
  printCells,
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

  it("sets front matter and pads to a multiple of pages", () => {
    const padded = buildPrintBook({
      prayers: [prayer],
      columns: [{ lang: "de", variant: "standard" }],
      styles: DEFAULT_KIND_STYLES,
      frontMatter: true,
      padPagesTo: 8,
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

  it("reports Typst errors without dropping the engine", () => {
    const bad = engine!.compile("#let x = ");
    expect(bad.ok).toBe(false);
    expect(bad.errors.length).toBeGreaterThan(0);
    expect(engine!.compile(book.source).ok).toBe(true);
  });
});
