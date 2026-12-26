import { describe, expect, it } from "vitest";
import {
  buildLayoutStory,
  exportHtml,
  exportLayoutDocx,
  exportLayoutDocxParallel,
  exportLayoutRtf,
  exportVariant,
} from "../src/index.js";
import type { Prayer } from "../src/index.js";
import { fixturePrayer, unzipTexts } from "./helpers";

const DE = { lang: "de", variant: "standard" };
const AR = { lang: "ar", variant: "standard" };

function tr(v: { lang: string; variant: string }, text: string) {
  return { ...v, text };
}

function prayer(): Prayer {
  return {
    formatVersion: 2,
    id: "dialog",
    type: "prayer",
    variants: [
      {
        ...DE,
        title: "Dialog",
        license: "CC0",
        source: "test",
        speakers: {
          priest: { name: "Priester", short: "Pr" },
          people: { short: "V" },
        },
      },
      {
        ...AR,
        title: "Dialog",
        license: "CC0",
        source: "test",
        rtl: true,
        speakers: { priest: { name: "الكاهن" } },
      },
    ],
    structure: [
      {
        id: "h",
        kind: "heading",
        translations: [tr(DE, "Gruss"), tr(AR, "تحية")],
      },
      {
        id: "b1",
        kind: "verse",
        speaker: "priest",
        translations: [tr(DE, "Friede <allen>"), tr(AR, "سلام")],
      },
      {
        id: "b2",
        kind: "verse",
        speaker: "people",
        translations: [tr(DE, "Und mit deinem Geist"), tr(AR, "ومع روحك")],
      },
      {
        id: "b3",
        kind: "verse",
        speaker: "priest",
        translations: [
          {
            ...DE,
            lines: ["Lasset uns beten", "zum Herrn"],
          },
        ],
      },
    ],
  };
}

const plain = () => fixturePrayer("html-export-sample.json");

describe("exportHtml speakers", () => {
  it("renders inline label by default with data-speaker", () => {
    const html = exportHtml(prayer(), { ...DE });
    expect(html).toContain(
      '<div data-kind="verse" data-speaker="priest" dir="ltr"><span data-role="speaker">Priester:</span> Friede &lt;allen&gt;</div>',
    );
    // a preset without a name takes its own in the variant's language; heading has no speaker
    expect(html).toContain('<span data-role="speaker">Volk:</span> Und');
    expect(html).toContain('<div data-kind="heading" dir="ltr">Gruss</div>');
  });

  it("supports short form, custom separator and column as inline", () => {
    const html = exportHtml(prayer(), {
      ...DE,
      speakers: { form: "short", separator: " - ", placement: "column" },
    });
    expect(html).toContain('<span data-role="speaker">Pr -</span> Friede');
    expect(html).toContain('<span data-role="speaker">V -</span> Und');
  });

  it("short falls back to first letter of the name", () => {
    const html = exportHtml(prayer(), {
      ...AR,
      speakers: { form: "short" },
    });
    expect(html).toContain('<span data-role="speaker">ا:</span>');
    expect(html).toContain('dir="rtl"');
  });

  it("off emits no speaker markup", () => {
    const html = exportHtml(prayer(), { ...DE, speakers: { placement: "off" } });
    expect(html).not.toContain("speaker");
  });

  it("empty separator still adds a single space", () => {
    const html = exportHtml(prayer(), { ...DE, speakers: { separator: "" } });
    expect(html).toContain('<span data-role="speaker">Priester</span> Friede');
  });

  it("is unchanged for prayers without speakers", () => {
    const p = plain();
    const base = { lang: "de", variant: "standard" };
    expect(exportHtml(p, base)).toBe(
      exportHtml(p, { ...base, speakers: { placement: "off" } }),
    );
    expect(exportHtml(p, base)).not.toContain("speaker");
  });
});

describe("exportLayoutRtf speakers", () => {
  it("allocates sequential character styles and renders inline", () => {
    const rtf = exportLayoutRtf(prayer(), { ...DE, prefixStem: "opt" });
    expect(rtf).toContain("{\\*\\cs10 opt_note;}");
    expect(rtf).toContain("{\\*\\cs11 opt_speaker_priest;}");
    expect(rtf).toContain("{\\*\\cs12 opt_speaker_people;}");
    expect(rtf).toContain("{\\cs11 Priester:} Friede");
    expect(rtf).toContain("{\\cs12 Volk:} Und mit");
    // label only on the first line
    expect(rtf).toContain("{\\cs11 Priester:} Lasset uns beten\\line zum Herrn");
  });

  it("applies form, separator and off; column is inline", () => {
    const short = exportLayoutRtf(prayer(), {
      ...DE,
      speakers: { form: "short", separator: ". ", placement: "column" },
    });
    expect(short).toContain("{\\cs11 Pr.} Friede");
    const off = exportLayoutRtf(prayer(), {
      ...DE,
      speakers: { placement: "off" },
    });
    expect(off).not.toContain("speaker");
    expect(off).not.toContain("cs11");
  });

  it("keeps cs10 and output stable without speakers", () => {
    const p = plain();
    const a = exportLayoutRtf(p, { lang: "de", variant: "standard" });
    const b = exportLayoutRtf(p, {
      lang: "de",
      variant: "standard",
      speakers: { placement: "off" },
    });
    expect(a).toBe(b);
    expect(a).toContain("\\cs10");
    expect(a).not.toContain("cs11");
  });

  it("uses the exported variant's label (RTL)", () => {
    const rtf = exportLayoutRtf(prayer(), { ...AR, prefixStem: "opt" });
    expect(rtf).toContain("{\\*\\cs11 opt_speaker_priest;}");
    expect(rtf).toContain("\\u1575?\\u1604?\\u1603?\\u1575?\\u1607?\\u1606?:}");
    expect(rtf).toContain("People:}"); // no Arabic label: title-cased id
  });
});

