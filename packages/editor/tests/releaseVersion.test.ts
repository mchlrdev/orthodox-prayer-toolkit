import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script of the repository
import { nextVersion, noteVersions, stampNotes } from "../../../scripts/version.mjs";
import { newestNotesVersion, notesForRunning, shouldShowWhatsNew } from "../src/releaseNotes";
import { notesHeading, versionLabel } from "../src/versionLabel";

describe("versions by date", () => {
  it("YEAR.MMDD.BUILD without leading zeros, one build up for each tag of the day", () => {
    expect(nextVersion(new Date(2026, 11, 29), ["0.4.2"])).toBe("2026.1229.1");
    expect(nextVersion(new Date(2026, 11, 29), ["0.4.2", "2026.1229.1", "2026.1229.2"])).toBe("2026.1229.3");
    expect(nextVersion(new Date(2027, 0, 5), ["2026.1229.9"])).toBe("2027.105.1");
  });

  it("the release stamps the next row, or adds an empty one", () => {
    const src = 'export const RELEASE_NOTES: E[] = [\n  {\n    // Next release.\n    version: "next",\n    items: ["A"],\n  },\n];\n';
    expect(stampNotes(src, "2026.1229.1")).toBe(src.replace('"next"', '"2026.1229.1"'));
    const none = src.replace('"next"', '"0.4.2"');
    expect(stampNotes(none, "2026.1229.1")).toContain('[\n  {\n    version: "2026.1229.1",\n    items: [],\n  },\n  {');
  });

  it("the release reads every row's version, grouped or flat", () => {
    const src =
      'export type E = { version: string };\nexport const RELEASE_NOTES: E[] = [\n  {\n    version: "next",\n    new: ["A [1]"],\n    fixed: ["B"],\n  },\n  { version: "0.4.2", items: [] },\n];\n';
    expect(noteVersions(src)).toEqual(["next", "0.4.2"]);
    expect(noteVersions("nothing")).toEqual([]);
  });

  it("is shown as the date, old versions as they were", () => {
    expect(versionLabel("2026.1229.1")).toBe("29.12.2026");
    expect(versionLabel("2027.105.2")).toBe("05.01.2027 (2)");
    expect(versionLabel("0.4.2")).toBe("0.4.2");
    expect(notesHeading("2026.1229.1")).toBe("29.12.2026");
    expect(notesHeading("0.4.2")).toBe("v0.4.2");
  });

  it("is newer than 0.x, and the next row is not shown", () => {
    const notes = [
      { version: "next", items: ["Unreleased"] },
      { version: "2026.1229.1", items: ["B"] },
      { version: "0.4.2", items: ["A"] },
    ];
    expect(notesForRunning(notes, "2026.1229.1").map((n) => n.version)).toEqual(["2026.1229.1", "0.4.2"]);
    expect(shouldShowWhatsNew({ lastSeen: "0.4.2", runningVersion: "2026.1229.1", notes })).toBe(true);
    expect(newestNotesVersion(notes)).toBe("2026.1229.1");
  });
});
