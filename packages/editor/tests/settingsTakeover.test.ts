import { describe, expect, it } from "vitest";
import { planTakeover, TRUSTED_LIBRARIES_KEY } from "../src/settingsTakeover";

const RECENT = "orthodox-prayer-toolkit.recent-libraries";
const empty = () => null;

describe("Libraries taken over from the old app", () => {
  it("become the trusted and recent ones, newest first", () => {
    const plan = Object.fromEntries(planTakeover(empty, '["/lib", 3, "/other"]', 100)!);
    expect(plan[TRUSTED_LIBRARIES_KEY]).toBe('["/lib","/other"]');
    expect(JSON.parse(plan[RECENT]!)).toEqual([
      { path: "/lib", lastOpened: 100 },
      { path: "/other", lastOpened: 99 },
    ]);
  });

  it("does nothing once this app has settings of its own", () => {
    for (const key of [RECENT, TRUSTED_LIBRARIES_KEY, "orthodox-prayer-toolkit.appearance-prefs"]) {
      expect(planTakeover((k) => (k === key ? "[]" : null), '["/lib"]', 100)).toBeNull();
    }
  });

  it("ignores a missing, damaged or empty list", () => {
    for (const text of [null, "", "{", '{"a":1}', "[]"]) expect(planTakeover(empty, text, 100)).toBeNull();
  });
});
