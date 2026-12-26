import { describe, expect, it } from "vitest";
import {
  buildPrintBook,
  DEFAULT_KIND_STYLES,
  DEFAULT_PRINT_FONT,
  SOFT_HYPHEN,
  parsePrintAnchorKey,
  printAnchorKey,
  typstLangArgs,
  type Prayer,
} from "../src/index.js";

const prayer: Prayer = {
  id: "p1",
  type: "prayer",
  variants: [
    { lang: "de", variant: "standard", title: "Gebet", license: "x", source: "x" },
    { lang: "en", variant: "standard", title: "Prayer", license: "x", source: "x" },
  ],
  structure: [
    {
      id: "b1",
      kind: "verse",
      translations: [
        { lang: "de", variant: "standard", lines: ['Er sagt "Amen" \\ und', [{ t: "note", v: "dreimal" }]] },
        { lang: "en", variant: "standard", lines: ["Amen"] },
      ],
    },
  ],
};

describe("buildPrintBook", () => {
  it("puts both cell markers of each Block in the source", () => {
    const { source, geometry } = buildPrintBook({
      prayers: [prayer],
      columns: [
        { lang: "de", variant: "standard" },
        { lang: "en", variant: "standard" },
      ],
      styles: DEFAULT_KIND_STYLES,
    });
    for (const edge of ["s", "e"] as const) {
      for (const column of [0, 1]) {
        expect(source).toContain(`"${printAnchorKey({ edge, prayerId: "p1", blockId: "b1", column })}"`);
      }
    }
    expect(geometry.columns).toHaveLength(2);
    expect(geometry.bleed).toBeCloseTo((3 * 72) / 25.4);
  });

  it("escapes text into Typst strings and marks notes", () => {
    const { source } = buildPrintBook({
      prayers: [prayer],
      columns: [{ lang: "de", variant: "standard" }],
      styles: DEFAULT_KIND_STYLES,
    });
    // Verse inherits the Kind style's initial: the first letter in the accent.
    expect(source).toContain('#opt-initial("E")#"r sagt \\"Amen\\" \\\\ und"#linebreak()#opt-note("dreimal")');
  });

  it("uses a spot colour unless asked for process CMYK", () => {
    const base = { prayers: [prayer], columns: [{ lang: "de", variant: "standard" }], styles: DEFAULT_KIND_STYLES };
    expect(buildPrintBook(base).source).toContain('color.spot("Rubric Red"');
    const process = { colors: { accent: { name: "Rubric Red", cmyk: [0, 100, 100, 10] as [number, number, number, number], spot: false } } };
    expect(buildPrintBook({ ...base, layout: process }).source).not.toContain("color.spot");
  });

  it("sets Church Slavonic in Ponomar with Core's soft hyphens", () => {
    const cu: Prayer = {
      ...prayer,
      variants: [{ lang: "cu", variant: "standard", title: "Моли́тва", license: "x", source: "x" }],
      structure: [
        {
          id: "b1",
          kind: "verse",
          translations: [{ lang: "cu", variant: "standard", lines: ["Хрїсто́съ воскре́се"] }],
        },
      ],
    };
    const { source, geometry } = buildPrintBook({
      prayers: [cu],
      columns: [{ lang: "cu", variant: "standard" }],
      styles: DEFAULT_KIND_STYLES,
    });
    expect(geometry.columns[0]!.font).toBe("Ponomar");
    expect(source).toContain('font: "Ponomar", scale: 1, hyphenate: false');
    expect(source).toContain(`рї${SOFT_HYPHEN}сто́съ`);
  });

  it("keeps Typst's own hyphenation and the default font for other languages", () => {
    const { source, geometry } = buildPrintBook({
      prayers: [prayer],
      columns: [{ lang: "de", variant: "standard" }],
      styles: DEFAULT_KIND_STYLES,
    });
    expect(geometry.columns[0]!.font).toBe(DEFAULT_PRINT_FONT);
    expect(source).toContain("hyphenate: true");
    expect(source).not.toContain(SOFT_HYPHEN);
  });

  it("sets black as pure K", () => {
    const { source } = buildPrintBook({
      prayers: [prayer],
      columns: [{ lang: "de", variant: "standard" }],
      styles: DEFAULT_KIND_STYLES,
    });
    expect(source).toContain("cmyk(0%, 0%, 0%, 100%)");
  });

  it("round-trips anchor keys", () => {
    const key = { edge: "e" as const, prayerId: "p-1", blockId: "b3-x", column: 1 };
    expect(parsePrintAnchorKey(printAnchorKey(key))).toEqual(key);
    expect(parsePrintAnchorKey("opt-content-end")).toBeNull();
  });
});

