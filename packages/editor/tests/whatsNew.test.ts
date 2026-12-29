import { describe, expect, it } from "vitest";
import {
  noteGroups,
  notesForRunning,
  notesMarkdown,
  openVersions,
  shouldShowWhatsNew,
  unseenNotes,
} from "../src/releaseNotes";
import {
  loadLastSeenWhatsNew,
  saveLastSeenWhatsNew,
  WHATS_NEW_STORAGE_KEY,
} from "../src/whatsNewPrefs";
import { memoryLocalStorage } from "./memoryLocalStorage";

const HISTORY = [
  { version: "0.3.5", items: ["Kind templates"] },
  { version: "0.3.4", items: [] },
  { version: "0.3.1", items: ["Commit Block edits on idle"] },
];
const versions = (notes: { version: string }[]) => notes.map((e) => e.version);

describe("What's new", () => {
  it("lists notes up to the running version, newest first, without empty rows", () => {
    expect(versions(notesForRunning(HISTORY, "0.3.5"))).toEqual(["0.3.5", "0.3.1"]);
    expect(versions(notesForRunning(HISTORY, "0.3.4"))).toEqual(["0.3.1"]);
  });

  it("unseen notes are those after the last seen version", () => {
    expect(versions(unseenNotes(HISTORY, "0.3.1", "0.3.5"))).toEqual(["0.3.5"]);
    expect(versions(unseenNotes(HISTORY, null, "0.3.5"))).toEqual(["0.3.5", "0.3.1"]);
  });

  it.each([
    [null, "0.3.4", true],
    ["0.3.1", "0.3.5", true],
    ["0.3.5", "0.3.5", false],
    ["0.3.1", "0.3.4", false], // only an empty row is new
    [null, "", false],
  ] as const)("lastSeen %s, running %s → opens: %s", (lastSeen, runningVersion, open) => {
    expect(shouldShowWhatsNew({ lastSeen, runningVersion, notes: HISTORY })).toBe(open);
  });

  it("groups a release as New, Better, Fixed and leaves empty groups out", () => {
    expect(noteGroups({ version: "1.0.0", fixed: ["C"], new: ["A"], better: [] })).toEqual([
      { heading: "New", items: ["A"] },
      { heading: "Fixed", items: ["C"] },
    ]);
    expect(noteGroups({ version: "0.3.1", items: ["Old"] })).toEqual([{ heading: null, items: ["Old"] }]);
    expect(versions(notesForRunning([{ version: "1.0.0", new: ["A"] }, { version: "0.9.0", better: [] }], "1.0.0"))).toEqual([
      "1.0.0",
    ]);
  });

  it.each([
    ["0.3.1", ["0.3.5"]],
    ["0.3.0", ["0.3.5", "0.3.1"]],
    [null, ["0.3.5"]], // who has seen nothing gets the newest, not the whole history
    ["0.3.5", ["0.3.5"]],
  ] as const)("lastSeen %s opens %j", (lastSeen, open) => {
    expect(openVersions(HISTORY, lastSeen, "0.3.5")).toEqual(open);
  });

  it("writes the update's notes with the same headings", () => {
    expect(notesMarkdown({ version: "1.0.0", new: ["A"], fixed: ["B", "C"] })).toBe("New\n- A\n\nFixed\n- B\n- C\n");
    expect(notesMarkdown({ version: "0.3.1", items: ["Old"] })).toBe("- Old\n");
    expect(notesMarkdown({ version: "0.4.0", items: [] })).toBe("");
  });

  it("remembers the last seen version and survives a corrupt store", () => {
    memoryLocalStorage();
    expect(loadLastSeenWhatsNew()).toBeNull();
    saveLastSeenWhatsNew("0.4.0");
    expect(loadLastSeenWhatsNew()).toBe("0.4.0");
    localStorage.setItem(WHATS_NEW_STORAGE_KEY, "{not-json");
    expect(loadLastSeenWhatsNew()).toBeNull();
  });
});
