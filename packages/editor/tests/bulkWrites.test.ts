import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrayerToolkitApi } from "../src/host";
import { memoryToolkit } from "./memoryToolkit";
import { emptyCatalog } from "./helpers";

const text = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const prayer = (id: string, kind: string, title = id) =>
  text({
    id,
    type: "prayer",
    tone: null,
    kinds: [{ id: kind }],
    variants: [{ lang: "de", variant: "standard", title, license: "unknown", source: "t" }],
    structure: [{ id: "b1", kind, translations: [] }],
    meta: {},
  });

const layout = (kind: string, font = "Serif") =>
  text({ formatVersion: 1, editions: [{ id: "main", name: "Main", kinds: { [kind]: { fonts: { de: font } } } }] });

let toolkit: ReturnType<typeof memoryToolkit>;
let drafts: typeof import("../src/layoutDrafts");
let rename: typeof import("../src/session/renameKindLibrary");
let session: typeof import("../src/session");

beforeEach(async () => {
  vi.resetModules();
  toolkit = memoryToolkit({});
  vi.doMock("../src/host", () => ({ getToolkitApi: () => toolkit.api as PrayerToolkitApi }));
  vi.doMock("../src/appCommands", () => ({ notifyUncommittedChange: () => undefined }));
  drafts = await import("../src/layoutDrafts");
  rename = await import("../src/session/renameKindLibrary");
  session = await import("../src/session");
});

/** Another program writes `path` just before the app does. */
function changedOutside(path: string, outside: string) {
  const { writeText, replaceText } = toolkit.api;
  const change = (to: string) => {
    if (to === path) toolkit.files[path] = outside;
  };
  toolkit.api.writeText = async (root, to, content) => {
    change(to);
    await writeText(root, to, content);
  };
  toolkit.api.replaceText = async (root, to, expected, content) => {
    change(to);
    return replaceText(root, to, expected, content);
  };
}

const renameRefrain = () =>
  rename.renameKindAcrossLibrary(
    toolkit.api,
    emptyCatalog(),
    { from: "refrain", to: "chorus", affectedPaths: ["a.json"], affectedTemplates: [] },
    { drafts: {} },
  );

describe("bulk writes compare with what was read", () => {
  it("Kind rename leaves a Prayer changed meanwhile and names it", async () => {
    toolkit.files["a.json"] = prayer("a", "refrain");
    changedOutside("a.json", prayer("a", "refrain", "Theirs"));

    const result = await renameRefrain();

    expect(toolkit.files["a.json"]).toBe(prayer("a", "refrain", "Theirs"));
    expect(result.written).toEqual([]);
    expect(result.skipped).toEqual([{ path: "a.json", reason: "changed outside the app" }]);
  });

  it("Kind rename keeps what this version cannot read of a print layout", async () => {
    toolkit.files["a.json"] = prayer("a", "refrain");
    toolkit.files["a.layout.json"] = text({
      formatVersion: 1,
      editions: [{ id: "main", name: "Main", ribbon: 1, kinds: { refrain: { glow: 2, fonts: { de: "A" } } } }],
    });
    await renameRefrain();
    const saved = JSON.parse(toolkit.files["a.layout.json"]!).editions[0];
    expect(saved.ribbon).toBe(1);
    expect(saved.kinds).toEqual({ chorus: { glow: 2, fonts: { de: "A" } } });
  });

  it("Kind rename leaves a print layout changed meanwhile and names it", async () => {
    toolkit.files["a.json"] = prayer("a", "refrain");
    toolkit.files["a.layout.json"] = layout("refrain");
    changedOutside("a.layout.json", layout("refrain", "Theirs"));

    const result = await renameRefrain();

    expect(toolkit.files["a.layout.json"]).toBe(layout("refrain", "Theirs"));
    expect(result.skipped).toEqual([{ path: "a.layout.json", reason: "changed outside the app" }]);
  });

  it("migration leaves a Prayer changed meanwhile and reports it", async () => {
    const legacy = (kind: string, title: string) => {
      const value = JSON.parse(prayer("a", kind, title));
      delete value.kinds;
      return text(value);
    };
    toolkit.files["a.json"] = legacy("refrain", "a");
    const catalog = await import("../src/catalog");
    const found = await catalog.collectCatalog(catalog.scanLibraryCatalog("/lib", toolkit.api));
    const state = session.applyCatalogChunk(session.emptySessionState(), found, { replace: true }).state;
    changedOutside("a.json", legacy("refrain", "Theirs"));

    const { report } = await session.migrateLibrary(state, toolkit.api);

    expect(toolkit.files["a.json"]).toBe(legacy("refrain", "Theirs"));
    expect(report!.written).toEqual([]);
    expect(report!.failed).toEqual([{ path: "a.json", reason: "Changed outside the app." }]);
  });
});

describe("Kind rename with a print layout open", () => {
  const open = async () => {
    toolkit.files["a.json"] = prayer("a", "refrain");
    toolkit.files["a.layout.json"] = layout("refrain");
    await drafts.loadLayout("/lib", "a.json");
  };
  const editName = () =>
    drafts.changeLayoutFile("/lib", "a.json", (file) => ({ ...file, editions: [{ ...file.editions[0]!, name: "Mine" }] }));

  it("renames the open layout too, keeping its edits", async () => {
    await open();
    editName();

    await renameRefrain();
    await drafts.saveLayout("/lib", "a.json");

    const saved = JSON.parse(toolkit.files["a.layout.json"]!).editions[0];
    expect(saved.name).toBe("Mine");
    expect(Object.keys(saved.kinds)).toEqual(["chorus"]);
  });

  it("leaves a saved layout clean", async () => {
    await open();
    await renameRefrain();
    expect(drafts.hasDirtyLayouts()).toBe(false);
    expect(drafts.getLayoutDraft("/lib", "a.json")!.savedText).toBe(toolkit.files["a.layout.json"]);
  });
});

describe("print layout changed outside", () => {
  const conflicted = async () => {
    toolkit.files["a.layout.json"] = layout("refrain");
    await drafts.loadLayout("/lib", "a.json");
    drafts.changeLayoutFile("/lib", "a.json", (file) => ({ ...file, editions: [{ ...file.editions[0]!, name: "Mine" }] }));
    toolkit.files["a.layout.json"] = layout("refrain", "Theirs");
    await expect(drafts.saveLayout("/lib", "a.json")).rejects.toThrow("print layout changed outside");
  };

  it("is never overwritten by saving again, only after keeping one's own", async () => {
    await conflicted();
    await expect(drafts.saveLayout("/lib", "a.json")).rejects.toThrow("print layout changed outside");
    expect(drafts.getLayoutDraft("/lib", "a.json")?.conflict).toBe(true);
    expect(toolkit.files["a.layout.json"]).toBe(layout("refrain", "Theirs"));

    await drafts.keepLayout("/lib", "a.json");
    await drafts.saveLayout("/lib", "a.json");
    expect(toolkit.files["a.layout.json"]).toContain("Mine");
  });

  it("can be loaded from disk instead", async () => {
    await conflicted();
    await drafts.reloadLayout("/lib", "a.json");
    expect(drafts.hasDirtyLayouts()).toBe(false);
    expect(drafts.getLayoutDraft("/lib", "a.json")!.conflict).toBeFalsy();
    expect(JSON.stringify(drafts.getLayoutDraft("/lib", "a.json")!.file)).toContain("Theirs");
  });
});
