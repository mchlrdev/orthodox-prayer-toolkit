import { describe, expect, it } from "vitest";
import { variantName } from "../src/languageName";

const de = (variant: string) => ({ lang: "de", variant });

describe("variantName", () => {
  it("names the standard one beside another of its language", () => {
    const among = [de("standard"), de("kyiv")];
    expect(among.map((v) => variantName(v, among))).toEqual(["German (Standard)", "German (Kyiv)"]);
    expect(variantName(de("standard"), [de("standard")])).toBe("German");
  });

  it("shows the file's spelling where two would read alike", () => {
    const kyiv = [de("kyiv"), de("Kyiv")];
    expect(kyiv.map((v) => variantName(v, kyiv))).toEqual(["German (kyiv)", "German (Kyiv)"]);
    const standard = [de("standard"), de("Standard")];
    expect(standard.map((v) => variantName(v, standard))).toEqual(["German (standard)", "German (Standard)"]);
  });

  it("shows the language code too where only that differs", () => {
    const among = [de("standard"), { lang: "DE", variant: "standard" }];
    expect(new Set(among.map((v) => variantName(v, among))).size).toBe(2);
  });
});
