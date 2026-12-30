import { describe, expect, it } from "vitest";
import { ocrPackEntry, OCR_LANGUAGES } from "@orthodox-prayer-toolkit/import/importDraft/ocrCatalog";
import { ocrPackFor } from "@orthodox-prayer-toolkit/import/importDraft/useOcrLanguages";

describe("Church Slavonic scans", () => {
  it("read with their own pack", () => {
    expect(ocrPackFor("cu")).toBe("cu");
    expect(ocrPackFor("cu-Cyrl")).toBe("cu");
    expect(OCR_LANGUAGES.map((l) => l.code)).toContain("cu");
    const entry = ocrPackEntry("cu")!;
    expect(entry.files[0]!.name).toBe("cu.traineddata.gz");
  });

});
