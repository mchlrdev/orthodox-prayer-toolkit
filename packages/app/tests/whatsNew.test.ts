import { describe, expect, it } from "vitest";
import {
  notesForRunning,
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

  it("remembers the last seen version and survives a corrupt store", () => {
    memoryLocalStorage();
    expect(loadLastSeenWhatsNew()).toBeNull();
    saveLastSeenWhatsNew("0.4.0");
    expect(loadLastSeenWhatsNew()).toBe("0.4.0");
    localStorage.setItem(WHATS_NEW_STORAGE_KEY, "{not-json");
    expect(loadLastSeenWhatsNew()).toBeNull();
  });
});
