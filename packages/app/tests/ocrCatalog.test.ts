import { describe, expect, it } from "vitest";
import { ocrPackEntry, OCR_LANGUAGES } from "@orthodox-prayer-toolkit/import/importDraft/ocrCatalog";
import { slavonicDashes } from "@orthodox-prayer-toolkit/import/importDraft/scanSource";
import { ocrPackFor } from "@orthodox-prayer-toolkit/import/importDraft/useOcrLanguages";

describe("Church Slavonic scans", () => {
  it("read with their own pack", () => {
    expect(ocrPackFor("cu")).toBe("cu");
    expect(ocrPackFor("cu-Cyrl")).toBe("cu");
    expect(OCR_LANGUAGES.map((l) => l.code)).toContain("cu");
    const entry = ocrPackEntry("cu")!;
    expect(entry.files[0]!.name).toBe("cu.traineddata.gz");
  });

  it("turn the pack's syllable dash into a hyphen", () => {
    const line = { text: "вы́ш_", bbox: { x0: 0, y0: 0, x1: 1, y1: 1 }, baseline: { x0: 0, y0: 0, x1: 1, y1: 1 }, rowHeight: 0, confidence: 90, words: [{ text: "вы́ш_", bbox: { x0: 0, y0: 0, x1: 1, y1: 1 }, confidence: 90 }] };
    const out = slavonicDashes(line);
    expect(out.text).toBe("вы́ш-");
    expect(out.words[0]!.text).toBe("вы́ш-");
  });
});
