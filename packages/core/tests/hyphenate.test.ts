import { describe, expect, it } from "vitest";
import { hasHyphenationPatterns, hyphenateText, SOFT_HYPHEN } from "../src/index.js";

const show = (text: string) => text.replaceAll(SOFT_HYPHEN, "-");

describe("hyphenateText", () => {
  it("puts soft hyphens at Church Slavonic syllable breaks", () => {
    expect(show(hyphenateText("Хрїсто́съ", "cu"))).toBe("Хрї-сто́съ");
    expect(show(hyphenateText("гробѣ́хъ", "cu"))).toBe("гро-бѣ́хъ");
    expect(show(hyphenateText("воскре́се из ме́ртвыхъ", "cu"))).toBe("во-скре́-се из ме́р-твыхъ");
  });

  it("never breaks before a combining mark", () => {
    const out = hyphenateText("воскре́се ме́ртвыхъ Хрїсто́съ", "cu");
    expect(out).not.toMatch(new RegExp(`${SOFT_HYPHEN}\\p{M}`, "u"));
    expect(out.replaceAll(SOFT_HYPHEN, "")).toBe("воскре́се ме́ртвыхъ Хрїсто́съ");
  });

  it("leaves languages without patterns and short words alone", () => {
    expect(hyphenateText("Auferstehung", "de")).toBe("Auferstehung");
    expect(hasHyphenationPatterns("de")).toBe(false);
    expect(hasHyphenationPatterns("cu")).toBe(true);
    expect(hyphenateText("и", "cu")).toBe("и");
  });

  it("keeps punctuation and spacing", () => {
    expect(show(hyphenateText("Хрїсто́съ, гробѣ́хъ!", "cu"))).toBe("Хрї-сто́съ, гро-бѣ́хъ!");
  });
});
