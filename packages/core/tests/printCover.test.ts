import { describe, expect, it } from "vitest";
import {
  bookLeaves,
  buildPrintBook,
  buildPrintCover,
  colorIdFor,
  copyLayoutStyle,
  coverTitleHidden,
  cropSlugMm,
  DEFAULT_KIND_STYLES,
  encodeBase64,
  lowResolutionImages,
  printBlockBefore,
  resolvePrint,
  resolveCover,
  restyleLayout,
  sanitizeLayout,
  setCoverValue,
  spineWidthMm,
  type Prayer,
  type PrayerLayout,
} from "../src/index.js";

const png = "data:image/png;base64,iVBORw0KGgo=";

const prayer: Prayer = {
  id: "p1",
  type: "prayer",
  variants: [{ lang: "de", variant: "standard", title: "Ostergebete", license: "x", source: "x" }],
  structure: [{ id: "b1", kind: "verse", translations: [{ lang: "de", variant: "standard", lines: ["Christus ist erstanden"] }] }],
};
const base = { prayers: [prayer], columns: [{ lang: "de", variant: "standard" }], styles: DEFAULT_KIND_STYLES };

describe("cover settings", () => {
  it("has no cover by default and takes the book's title", () => {
    const cover = resolveCover(undefined, { title: "Ostergebete" });
    expect(cover.mode).toBe("none");
    expect(cover.title).toBe("Ostergebete");
    expect(resolveCover({ title: "Pascha" }, { title: "Ostergebete" }).title).toBe("Pascha");
  });

  it("reads a cover from the file and drops what it cannot use", () => {
    const problems: { path: string; message: string }[] = [];
    const layout = sanitizeLayout(
      {
        cover: {
          mode: "separate",
          paperThickness: 9,
          titlePosition: "middle",
          frontImage: { data: png, name: " icon.png " },
          backImage: { data: "data:text/html;base64,PGI+" },
        },
      },
      "",
      problems,
    );
    expect(layout.cover).toEqual({ mode: "separate", paperThickness: 0.5, frontImage: { data: png, name: "icon.png" } });
    expect(problems.map((p) => p.path)).toEqual(["cover.paperThickness", "cover.titlePosition", "cover.backImage"]);
  });

  it("sets and resets cover values without leaving empty objects", () => {
    const set = setCoverValue({}, "mode", "pages");
    expect(set).toEqual({ cover: { mode: "pages" } });
    expect(setCoverValue(set, "mode", undefined)).toEqual({});
  });

  it("works out the spine from the page count or takes a fixed width", () => {
    expect(bookLeaves(121)).toBe(61);
    const auto = resolveCover({ paperThickness: 0.08 }, { title: "" });
    expect(spineWidthMm(auto, 200)).toBe(8);
    expect(spineWidthMm(resolveCover({ spine: "fixed", spineWidth: 12.5 }, { title: "" }), 200)).toBe(12.5);
  });

  it("copies the cover's look to another Prayer, not its texts and images", () => {
    const from: PrayerLayout = {
      cover: { mode: "separate", titleSize: 30, title: "Other", backText: "Blurb", frontImage: { data: png } },
    };
    expect(copyLayoutStyle(from)).toEqual({ cover: { mode: "separate", titleSize: 30 } });
    const own: PrayerLayout = {
      page: { format: "A6" },
      inserts: [{ id: "i1", type: "pageBreak", after: "b1" }],
      cover: { title: "Mine", titleSize: 12 },
    };
    expect(restyleLayout(own, copyLayoutStyle(from))).toEqual({
      cover: { mode: "separate", titleSize: 30, title: "Mine" },
      inserts: own.inserts,
    });
    expect(restyleLayout(own, {})).toEqual({ cover: { title: "Mine" }, inserts: own.inserts });
  });

  it("keeps the colour id none free (it means no colour)", () => {
    expect(colorIdFor("None", [])).toBe("none-2");
    expect(sanitizeLayout({ colors: { none: { name: "X", cmyk: [0, 0, 0, 0] } } }).colors).toBeUndefined();
  });
});