describe("buildPrintBook front matter", () => {
  const base = {
    prayers: [prayer],
    columns: [{ lang: "de", variant: "standard" }],
    styles: DEFAULT_KIND_STYLES,
    layout: { page: { titlePage: true, contents: true } },
  };

  it("names the contents page in English unless told otherwise", () => {
    expect(buildPrintBook(base).source).toContain('fill: opt-color-accent, "Contents")');
    const named = { page: { contents: true, contentsTitle: "Inhalt" } };
    expect(buildPrintBook({ ...base, layout: named }).source).toContain('"Inhalt")');
  });

  it("prints the contents title by hand, where the heading rule cannot hide it", () => {
    const { source } = buildPrintBook(base);
    expect(source).toContain("#outline(title: none, depth: 1)");
    expect(source.indexOf('"Contents")')).toBeLessThan(source.indexOf("#outline("));
    const none = { page: { contents: true, contentsTitle: " " } };
    expect(buildPrintBook({ ...base, layout: none }).source).not.toContain("#block(width: 100%, below:");
  });

  it("keeps padding pages free of running head and folio", () => {
    const { source } = buildPrintBook({ ...base, layout: { page: { padTo: "8" } } });
    expect(source).toContain("<opt-content-end>");
    expect(source).toContain("not opt-padding(n)");
  });

  it("reports the line pitch it sets", () => {
    const { geometry } = buildPrintBook(base);
    expect(geometry.linePitch).toBeCloseTo(geometry.baseSize * 1.17);
  });
});

describe("print language tags", () => {
  it("turns BCP 47 tags into Typst lang and region", () => {
    expect(typstLangArgs("en")).toEqual({ lang: "en" });
    expect(typstLangArgs("en-US")).toEqual({ lang: "en", region: "US" });
    expect(typstLangArgs("sr-Latn")).toEqual({ lang: "sr" });
    expect(typstLangArgs("zh-Hant-TW")).toEqual({ lang: "zh", region: "TW" });
    expect(typstLangArgs("es-419")).toEqual({ lang: "es" });
    expect(typstLangArgs("x-private")).toEqual({});
    expect(typstLangArgs("en-u-ca-gregory")).toEqual({ lang: "en" });
    expect(typstLangArgs("de-DE-x-ch")).toEqual({ lang: "de", region: "DE" });
  });

  it("writes only Typst-valid tags and finds the font of the primary language", () => {
    const tagged: Prayer = {
      ...prayer,
      variants: [
        { lang: "en-US", variant: "standard", title: "Prayer", license: "x", source: "x" },
        { lang: "cu-Cyrs", variant: "standard", title: "Моли́тва", license: "x", source: "x" },
      ],
      structure: [
        {
          id: "b1",
          kind: "verse",
          translations: [
            { lang: "en-US", variant: "standard", text: "Amen" },
            { lang: "cu-Cyrs", variant: "standard", text: "Ами́нь" },
          ],
        },
      ],
    };
    const { source, geometry } = buildPrintBook({
      prayers: [tagged],
      columns: [
        { lang: "en-US", variant: "standard" },
        { lang: "cu-Cyrs", variant: "standard" },
      ],
      styles: DEFAULT_KIND_STYLES,
    });
    expect(source).toContain('lang: "en", region: "US"');
    expect(source).toContain('lang: "cu"');
    expect(source).not.toMatch(/lang: "(en-US|cu-Cyrs)"/);
    expect(geometry.columns[1]!.font).toBe("Ponomar");
  });
});
