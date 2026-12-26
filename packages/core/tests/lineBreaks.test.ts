/** A "\n" in the text of any Kind is a line break in every export. */
import { describe, expect, it } from "vitest";
import { exportHtml, exportLayoutDocx, exportLayoutDocxParallel, exportLayoutRtf, exportVariant, tagMapFromStyles } from "../src/index.js";
import type { Prayer } from "../src/index.js";
import { unzipTexts } from "./helpers.js";

const variant = (lang: string) => ({ lang, variant: "standard", title: lang, license: "CC0", source: "test" });
const prayer: Prayer = {
  id: "a",
  type: "prayer",
  variants: [variant("de"), variant("en")],
  structure: [
    {
      id: "b1",
      kind: "hymn",
      translations: ["de", "en"].map((lang) => ({
        lang,
        variant: "standard",
        text: [
          { t: "text" as const, v: "Dich\nChristus " },
          { t: "note" as const, v: "leise\nlaut" },
        ],
      })),
    },
    { id: "b2", kind: "verse", translations: [{ lang: "de", variant: "standard", lines: ["eins\nzwei", "drei"] }] },
  ],
  kinds: [{ id: "hymn" }],
};
const col = { lang: "de", variant: "standard" };
const word = async (bytes: Promise<Uint8Array>) => unzipTexts(await bytes)["word/document.xml"]!;
/** The words around each break, in order, whatever lies between them. */
const BROKEN = [["Dich", "Christus"], ["leise", "laut"], ["eins", "zwei"], ["zwei", "drei"]];
const breaks = (out: string, br: RegExp) => {
  for (const [before, after] of BROKEN) {
    const between = out.slice(out.indexOf(before!) + before!.length, out.indexOf(after!, out.indexOf(before!)));
    expect(between, `${before} | ${after}`).toMatch(br);
  }
  expect(out).not.toMatch(/Dich\nChristus|DichChristus|Dich Christus/);
};

describe("line breaks", () => {
  it("flat JSON keeps them", () => {
    const flat = exportVariant(prayer, col);
    expect(JSON.stringify(flat.structure[0])).toContain("Dich\\nChristus");
    expect(JSON.stringify(flat.structure[1])).toContain("eins\\nzwei");
  });

  it("HTML: <br>, the note still a note", () => {
    const html = exportHtml(prayer, { ...col, tagMap: tagMapFromStyles({}) });
    breaks(html, /<br>/);
    expect(html).toContain('<span data-kind="annotation">leise</span><br><span data-kind="annotation">laut</span>');
  });

  it("RTF: \\line", () => {
    const rtf = exportLayoutRtf(prayer, { ...col, prefixStem: "" });
    breaks(rtf, /\\line /);
  });

  it("Word: a break", async () => {
    breaks(await word(exportLayoutDocx(prayer, { ...col, prefixStem: "" })), /<w:br\/>/);
  });

  it("Word table: a break", async () => {
    const xml = await word(exportLayoutDocxParallel(prayer, { columns: [col, { lang: "en", variant: "standard" }], prefixStem: "" }));
    breaks(xml, /<w:br\/>/);
  });
});

describe("characters above U+FFFF", () => {
  it("RTF: the two halves of the pair", () => {
    const sign = "\u{1D000}";
    const one: Prayer = { ...prayer, structure: [{ id: "b1", kind: "verse", translations: [{ lang: "de", variant: "standard", text: sign }] }] };
    expect(exportLayoutRtf(one, { ...col, prefixStem: "" })).toContain("\\u-10188?\\u-9216?");
  });
});
