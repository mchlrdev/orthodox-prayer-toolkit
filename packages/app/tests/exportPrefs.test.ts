import { beforeEach, describe, expect, it } from "vitest";
import {
  exportPrefsPatchFromForm,
  loadExportPrefs,
  saveExportPrefs,
} from "../src/exportPrefs";
import { memoryLocalStorage } from "./memoryLocalStorage";

const KEY = "orthodox-prayer-toolkit.export-prefs";
const de = { lang: "de", variant: "standard" };
const en = { lang: "en", variant: "standard" };
const html = {
  tagMap: { verse: "p" },
  wrapperEnabled: true,
  wrapperTag: "section",
  wrapperAttributes: 'class="keep"',
};
const stored = (prefs: unknown) =>
  localStorage.setItem(KEY, JSON.stringify({ "/lib": { "a.json": prefs } }));

describe("exportPrefs", () => {
  beforeEach(() => {
    memoryLocalStorage();
  });

  it("are kept per Library and Prayer", () => {
    expect(loadExportPrefs("/lib", "a.json")).toBeNull();
    saveExportPrefs("/lib", "a.json", { format: "html", variant: en, html });
    expect(loadExportPrefs("/lib", "a.json")).toEqual({ format: "html", variant: en, ...html });
    expect(loadExportPrefs("/other", "a.json")).toBeNull();
    expect(loadExportPrefs("/lib", "b.json")).toBeNull();
  });

  it("each save only changes the fields it carries", () => {
    saveExportPrefs("/lib", "a.json", { format: "html", includeBlocksWithoutTranslation: false, html });
    saveExportPrefs("/lib", "a.json", { includeBlocksWithoutTranslation: true });
    saveExportPrefs("/lib", "a.json", { layout: { layoutFormat: "rtf", layoutPrefixStem: "lit" } });
    saveExportPrefs("/lib", "a.json", {
      format: "docx-parallel",
      parallel: { left: de, right: en, gutterColumn: false, speakerGutterColumn: false },
    });
    expect(loadExportPrefs("/lib", "a.json")).toEqual({
      format: "docx-parallel",
      includeBlocksWithoutTranslation: true,
      ...html,
      layoutFormat: "rtf",
      layoutPrefixStem: "lit",
      parallelLeft: de,
      parallelRight: en,
      parallelGutterColumn: false,
      parallelSpeakerGutterColumn: false,
    });
  });

  it("store the whole export form", () => {
    saveExportPrefs(
      "/lib",
      "a.json",
      exportPrefsPatchFromForm({
        format: "docx-parallel",
        variant: de,
        includeBlocksWithoutTranslation: false,
        html,
        layout: { layoutFormat: "docx", layoutPrefixStem: "opt" },
        parallelLeft: de,
        parallelRight: en,
        gutterColumn: false,
        speakerGutterColumn: false,
        speakers: { placement: "inline", parallelPlacement: "inline-left", form: "name", separator: ": " },
      }),
    );
    expect(loadExportPrefs("/lib", "a.json")).toEqual({
      format: "docx-parallel",
      variant: de,
      includeBlocksWithoutTranslation: false,
      ...html,
      layoutFormat: "docx",
      layoutPrefixStem: "opt",
      parallelLeft: de,
      parallelRight: en,
      parallelGutterColumn: false,
      parallelSpeakerGutterColumn: false,
      speakerPlacement: "inline",
      speakerParallelPlacement: "inline-left",
      speakerForm: "name",
      speakerSeparator: ": ",
    });
  });

  it("read older prefs that lack newer fields", () => {
    stored({ tagMap: { verse: "p" }, wrapperEnabled: false, wrapperTag: "article", wrapperAttributes: "" });
    expect(loadExportPrefs("/lib", "a.json")).toEqual({
      tagMap: { verse: "p" },
      wrapperEnabled: false,
      wrapperTag: "article",
      wrapperAttributes: "",
    });
  });

  it.each([
    ["a disallowed tag", { tagMap: { verse: "script" }, wrapperEnabled: false, wrapperTag: "article", wrapperAttributes: "" }],
    ["an unknown format", { format: "pdf" }],
    ["an invalid speaker placement", { speakerPlacement: "inline-left" }],
  ])("drop stored prefs with %s", (_, prefs) => {
    stored(prefs);
    expect(loadExportPrefs("/lib", "a.json")).toBeNull();
  });
});
