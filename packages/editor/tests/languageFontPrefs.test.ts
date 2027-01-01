import { describe, expect, it } from "vitest";
import { columnWidthLabel, readColumnWidth, readVariantFonts } from "../src/languageFontPrefs";
import { parseVariantKey } from "../src/variant";

describe("readVariantFonts", () => {
  it("keeps what is valid and clamps the size", () => {
    expect(
      readVariantFonts({
        "syr::standard": { family: " Estrangelo ", size: 999 },
        "ar::standard": { size: "x" },
        "de::standard": null,
      }),
    ).toEqual({
      "syr::standard": { family: "Estrangelo", size: 250 },
      "ar::standard": { size: 100 },
    });
    expect(readVariantFonts([])).toEqual({});
    expect(readVariantFonts(null)).toEqual({});
  });

  it("drops a key without a Variant", () => {
    expect(readVariantFonts({ de: { size: 120 } })).toEqual({});
  });
});

describe("parseVariantKey", () => {
  it("splits at the first separator only", () => {
    expect(parseVariantKey("de::a::b")).toEqual({ lang: "de", variant: "a::b" });
    expect(parseVariantKey("::a")).toBeNull();
    expect(parseVariantKey("de::")).toBeNull();
  });
});

describe("column width", () => {
  it("has no limit at the top of the slider", () => {
    expect(columnWidthLabel(100)).toBe("No limit");
    expect(columnWidthLabel(40)).toBe("≈ 80 letters");
  });

  it("reads the old named steps and clamps numbers", () => {
    expect(readColumnWidth("narrow")).toBe(32);
    expect(readColumnWidth("wide")).toBe(64);
    expect(readColumnWidth(3)).toBe(20);
    expect(readColumnWidth(500)).toBe(100);
    expect(readColumnWidth("x")).toBe(44);
    expect(readColumnWidth(undefined)).toBe(44);
  });
});
