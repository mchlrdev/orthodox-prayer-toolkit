import { describe, expect, it } from "vitest";
import { buildSettingsExport, planTakeover, TRUSTED_LIBRARIES_KEY } from "../src/settingsTakeover";

const RECENT = "orthodox-prayer-toolkit.recent-libraries";
const APPEARANCE = "orthodox-prayer-toolkit.appearance-prefs";
const AGENT = "orthodox-prayer-toolkit.agent-access";

const old = {
  [RECENT]: '[{"path":"/lib"}]',
  [APPEARANCE]: '{"scheme":"dark"}',
  [AGENT]: "on",
  "opt.printPane.closed": "[]",
};
const exported = buildSettingsExport(old, ["/lib", "/other"], "0.5.0");
const empty = () => null;

describe("settings taken over from the old app", () => {
  it("brings the settings and trusted Libraries, not agent access", () => {
    const plan = planTakeover(empty, exported, null);
    expect(Object.fromEntries(plan!.entries)).toEqual({
      [RECENT]: old[RECENT],
      [APPEARANCE]: old[APPEARANCE],
      [TRUSTED_LIBRARIES_KEY]: '["/lib","/other"]',
    });
    expect(plan!.agentAccessWasOn).toBe(true);
  });

  it("does nothing once this app has settings of its own", () => {
    for (const key of [RECENT, APPEARANCE, TRUSTED_LIBRARIES_KEY]) {
      expect(planTakeover((k) => (k === key ? "[]" : null), exported, null)).toBeNull();
    }
  });

  it("keeps a value this app already wrote", () => {
    const get = (k: string) => (k === "orthodox-prayer-toolkit.whats-new" ? "mine" : null);
    const theirs = buildSettingsExport({ ...old, "orthodox-prayer-toolkit.whats-new": "theirs" }, [], "0.5.0");
    expect(planTakeover(get, theirs, null)!.entries.map(([k]) => k)).not.toContain("orthodox-prayer-toolkit.whats-new");
  });

  it("falls back to the old trusted-libraries.json when there is no export", () => {
    const plan = planTakeover(empty, null, '["/lib", 3]');
    expect(plan!.entries).toEqual([[TRUSTED_LIBRARIES_KEY, '["/lib"]']]);
    expect(plan!.agentAccessWasOn).toBe(false);
  });

  it("ignores damaged, foreign and newer files", () => {
    for (const text of ["", "{", "[1]", '{"format":2,"settings":{},"trustedLibraries":[]}']) {
      expect(planTakeover(empty, text, null)).toBeNull();
    }
    const sneaky = JSON.stringify({ format: 1, settings: { "something.else": "x", [RECENT]: 4 }, trustedLibraries: "no" });
    expect(planTakeover(empty, sneaky, null)).toBeNull();
  });
});
