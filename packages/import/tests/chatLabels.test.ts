/** A chip of a Prayer quotes the words the user sees. */
import { describe, expect, it } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { chatBlockLabel } from "../src/builtInModel/chatLabels";

const variant = (lang: string) => ({ lang, variant: "standard", title: lang, license: "unknown", source: "test" });
const text = (lang: string, value: string) => ({ lang, variant: "standard", text: value });
const prayer: Prayer = {
  id: "p",
  type: "prayer",
  variants: [variant("de"), variant("en")],
  structure: [
    { id: "b1", kind: "verse", translations: [text("de", "Herr, erbarme Dich."), text("en", "Lord, have mercy.")] },
    { id: "b2", kind: "verse", translations: [text("de", "Amen.")] },
  ],
};

describe("chips of a Prayer", () => {
  const target = { importDraft: null, prayer, shown: { lang: "en", variant: "standard" } };

  it("quote the language shown", () => {
    expect(chatBlockLabel(target, "b1")).toBe("“Lord, have mercy.”");
  });

  it("quote the words of a note too", () => {
    const noted: Prayer = {
      ...prayer,
      structure: [{ id: "b1", kind: "verse", translations: [{ lang: "en", variant: "standard", text: [{ t: "note", v: "(thrice)" }, { t: "text", v: " Amen." }] }] }],
    };
    expect(chatBlockLabel({ ...target, prayer: noted }, "b1")).toBe("“(thrice) Amen.”");
  });

  it("number a Block that has nothing in it", () => {
    expect(chatBlockLabel(target, "b2")).toBe("#2");
  });
});
