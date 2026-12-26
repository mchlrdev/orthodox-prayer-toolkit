/** Find over scripts with marks, joins of other languages, and the never-100 percent. */
import { describe, expect, it } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { findMatchesInPrayer, replaceMatchInPrayer } from "../src/prayerEdit/findReplace";
import { mergeBlocks } from "../src/prayerEdit/mergeBlocks";
import { percentFilled } from "../src/prayerEdit/translations";
import { samplePrayer } from "./helpers";
import { collectCatalog, scanLibraryCatalog } from "../src/catalog";
import { applyCatalogChunk, beginCreatePrayer, emptySessionState } from "../src/session";
import { memoryToolkit } from "./memoryToolkit";

const column = { lang: "de", variant: "standard" };
const prayer = (...texts: string[]): Prayer => ({
  ...samplePrayer(),
  structure: texts.map((text, i) => ({ id: `b${i + 1}`, kind: "rubric", translations: [{ ...column, text }, { lang: "en", variant: "standard", text: i ? "Glory." : "Amen." }] })),
});
const hits = (text: string, query: string, wholeWord = false, matchCase = false) =>
  findMatchesInPrayer(prayer(text), [column], query, { matchCase, wholeWord });

describe("Find", () => {
  it("whole word: a mark belongs to its word", () => {
    // Church Slavonic, Arabic, Hebrew, decomposed Greek: no hit before a mark.
    for (const [text, query] of [["Бо\u0301гъ", "Бо"], ["كَتَبَ", "ك"], ["שָׁלוֹם", "ש"], ["α\u0301λλος", "λλος"]]) {
      expect(hits(text!, query!, true), text).toEqual([]);
    }
    expect(hits("Бог и Бо\u0301гъ", "Бог", true)).toHaveLength(1);
  });

  it("composed and decomposed letters are the same", () => {
    const composed = "Ἅγιος ὁ Θεός";
    const decomposed = composed.normalize("NFD");
    for (const [text, query] of [[composed, decomposed], [decomposed, composed], [decomposed, "θεός"], ["\u1F71", "\u03AC"]]) {
      expect(hits(text!, query!), `${text} / ${query}`).toHaveLength(1);
    }
    // The base letter alone is still another letter.
    expect(hits(decomposed, "ο", false)).toHaveLength(1);
  });

  it("replaces the letters as they are stored, marks and all", () => {
    const text = "Θεός Θεός".normalize("NFD");
    const [first] = hits(text, "Θεός");
    const next = replaceMatchInPrayer(prayer(text), first!, "Κύριος");
    expect(next.structure[0]!.translations.find((t) => t.lang === "de")!.text).toBe(`Κύριος ${"Θεός".normalize("NFD")}`);
  });
});

describe("joining Blocks", () => {
  it("puts a space at the seam in the languages not typed in", () => {
    const merged = mergeBlocks(prayer("Ami", "en"), 0, "upper", column)!;
    const [de, en] = merged.prayer.structure[0]!.translations;
    expect(de!.text).toBe("Amien");
    expect(en!.text).toBe("Amen. Glory.");
  });
});

describe("filled", () => {
  it("never says 100 before all are", () => {
    expect([percentFilled(199, 200), percentFilled(200, 200), percentFilled(1, 200), percentFilled(0, 0)]).toEqual([99, 100, 1, 100]);
  });
});

describe("a new prayer", () => {
  it("starts in the Library's default language", async () => {
    const lib = memoryToolkit({
      "manifest.json": JSON.stringify({ id: "t", name: "T", formatVersion: 1, defaultVariant: { lang: "el", variant: "standard" } }),
    });
    const catalog = await collectCatalog(scanLibraryCatalog("/lib", lib.api));
    const state = applyCatalogChunk({ ...emptySessionState(), library: null }, catalog, { replace: true }).state;
    const created = (await beginCreatePrayer(state, lib.api)).state;
    expect(created.createDraft!.variants[0]!.lang).toBe("el");
  });
});