describe("layout model", () => {
  it("lists note then speakers in first-use order", () => {
    const story = buildLayoutStory(prayer(), { ...DE, prefixStem: "x" });
    expect(story.noteStyleName).toBe("x_note");
    expect(story.characterStyles).toEqual([
      "x_note",
      "x_speaker_priest",
      "x_speaker_people",
    ]);
    expect(story.paragraphs[1]!.speaker).toEqual({
      id: "priest",
      label: "Priester",
      styleName: "x_speaker_priest",
    });
    expect(story.paragraphs[0]!.speaker).toBeUndefined();
  });
});

describe("exportLayoutDocx speakers", () => {
  it("renders inline runs and defines a character style per speaker", async () => {
    const files = unzipTexts(
      await exportLayoutDocx(prayer(), { ...DE, prefixStem: "opt" }),
    );
    const doc = files["word/document.xml"]!;
    const styles = files["word/styles.xml"]!;
    expect(doc).toContain('<w:rStyle w:val="opt_speaker_priest"/>');
    expect(doc).toContain("Priester:");
    expect(doc).not.toContain("<w:tbl>");
    for (const id of ["opt_note", "opt_speaker_priest", "opt_speaker_people"]) {
      expect(styles).toContain(`w:styleId="${id}"`);
    }
    expect(styles).not.toContain("speaker_priest_rtl");
    // styled run + plain single-space run
    expect(doc).toMatch(/Priester:<\/w:t><\/w:r><w:r><w:t xml:space="preserve"> <\/w:t>/);
  });

  it("form short, off and RTL variant", async () => {
    const short = unzipTexts(
      await exportLayoutDocx(prayer(), { ...DE, speakers: { form: "short" } }),
    )["word/document.xml"]!;
    expect(short).toContain("Pr:");
    const off = unzipTexts(
      await exportLayoutDocx(prayer(), { ...DE, speakers: { placement: "off" } }),
    );
    expect(off["word/document.xml"]).not.toContain("Priester");
    expect(off["word/styles.xml"]).not.toContain("speaker_");
    const rtl = unzipTexts(await exportLayoutDocx(prayer(), { ...AR, prefixStem: "opt" }));
    expect(rtl["word/document.xml"]).toContain("الكاهن:");
    expect(rtl["word/styles.xml"]).toContain("opt_heading_rtl");
  });

  it("column placement builds a Speaker | Text table", async () => {
    const files = unzipTexts(
      await exportLayoutDocx(prayer(), {
        ...DE,
        prefixStem: "opt",
        speakers: { placement: "column" },
      }),
    );
    const doc = files["word/document.xml"]!;
    expect(doc.match(/<w:tr>|<w:tr /g)).toHaveLength(4);
    expect(doc).toContain('<w:gridCol w:w="1440"/>');
    expect(doc).toContain('<w:gridCol w:w="7920"/>');
    // styled label + separator (trimEnd of ": " → "Priester:"); no inline gap
    expect(doc).toContain("Priester:");
    expect(doc).toContain('<w:rStyle w:val="opt_speaker_priest"/>');
    expect(doc).toMatch(/<w:tcW\b[^>]*\bw:w="1440"/);
    expect(files["word/styles.xml"]).toContain('w:styleId="opt_speaker_people"');
  });

  it("column placement without any speaker yields the plain story", async () => {
    const p = plain();
    const a = unzipTexts(
      await exportLayoutDocx(p, { lang: "de", variant: "standard" }),
    )["word/document.xml"];
    const b = unzipTexts(
      await exportLayoutDocx(p, {
        lang: "de",
        variant: "standard",
        speakers: { placement: "column" },
      }),
    )["word/document.xml"];
    expect(b).toBe(a);
    expect(a).not.toContain("<w:tbl>");
  });

  it("output without speakers is independent of speaker options", async () => {
    const p = plain();
    const o = { lang: "de", variant: "standard" };
    const a = unzipTexts(await exportLayoutDocx(p, o));
    const b = unzipTexts(
      await exportLayoutDocx(p, { ...o, speakers: { placement: "off" } }),
    );
    expect(b["word/document.xml"]).toBe(a["word/document.xml"]);
    expect(b["word/styles.xml"]).toBe(a["word/styles.xml"]);
  });
});

