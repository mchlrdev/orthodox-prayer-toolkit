import { describe, expect, it } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import {
  findMatchesInPrayer,
  replaceAllMatchesInPrayer,
  replaceMatchInPrayer,
  replaceInEditorContent,
  summarizeReplaceAll,
} from "../src/prayerEdit/findReplace";

const prayer: Prayer = {
  id: "find-sample",
  type: "prayer",
  variants: [
    {
      lang: "de",
      variant: "standard",
      title: "Probe",
      license: "unknown",
      source: "draft",
    },
    {
      lang: "el",
      variant: "byzantine",
      title: "Greek",
      license: "unknown",
      source: "draft",
    },
  ],
  structure: [
    {
      id: "h1",
      kind: "heading",
      translations: [
        {
          lang: "de",
          variant: "standard",
          text: "Kyrie eleison",
        },
        {
          lang: "el",
          variant: "byzantine",
          text: "Κύριε ἐλέησον",
        },
      ],
    },
    {
      id: "v1",
      kind: "verse",
      translations: [
        {
          lang: "de",
          variant: "standard",
          lines: [
            "Kyrie eleison",
            [
              { t: "text", v: "Christe " },
              { t: "note", v: "eleison" },
            ],
          ],
        },
      ],
    },
  ],
};

describe("findMatchesInPrayer", () => {
  it("finds matches in visible columns only", () => {
    const matches = findMatchesInPrayer(
      prayer,
      [{ lang: "de", variant: "standard" }],
      "eleison",
      { matchCase: false, wholeWord: false },
    );
    expect(matches).toHaveLength(3);
    expect(matches.every((m) => m.col.lang === "de")).toBe(true);
  });

  it("respects whole word boundaries", () => {
    const matches = findMatchesInPrayer(
      prayer,
      [{ lang: "de", variant: "standard" }],
      "Kyrie",
      { matchCase: false, wholeWord: true },
    );
    expect(matches).toHaveLength(2);
  });

  it("returns no matches for empty query", () => {
    expect(
      findMatchesInPrayer(
        prayer,
        [{ lang: "de", variant: "standard" }],
        "",
        { matchCase: false, wholeWord: false },
      ),
    ).toEqual([]);
  });
});

describe("case-insensitive offsets", () => {
  it("maps matches back to the original text when lowercasing changes length", () => {
    const turkish: Prayer = {
      ...prayer,
      structure: [
        {
          id: "v1",
          kind: "verse",
          translations: [
            { lang: "de", variant: "standard", text: "İsa ve Meryem" },
          ],
        },
      ],
    };
    const matches = findMatchesInPrayer(
      turkish,
      [{ lang: "de", variant: "standard" }],
      "meryem",
      { matchCase: false, wholeWord: true },
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ start: 7, end: 13 });
  });
});

describe("replaceInEditorContent across lines of a verse", () => {
  const note = (v: string) => ({ t: "note" as const, v });
  const words = (v: string) => ({ t: "text" as const, v });
  // "Lord (softly)\nhave mercy\non us (thrice)"
  const verse = [[words("Lord "), note("(softly)")], "have mercy", [words("on us "), note("(thrice)")]];

  it("keeps the notes around the words that change", () => {
    const at = "Lord (softly)\nhave mercy\non us (thrice)".indexOf("mercy");
    expect(replaceInEditorContent(verse, true, at, at + "mercy\non".length, "pity\nupon")).toEqual([
      [words("Lord "), note("(softly)")],
      "have pity",
      [words("upon us "), note("(thrice)")],
    ]);
  });
});

describe("replaceMatchInPrayer", () => {
  it("replaces inside a note run without flattening notes", () => {
    const match = findMatchesInPrayer(
      prayer,
      [{ lang: "de", variant: "standard" }],
      "eleison",
      { matchCase: false, wholeWord: false },
    ).find((m) => m.blockId === "v1" && m.start >= 14);
    expect(match).toBeDefined();

    const next = replaceMatchInPrayer(prayer, match!, "help us");
    const verse = next.structure.find((b) => b.id === "v1");
    const tr = verse?.translations.find(
      (t) => t.lang === "de" && t.variant === "standard",
    );
    expect(tr?.lines?.[1]).toEqual([
      { t: "text", v: "Christe " },
      { t: "note", v: "help us" },
    ]);
  });

  it("replace all updates every visible match", () => {
    const matches = findMatchesInPrayer(
      prayer,
      [{ lang: "de", variant: "standard" }],
      "eleison",
      { matchCase: false, wholeWord: false },
    );
    expect(summarizeReplaceAll(matches)).toEqual({ count: 3, blockCount: 2 });

    const next = replaceAllMatchesInPrayer(prayer, matches, "miserere");
    const heading = next.structure.find((b) => b.id === "h1");
    const headingTr = heading?.translations.find(
      (t) => t.lang === "de" && t.variant === "standard",
    );
    expect(headingTr?.text).toBe("Kyrie miserere");
  });
});

it("agrees with individual replacements from the end across Blocks and columns", () => {
  let seed = 42;
  const pick = () => (seed = (1664525 * seed + 1013904223) >>> 0) % 7;
  const columns = prayer.variants.map(({ lang, variant }) => ({ lang, variant }));
  const words = () => Array.from({ length: 10 }, () => pick() < 3 ? "a" : "ba ").join("");
  const p = { ...prayer, structure: Array.from({ length: 50 }, (_, i) => ({
    id: String(i), kind: i % 2 ? "verse" : "heading",
    translations: columns.map(col => ({ ...col, ...(i % 2 ? { lines: [words(), words()] } : { text: words() }) })),
  })) };
  const hits = findMatchesInPrayer(p, columns, "a", { matchCase: false, wholeWord: false });
  for (const replacement of ["", "aa", "c\nd"]) {
    const expected = [...hits].sort((a, b) => Number(b.blockId) - Number(a.blockId) || b.start - a.start)
      .reduce<Prayer>((next, hit) => replaceMatchInPrayer(next, hit, replacement), p);
    expect(replaceAllMatchesInPrayer(p, hits, replacement)).toEqual(expected);
  }
});
