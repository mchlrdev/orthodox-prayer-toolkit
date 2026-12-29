import { describe, expect, it } from "vitest";
import {
  FALLBACK_KIND_STYLE,
  buildLayoutPairStory,
  exportLayoutDocx,
  exportLayoutDocxParallel,
  exportLayoutRtf,
} from "../src/index.js";
import type { Prayer } from "../src/index.js";
import { fixturePrayer, unzipTexts } from "./helpers";

describe("exportLayoutRtf", () => {
  it("exports blank styles, soft breaks, and note character style", () => {
    const prayer = fixturePrayer("html-export-sample.json");
    const rtf = exportLayoutRtf(prayer, {
      lang: "de",
      variant: "standard",
      prefixStem: "opt",
    });

    expect(rtf).toContain("{\\s1 opt_heading;}");
    expect(rtf).toContain("{\\s2 opt_annotation;}");
    expect(rtf).toContain("{\\s3 opt_verse;}");
    expect(rtf).toContain("{\\*\\cs10 opt_note;}");
    expect(rtf).toContain("Trisagion");
    expect(rtf).toContain("\\line ");
    expect(rtf).toMatch(/\{\\cs10 [^}]*Starker/);
    expect(rtf).not.toMatch(/\{\\cs10 [^}]*Trisagion/);
    expect(rtf).not.toMatch(/\{\\s\d+\\f\d+\\fs\d+/);
    expect(rtf).not.toMatch(/\{\\*\\cs\d+\\i /);
    expect(rtf).not.toContain("Probegebet");
    expect(rtf).not.toContain("CC0");
  });

  it("omits blocks without translation by default", () => {
    const prayer = fixturePrayer("html-export-sample.json");
    const rtf = exportLayoutRtf(prayer, {
      lang: "en",
      variant: "standard",
      prefixStem: "",
    });
    expect(rtf).toContain("{\\s1 verse;}");
    expect(rtf).not.toContain("heading");
    expect(rtf).not.toContain("annotation");
    expect(rtf).toContain("Holy God");
  });

  it("keeps empty styled paragraphs when includeBlocksWithoutTranslation", () => {
    const prayer = fixturePrayer("html-export-sample.json");
    const rtf = exportLayoutRtf(prayer, {
      lang: "en",
      variant: "standard",
      prefixStem: "opt",
      includeBlocksWithoutTranslation: true,
    });
    expect(rtf).toContain("{\\s1 opt_heading;}");
    expect(rtf).toContain("{\\s2 opt_annotation;}");
    expect(rtf).toContain("{\\pard\\s1 \\par}");
    expect(rtf).toContain("{\\pard\\s2 \\par}");
    expect(rtf).toContain("Holy God");
  });

});

describe("exportLayoutDocx", () => {
  it("exports blank styles, soft breaks, and note character style", async () => {
    const prayer = fixturePrayer("html-export-sample.json");
    const bytes = await exportLayoutDocx(prayer, {
      lang: "de",
      variant: "standard",
      prefixStem: "opt",
    });
    const files = unzipTexts(bytes);
    const styles = files["word/styles.xml"] ?? "";
    const document = files["word/document.xml"] ?? "";

    expect(styles).toContain('w:styleId="opt_heading"');
    expect(styles).toContain('w:styleId="opt_annotation"');
    expect(styles).toContain('w:styleId="opt_verse"');
    expect(styles).toContain('w:styleId="opt_note"');
    expect(styles).not.toMatch(
      /w:styleId="opt_note"[\s\S]*?<w:i\b/,
    );
    expect(document).toContain("Trisagion");
    expect(document).toContain("<w:br/>");
    expect(document).toContain('w:rStyle w:val="opt_note"');
    expect(document).toContain('w:pStyle w:val="opt_heading"');
    expect(document).toContain("Starker");
    expect(document).not.toContain("Probegebet");
  });

  it("keeps empty paragraphs when includeBlocksWithoutTranslation", async () => {
    const prayer = fixturePrayer("html-export-sample.json");
    const bytes = await exportLayoutDocx(prayer, {
      lang: "en",
      variant: "standard",
      prefixStem: "opt",
      includeBlocksWithoutTranslation: true,
    });
    const files = unzipTexts(bytes);
    const document = files["word/document.xml"] ?? "";
    expect(document).toContain('w:pStyle w:val="opt_heading"');
    expect(document).toContain('w:pStyle w:val="opt_annotation"');
    expect(document).toContain("Holy God");
  });

});

const rtlPrayer = (): Prayer => ({
  id: "rtl-layout",
  type: "prayer",
  variants: [
    {
      lang: "ar",
      variant: "standard",
      title: "ت",
      license: "u",
      source: "s",
      rtl: true,
    },
  ],
  structure: [
    {
      id: "v1",
      kind: "verse",
      translations: [{ lang: "ar", variant: "standard", lines: ["نص"] }],
    },
  ],
});

describe("layout RTL style names", () => {
  it("suffixes paragraph styles with _rtl and leaves note unsuffixed", () => {
    const rtf = exportLayoutRtf(rtlPrayer(), {
      lang: "ar",
      variant: "standard",
      prefixStem: "opt",
    });
    expect(rtf).toContain("{\\s1 opt_verse_rtl;}");
    expect(rtf).toContain("{\\*\\cs10 opt_note;}");
    expect(rtf).not.toContain("opt_verse;}");
    expect(rtf).not.toContain("\\rtlpar");
  });

  it("suffixes only kinds whose effective dir is rtl", () => {
    const prayer: Prayer = {
      id: "mixed-dir",
      type: "prayer",
      variants: [
        {
          lang: "de",
          variant: "standard",
          title: "T",
          license: "u",
          source: "s",
        },
      ],
      structure: [
        {
          id: "h1",
          kind: "heading",
          translations: [{ lang: "de", variant: "standard", text: "Titel" }],
        },
        {
          id: "v1",
          kind: "verse",
          translations: [{ lang: "de", variant: "standard", lines: ["نص"] }],
        },
      ],
    };
    const rtf = exportLayoutRtf(prayer, {
      lang: "de",
      variant: "standard",
      prefixStem: "opt",
      styles: {
        heading: { ...FALLBACK_KIND_STYLE },
        verse: { ...FALLBACK_KIND_STYLE, dir: "rtl" },
      },
    });
    expect(rtf).toContain("opt_heading");
    expect(rtf).toContain("opt_verse_rtl");
  });
});

describe("buildLayoutPairStory", () => {
  it("keeps one row per shared block and empty cells for missing translations", () => {
    const prayer = fixturePrayer("parallel-layout-sample.json");
    const story = buildLayoutPairStory(prayer, {
      columns: [
        { lang: "de", variant: "standard" },
        { lang: "en", variant: "standard" },
      ],
      prefixStem: "opt",
    });

    expect(story.rows).toHaveLength(6);
    expect(story.rows.map((r) => r.kind)).toEqual([
      "heading",
      "annotation",
      "verse",
      "annotation",
      "verse",
      "verse",
    ]);
    expect(story.rows[3]?.left.lines.flat().map((r) => r.v).join("")).toContain(
      "Ehre sei dem Vater",
    );
    expect(story.rows[3]?.right.lines).toEqual([[]]);
    expect(story.rows[5]?.left.lines).toEqual([[]]);
    expect(story.rows[5]?.right.lines.flat().map((r) => r.v).join("")).toContain(
      "Our Father",
    );
  });
});

describe("exportLayoutDocxParallel", () => {
  it("writes a two-column table with kind styles, notes, and soft breaks", async () => {
    const prayer = fixturePrayer("parallel-layout-sample.json");
    const bytes = await exportLayoutDocxParallel(prayer, {
      columns: [
        { lang: "de", variant: "standard" },
        { lang: "en", variant: "standard" },
      ],
      prefixStem: "opt",
    });
    const files = unzipTexts(bytes);
    const styles = files["word/styles.xml"] ?? "";
    const document = files["word/document.xml"] ?? "";

    expect(document).toContain("<w:tbl>");
    expect(document).toContain("Heiliger Gott");
    expect(document).toContain("Holy God");
    expect(document).toContain("Our Father");
    expect(document).toContain("<w:br/>");
    expect(document).toContain('w:pStyle w:val="opt_heading"');
    expect(document).toContain('w:pStyle w:val="opt_verse"');
    expect(document).toContain('w:rStyle w:val="opt_note"');
    expect(document).toContain("Dann:");
    expect(document).toContain("Then:");
    expect(styles).toContain('w:styleId="opt_heading"');
    expect(styles).toContain('w:styleId="opt_note"');
    expect(document).not.toContain("Trisagion Prayers");
    expect(document).not.toContain("<w:cantSplit/>");
    expect(document).not.toContain("999999");
    expect(document).not.toContain('w:top="1134"');
    expect(document).toContain('w:tblW w:type="pct" w:w="100%"');
    expect(document).toMatch(/w:val="single"[^>]*w:sz="4"/);
    expect(document.match(/<w:gridCol/g)).toHaveLength(3);
    expect(document).toContain('<w:gridCol w:w="720"/>');
    expect(document).toMatch(/<w:tcW\b[^>]*\bw:w="720"/);
    expect(document).toMatch(/<w:tcW\b[^>]*\bw:w="4320"/);
  });

  it("omits the middle column when gutterColumn is false", async () => {
    const prayer = fixturePrayer("parallel-layout-sample.json");
    const bytes = await exportLayoutDocxParallel(prayer, {
      columns: [
        { lang: "de", variant: "standard" },
        { lang: "en", variant: "standard" },
      ],
      prefixStem: "opt",
      gutterColumn: false,
    });
    const files = unzipTexts(bytes);
    const document = files["word/document.xml"] ?? "";

    expect(document.match(/<w:gridCol/g)).toHaveLength(2);
  });

  it("inserts an empty middle column when gutterColumn is set", async () => {
    const prayer = fixturePrayer("parallel-layout-sample.json");
    const bytes = await exportLayoutDocxParallel(prayer, {
      columns: [
        { lang: "de", variant: "standard" },
        { lang: "en", variant: "standard" },
      ],
      prefixStem: "opt",
      gutterColumn: true,
    });
    const files = unzipTexts(bytes);
    const document = files["word/document.xml"] ?? "";

    expect(document.match(/<w:gridCol/g)).toHaveLength(3);
    expect(document).toContain('<w:gridCol w:w="720"/>');
    expect(document).toMatch(/<w:tcW\b[^>]*\bw:w="720"/);
    expect(document).toContain("Heiliger Gott");
    expect(document).toContain("Holy God");
  });
});

it("Word export: a vertical tab breaks the line, other control characters are left out", async () => {
  const prayer = fixturePrayer("html-export-sample.json");
  const block = prayer.structure[0]!;
  const tr = block.translations.find((t) => t.lang === "de")!;
  delete tr.lines;
  tr.text = "Uno\u000bDue\u0001\u000c\u001fTre";
  const bytes = await exportLayoutDocx(prayer, { lang: "de", variant: "standard" });
  const xml = unzipTexts(bytes)["word/document.xml"]!;
  expect(xml).not.toMatch(/[\x00-\x08\x0B\x0C\x0E-\x1F]/);
  expect(xml).toContain("Uno</w:t>");
  expect(xml).toContain("DueTre");
});
