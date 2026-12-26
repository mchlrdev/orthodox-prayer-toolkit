import { describe, expect, it } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { addNamedSpeaker, speakerNameTaken } from "../src/prayerEdit/speakers";
import { addVariant, newVariant, removeVariant, restoreVariant, variantTouched } from "../src/prayerEdit/variants";
import { renamedColumns } from "../src/session/draftEdit";

const DE = { lang: "de", variant: "standard" };
const EN = { lang: "en", variant: "standard" };
const before = {
  id: "p",
  variants: [{ ...DE, title: "Gebet", license: "unknown", source: "draft" }, { ...EN, title: "Prayer", license: "unknown", source: "draft" }],
  structure: [{ id: "b1", kind: "verse", translations: [{ ...DE, text: "Herr" }, { ...EN, text: "Lord" }] }],
} as unknown as Prayer;

describe("restoring a removed Variant", () => {
  const removed = removeVariant(before, DE);

  it("replaces an empty one that was added again", () => {
    const again = addVariant(removed, DE);
    const back = restoreVariant(again, before, DE);
    expect(back.variants.map((v) => v.lang)).toEqual(["de", "en"]);
    expect(back.variants[0]!.title).toBe("Gebet");
    expect(back.structure[0]!.translations).toHaveLength(2);
  });

  it("keeps a new one whose title, license, source or speakers were typed since", () => {
    const again = addVariant(removed, newVariant(DE, "Lord's"));
    for (const patch of [{ license: "CC0" }, { source: "Book" }, { speakers: { priest: { name: "P" } } }, { title: "Neu" }]) {
      const typed = { ...again, variants: again.variants.map((v) => (v.lang === "de" ? { ...v, ...patch } : v)) };
      expect(variantTouched(typed, DE)).toBe(true);
      expect(restoreVariant(typed, before, DE)).toBe(typed);
    }
    // As "Add translation" makes it: the first language's title, nothing else.
    const asNew = addVariant(removed, newVariant(DE, removed.variants[0]!.title));
    expect(variantTouched(asNew, DE)).toBe(false);
  });

  it("leaves a new one with text alone unless asked to replace it", () => {
    const again = addVariant(removed, DE);
    const written = {
      ...again,
      structure: [{ ...again.structure[0]!, translations: [...again.structure[0]!.translations, { ...DE, text: "neu" }] }],
    };
    expect(restoreVariant(written, before, DE)).toBe(written);
    const replaced = restoreVariant(written, before, DE, true);
    expect(replaced.structure[0]!.translations.find((t) => t.lang === "de")).toMatchObject({ text: "Herr" });
  });
});

describe("columns after a change of a language", () => {
  const church = { lang: "de", variant: "church" };
  const ru = { lang: "ru", variant: "standard" };

  it("keeps the renamed column in its place", () => {
    expect(renamedColumns([EN, DE], [DE, EN], [church, EN])).toEqual([EN, church]);
  });

  it("leaves adding, removing and reordering to the reconcile", () => {
    const columns = [DE, EN];
    expect(renamedColumns(columns, [DE, EN], [DE, EN, ru])).toBe(columns);
    expect(renamedColumns(columns, [DE, EN], [EN, DE])).toBe(columns);
  });
});

describe("a speaker added by name", () => {
  const prayer = before;

  it("takes a name in any script and makes the id from it", () => {
    const greek = addNamedSpeaker(prayer, "Старецъ", [])!;
    expect(greek.id).toBe("speaker");
    expect(greek.prayer.variants[0]!.speakers).toEqual({ speaker: { name: "Старецъ" } });
    expect(addNamedSpeaker(greek.prayer, "Ἡγούμενος", ["speaker"])!.id).toBe("speaker-2");
    expect(addNamedSpeaker(prayer, "  Père Abbé 2 ", [])!.id).toBe("pere-abbe-2");
  });

  it("refuses a name that is in use, built in or added", () => {
    expect(speakerNameTaken(prayer, "priester", [])).toBe(true);
    expect(addNamedSpeaker(prayer, "Priest", [])).toBeNull();
    const added = addNamedSpeaker(prayer, "Starez", [])!;
    expect(addNamedSpeaker(added.prayer, "starez", [added.id])).toBeNull();
  });
});