describe("cover in print", () => {
  it("puts nothing in the book without a cover or with a cover PDF", () => {
    for (const mode of ["none", "separate"] as const) {
      const book = buildPrintBook({ ...base, layout: { cover: { mode } } });
      expect(book.source).not.toContain("opt-cover-front(");
      expect(book.cover.mode).toBe(mode);
    }
  });

  it("makes the cover the first and last page of a booklet", () => {
    const book = buildPrintBook({ ...base, layout: { cover: { mode: "pages", frontImage: { data: png } } } });
    expect(book.source).toContain('metadata("c|front")');
    expect(book.source).toContain('metadata("c|back")');
    expect(book.source.match(/c\|inside/g)).toHaveLength(2);
    // Padded to 4 with the two back pages counted.
    expect(book.source).toContain("calc.ceil((n + 2) / 4) * 4");
    expect(Object.values(book.files)).toEqual([png]);
    const printed = buildPrintBook({ ...base, layout: { page: { padTo: "16" }, cover: { mode: "pages", insideCover: "content" } } });
    expect(printed.source).not.toContain("c|inside");
    expect(printed.source).toContain("calc.ceil((n + 1) / 16) * 16");
  });

  it("sets a cover sheet: two sides and the spine, marks outside the bleed", () => {
    const sheet = buildPrintCover({ ...base, layout: { cover: { mode: "separate", backImage: { data: png } } }, pages: 64 });
    expect(sheet.spine).toBe(3.2);
    expect(sheet.source).toContain("width: 299.2mm");
    expect(sheet.slug).toBeCloseTo((cropSlugMm(3) * 72) / 25.4, 5);
    expect(sheet.source).toContain("cmyk(100%, 100%, 100%, 100%)");
    expect(Object.values(sheet.files)).toEqual([png]);
    const plain = buildPrintCover({ ...base, layout: { cover: { mode: "separate", cropMarks: false } }, pages: 64 });
    expect(plain.slug).toBe(0);
    expect(plain.source).not.toContain("cmyk(100%, 100%, 100%, 100%)");
  });

  it("writes the title as a Typst string, whatever it holds", () => {
    const sheet = buildPrintCover({ ...base, layout: { cover: { mode: "separate", title: 'A "quoted" \\ #title' } }, pages: 10 });
    expect(sheet.source).toContain('"A \\"quoted\\" \\\\ #title"');
  });
});

describe("printBlockBefore", () => {
  const cell = (blockId: string, page: number, y: number, prayerId = "p1") => ({
    prayerId,
    blockId,
    column: 0,
    rects: [{ page, x: 0, y, w: 100, h: 20 }],
  });
  const cells = [cell("b1", 0, 50), cell("b2", 0, 200), cell("b3", 1, 40), cell("b1", 0, 10, "p1~1")];

  it("finds the last Block starting above a point, on that page or before", () => {
    expect(printBlockBefore(cells, "p1", 0, 120)).toBe("b1");
    expect(printBlockBefore(cells, "p1", 0, 400)).toBe("b2");
    // Above the first Block on page 2: still after the last of page 1.
    expect(printBlockBefore(cells, "p1", 1, 10)).toBe("b2");
    expect(printBlockBefore(cells, "p1", 3, 0)).toBe("b3");
  });

  it("is null above the first Block, and sees only its own Prayer", () => {
    expect(printBlockBefore(cells, "p1", 0, 20)).toBeNull();
    expect(printBlockBefore(cells, "p1~1", 0, 20)).toBe("b1");
  });
});

describe("lowResolutionImages", () => {
  // A PNG header of 600 × 400 px.
  const png600 = (() => {
    const b = new Uint8Array(33);
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(b.buffer).setUint32(16, 600);
    new DataView(b.buffer).setUint32(20, 400);
    return `data:image/png;base64,${encodeBase64(b)}`;
  })();
  const print = resolvePrint(undefined, DEFAULT_KIND_STYLES);

  it("finds images under 300 dpi at the width they print, the cover only when it prints", () => {
    const layout: PrayerLayout = {
      inserts: [
        { id: "big", type: "image", after: null, data: png600, width: 100 },
        { id: "small", type: "image", after: null, data: png600, width: 30 },
      ],
      cover: { frontImage: { data: png600 }, frontImageWidth: 60 },
    };
    // A5 text width 116 mm: 600 px over 116 mm ≈ 131 dpi; over 34.8 mm ≈ 438 dpi.
    expect(lowResolutionImages(layout, print, 1, "T")).toEqual([{ id: "big", dpi: 131 }]);
    const withCover = { ...layout, cover: { ...layout.cover, mode: "separate" as const } };
    expect(lowResolutionImages(withCover, print, 1, "T").map((i) => i.id)).toEqual(["big", "cover:front"]);
  });
});

describe("cover title colour", () => {
  it("defaults to paper on a coloured background", () => {
    expect(resolveCover({ mode: "separate" }, { title: "T" }).titleColor).toBe("accent");
    expect(resolveCover({ mode: "separate", background: "accent" }, { title: "T" }).titleColor).toBe("none");
  });

  it("knows when the title is hard to read", () => {
    const hidden = (cover: PrayerLayout["cover"]) => coverTitleHidden({ cover }, "T");
    expect(hidden({ mode: "separate", background: "accent", titleColor: "accent" })).toBe(true);
    expect(hidden({ mode: "separate", titleColor: "none" })).toBe(true);
    expect(hidden({ mode: "separate", background: "accent" })).toBe(false);
    expect(hidden({ mode: "separate", background: "accent", titleColor: "base" })).toBe(false);
    expect(hidden({ mode: "none", background: "accent", titleColor: "accent" })).toBe(false);
  });

  it("sets a paper title without ink", () => {
    const layout: PrayerLayout = { cover: { mode: "separate", background: "accent" } };
    const sheet = buildPrintCover({ prayers: [prayer], columns: [{ lang: "de", variant: "standard" }], styles: DEFAULT_KIND_STYLES, layout, pages: 8 });
    expect(sheet.source).toContain("fill: cmyk(0%, 0%, 0%, 0%)");
  });
});