function tableRows(doc: string): string[] {
  return [...doc.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)].map(
    (m) => m[1]!,
  );
}

function tableCells(row: string): string[] {
  return [...row.matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)].map(
    (m) => m[1]!,
  );
}

function cellText(cell: string): string {
  return [...cell.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)]
    .map((m) => m[1]!)
    .join("");
}

const gridCols = (doc: string) => [...doc.matchAll(/<w:gridCol w:w="(\d+)"\/>/g)].map((m) => Number(m[1]));

describe("exportLayoutDocxParallel speakers", () => {
  const columns: [typeof DE, typeof AR] = [DE, AR];
  const docOf = async (options: Omit<Parameters<typeof exportLayoutDocxParallel>[1], "columns">, p = prayer()) =>
    unzipTexts(await exportLayoutDocxParallel(p, { columns, prefixStem: "opt", ...options }));

  it.each([
    [undefined, undefined, [1440, 720, 3240, 720, 3240]],
    [true, false, [1440, 3600, 720, 3600]],
    [false, true, [1440, 720, 3600, 3600]],
    [false, false, [1440, 3960, 3960]],
  ] as const)(
    "speaker column (default): language gutter %s, speaker gutter %s → columns %j",
    async (gutterColumn, speakerGutterColumn, widths) => {
      const doc = (await docOf({ gutterColumn, speakerGutterColumn }))["word/document.xml"]!;
      expect(gridCols(doc)).toEqual(widths);
      const rows = tableRows(doc).map(tableCells);
      expect(rows.every((r) => r.length === widths.length)).toBe(true);
      expect(rows.map((r) => cellText(r[0]!))).toEqual(["", "Priester:", "Volk:", "Priester:"]);
      expect(rows[0]![0]).toMatch(/<w:p[\s/>]/);
      expect(doc).not.toContain("الكاهن");
    },
  );

  it("default placement is the speaker column; without speakers the table is unchanged", async () => {
    const implicit = await docOf({});
    const explicit = await docOf({ speakers: { placement: "column" } });
    expect(implicit["word/document.xml"]).toBe(explicit["word/document.xml"]);

    const sample = { prayer: fixturePrayer("parallel-layout-sample.json") };
    const c: [typeof DE, { lang: string; variant: string }] = [DE, { lang: "en", variant: "standard" }];
    const a = unzipTexts(await exportLayoutDocxParallel(sample.prayer, { columns: c }))["word/document.xml"];
    const b = unzipTexts(
      await exportLayoutDocxParallel(sample.prayer, { columns: c, speakers: { placement: "column" } }),
    )["word/document.xml"];
    expect(b).toBe(a);
  });

  it("the column takes the separator", async () => {
    for (const [separator, label] of [[". ", "Priester."], [" — ", "Priester —"]] as const) {
      const doc = (await docOf({ speakers: { placement: "column", separator } }))["word/document.xml"]!;
      expect(cellText(tableCells(tableRows(doc)[1]!)[0]!)).toBe(label);
    }
  });

  it("inline-left labels the left side, inline-both each side, off neither", async () => {
    const left = (await docOf({ speakers: { placement: "inline-left" } }))["word/document.xml"]!;
    expect(gridCols(left)).toHaveLength(3);
    expect(cellText(tableCells(tableRows(left)[1]!)[0]!)).toMatch(/^Priester:/);
    expect(left).not.toContain("الكاهن:");

    const both = await docOf({ speakers: { placement: "inline-both" } });
    expect(both["word/document.xml"]).toContain("Priester:");
    expect(both["word/document.xml"]).toContain("الكاهن:");
    expect(both["word/styles.xml"]).toContain('w:styleId="opt_speaker_priest"');

    const off = await docOf({ speakers: { placement: "off" } });
    expect(off["word/document.xml"]).not.toContain("Priester");
    expect(off["word/styles.xml"]).not.toContain("speaker_");
    expect(gridCols(off["word/document.xml"]!)).toHaveLength(3);
  });
});

describe("exportVariant speakers", () => {
  it("carries speaker per block and the variant's speakers map", () => {
    const flat = exportVariant(prayer(), { ...DE });
    expect(flat.structure.find((b) => b.id === "b1")?.speaker).toBe("priest");
    expect(flat.structure.find((b) => b.id === "h")).not.toHaveProperty("speaker");
    expect(flat.speakers).toEqual({
      priest: { name: "Priester", short: "Pr" },
      people: { short: "V" },
    });
  });

  it("omits speakers when absent", () => {
    const flat = exportVariant(plain(), { lang: "de", variant: "standard" });
    expect(flat).not.toHaveProperty("speakers");
  });
});
