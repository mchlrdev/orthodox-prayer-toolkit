import { describe, expect, it } from "vitest";
import { changeLines, changeReceipt, changeSummary } from "../src/builtInModel/changeLines";

describe("what an answer changed", () => {
  it("counts blocks by name, so a count is not read as a block's number", () => {
    const changes = [
      { block: "b1", what: "speaker", from: null, to: "people" },
      { block: "b2", what: "speaker", from: null, to: "people" },
      { block: "b3", what: "excluded" },
    ] as const;
    expect(changeSummary(changes, () => "Volk")).toBe("1 block left out, 2 blocks: Volk");
    expect(changeSummary([{ block: "b1", what: "kind", from: "verse", to: "heading" }])).toBe("1 block: Heading");
    expect(changeLines(changes, () => "Volk")[0]).toEqual({ block: "b1", text: "Speaker: Volk" });
  });

  it("names the one Block it changed", () => {
    const left = [{ block: "b2", what: "excluded" as const }];
    expect(changeReceipt(left, String, () => "2")).toBe("Left out block 2");
    expect(changeReceipt([{ block: "b1", what: "kind", from: "verse", to: "heading" }], String, () => "1")).toBe("Block 1: Kind: Heading");
    expect(changeReceipt([...left, { block: "b3", what: "excluded" }], String, () => "2")).toBeNull();
  });
});
