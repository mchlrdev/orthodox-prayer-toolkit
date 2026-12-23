import { describe, expect, it } from "vitest";
import {
  armTransientSkipBlurCommit,
  editableBlurDecision,
} from "../src/editableBlur";

describe("editable blur", () => {
  it.each([
    [true, true, true, "ignore-toolbar"],
    [false, true, true, "skip-commit"],
    [false, false, false, "keep-dom"],
    [false, false, true, "commit"],
  ] as const)(
    "toolbar %s, skip %s, dirty %s → %s",
    (relatedIsNoteToolbar, skipBlurCommit, dirty, decision) => {
      expect(editableBlurDecision({ relatedIsNoteToolbar, skipBlurCommit, dirty })).toBe(decision);
    },
  );

  it("a transient skip ends with this turn, so later edits still commit", async () => {
    const skipRef = { current: false };
    armTransientSkipBlurCommit(skipRef);
    expect(skipRef.current).toBe(true);
    await Promise.resolve();
    expect(skipRef.current).toBe(false);
  });
});
