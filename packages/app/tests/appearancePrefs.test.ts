import { beforeEach, describe, expect, it } from "vitest";
import {
  APPEARANCE_STORAGE_KEY,
  clampEditorFontSize,
  loadAppearancePrefs,
  saveAppearancePrefs,
} from "../src/appearancePrefs";
import { memoryLocalStorage } from "./memoryLocalStorage";

const DEFAULTS = { colorScheme: "system", editorFontSize: 16, columnWidth: 44, variantFonts: {} };

describe("appearancePrefs", () => {
  beforeEach(() => {
    memoryLocalStorage();
  });

  it("round-trips and falls back to defaults for missing or corrupt data", () => {
    expect(loadAppearancePrefs()).toEqual(DEFAULTS);
    saveAppearancePrefs({ ...DEFAULTS, colorScheme: "dark", editorFontSize: 20 });
    expect(loadAppearancePrefs()).toEqual({ ...DEFAULTS, colorScheme: "dark", editorFontSize: 20 });

    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({ colorScheme: "light" }));
    expect(loadAppearancePrefs()).toEqual({ ...DEFAULTS, colorScheme: "light" });
    localStorage.setItem(APPEARANCE_STORAGE_KEY, "{not-json");
    expect(loadAppearancePrefs()).toEqual(DEFAULTS);
  });

  it("clamps editor font size to 12–28px", () => {
    expect(clampEditorFontSize(10.4)).toBe(12);
    expect(clampEditorFontSize(16.4)).toBe(16);
    expect(clampEditorFontSize(99)).toBe(28);
    expect(clampEditorFontSize("nope")).toBe(16);
  });
});
