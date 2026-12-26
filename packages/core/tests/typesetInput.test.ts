import { describe, expect, it } from "vitest";
import { editorCellStyle, hyphenationBreaks, hyphenateText, DEFAULT_KIND_STYLES, SOFT_HYPHEN } from "../src/index.js";

const de = { lang: "de", variant: "standard" };

describe("editor cell style", () => {
  it("resolves a Kind into size, colours, alignment and marker", () => {
    const verse = editorCellStyle(de, "verse", { styles: DEFAULT_KIND_STYLES });
    expect(verse.align).toBe("justify");
    expect(verse.pitch).toBeCloseTo(16 * 1.55);
    expect(verse.run.tracking).toBeCloseTo(-0.16);
    expect([verse.run.color, verse.noteColor, verse.initialColor]).toEqual(["base", "accent", "accent"]);
    const heading = editorCellStyle(de, "heading", { styles: DEFAULT_KIND_STYLES });
    expect(heading.marker).toBe("indicate");
    expect(heading.size).toBeCloseTo(18);
  });

  it("follows the Variant's direction and reading font", () => {
    const arabic = editorCellStyle({ lang: "ar", variant: "standard", rtl: true }, "verse", { styles: DEFAULT_KIND_STYLES });
    expect(arabic.dir).toBe("rtl");
    const style = editorCellStyle(de, "verse", {
      styles: DEFAULT_KIND_STYLES,
      baseSize: 20,
      fonts: { "de/standard": { family: "Georgia", size: 150 } },
    });
    expect(style.font).toBe("Georgia");
    expect(style.fallbackFonts).toEqual(["Source Serif 4"]);
    expect(style.size).toBe(30);
  });

  it("gives hyphenation points as offsets into the unchanged text", () => {
    const text = "Помилуй мѧ, бж҃е, по велицѣй милости твоей";
    const breaks = hyphenationBreaks(text, "cu");
    expect(breaks.length).toBeGreaterThan(0);
    let rebuilt = "";
    let last = 0;
    for (const at of breaks) {
      rebuilt += text.slice(last, at) + SOFT_HYPHEN;
      last = at;
    }
    expect(rebuilt + text.slice(last)).toBe(hyphenateText(text, "cu"));
    expect(hyphenationBreaks("Barmherzigkeit", "de")).toEqual([]);
  });
});
