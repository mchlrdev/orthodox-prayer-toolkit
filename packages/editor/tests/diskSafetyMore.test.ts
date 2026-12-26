import { describe, expect, it } from "vitest";
import { renameKindAcrossLibrary } from "../src/session/renameKindLibrary";
import { prayerFileText } from "../src/session/persistPrayer";
import { emptyCatalog, samplePrayer } from "./helpers";
import { memoryToolkit } from "./memoryToolkit";

describe("library-wide Kind rename", () => {
  it("flags a draft whose file had changed before the rename read it", async () => {
    const old = samplePrayer("a", "A");
    old.kinds = [{ id: "refrain" }];
    old.structure[0]!.kind = "refrain";
    const theirs = structuredClone(old);
    theirs.variants[0]!.title = "Theirs";
    const toolkit = memoryToolkit({ "a.json": prayerFileText(theirs) });
    const mine = structuredClone(old);
    mine.variants[0]!.title = "Mine";

    const result = await renameKindAcrossLibrary(
      toolkit.api,
      emptyCatalog(),
      { from: "refrain", to: "chorus", affectedPaths: ["a.json"], affectedTemplates: [] },
      { drafts: { "a.json": { prayer: mine, saved: old, diskText: prayerFileText(old), errors: [], visibleVariants: [], dirty: true } } },
    );
    expect(result.drafts["a.json"]!.diskConflict).toBe("changed");
  });
});
