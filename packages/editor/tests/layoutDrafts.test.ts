import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_LAYOUT_FILE, layoutFileText } from "@orthodox-prayer-toolkit/core";
import { memoryToolkit } from "./memoryToolkit";

// Written by hand: not the way the app writes it, so loading alone must not count as an edit.
const LAYOUT = JSON.stringify({
  formatVersion: EMPTY_LAYOUT_FILE.formatVersion,
  editions: [{ id: "main", name: "Main", page: { format: "A6" } }],
});

describe("print layouts are saved with their Prayer", () => {
  beforeEach(() => vi.resetModules());

  async function setup(initial: Record<string, string>) {
    const toolkit = memoryToolkit(initial);
    vi.doMock("../src/host", () => ({ getToolkitApi: () => toolkit.api, isBrowserDev: () => true }));
    vi.doMock("../src/appCommands", () => ({ notifyUncommittedChange: () => undefined }));
    const drafts = await import("../src/layoutDrafts");
    return { ...toolkit, drafts };
  }

  it("keeps edits unsaved until Save", async () => {
    const { files, drafts } = await setup({ "p.layout.json": LAYOUT });
    await drafts.loadLayout("/lib", "p.json");
    expect(drafts.hasDirtyLayouts()).toBe(false);
    expect(LAYOUT).not.toBe(layoutFileText(drafts.getLayoutDraft("/lib", "p.json")!.file));
    drafts.changeLayoutFile("/lib", "p.json", (f) => ({ ...f, editions: [{ ...f.editions[0]!, page: { format: "A5" } }] }));
    expect(drafts.dirtyLayoutPaths("/lib")).toEqual(["p.json"]);
    expect(files["p.layout.json"]).toBe(LAYOUT);
    await drafts.saveLayout("/lib", "p.json");
    expect(files["p.layout.json"]).toContain('"A5"');
    expect(drafts.hasDirtyLayouts()).toBe(false);
  });

  it("discards back to the file, and a reload keeps unsaved edits", async () => {
    const { files, drafts } = await setup({ "p.layout.json": LAYOUT });
    await drafts.loadLayout("/lib", "p.json");
    drafts.changeLayoutFile("/lib", "p.json", (f) => ({ ...f, editions: [] }));
    await drafts.loadLayout("/lib", "p.json");
    expect(drafts.hasDirtyLayouts()).toBe(true);
    await drafts.discardLayouts();
    expect(drafts.hasDirtyLayouts()).toBe(false);
    expect(drafts.getLayoutDraft("/lib", "p.json")?.file.editions[0]?.page).toEqual({ format: "A6" });
    expect(files["p.layout.json"]).toBe(LAYOUT);
  });

  it("removes the file when the layout sets nothing any more", async () => {
    const { files, drafts } = await setup({ "p.layout.json": LAYOUT });
    await drafts.loadLayout("/lib", "p.json");
    drafts.changeLayoutFile("/lib", "p.json", (f) => ({ ...f, editions: [] }));
    await drafts.saveLayout("/lib", "p.json");
    expect("p.layout.json" in files).toBe(false);
  });

  it("keeps what this version cannot read", async () => {
    const newer = JSON.stringify({
      formatVersion: EMPTY_LAYOUT_FILE.formatVersion,
      later: 1,
      editions: [{
        id: "main",
        name: "Main",
        ribbon: { silk: true },
        page: { format: "A6", bleedShape: "round" },
        kinds: { prayer: { glow: 2 } },
        inserts: [{ id: "a", type: "hologram", after: null }, { id: "b", type: "pageBreak", after: null, tilt: 3 }],
      }],
    });
    const { files, drafts } = await setup({ "p.layout.json": newer });
    await drafts.loadLayout("/lib", "p.json");
    drafts.changeLayoutFile("/lib", "p.json", (f) => ({ ...f, editions: [{ ...f.editions[0]!, page: { format: "A5" } }] }));
    await drafts.saveLayout("/lib", "p.json");
    const saved = JSON.parse(files["p.layout.json"]!);
    expect(saved.later).toBe(1);
    expect(saved.editions[0].ribbon).toEqual({ silk: true });
    expect(saved.editions[0].page).toEqual({ format: "A5", bleedShape: "round" });
    expect(saved.editions[0].kinds).toEqual({ prayer: { glow: 2 } });
    expect(saved.editions[0].inserts).toEqual([{ id: "b", type: "pageBreak", after: null, tilt: 3 }, { id: "a", type: "hologram", after: null }]);
    expect(drafts.hasDirtyLayouts()).toBe(false);

    // Nothing left that this version set: the file stays for the rest.
    drafts.changeLayoutFile("/lib", "p.json", (f) => ({ ...f, editions: [{ id: "main", name: "Main" }] }));
    await drafts.saveLayout("/lib", "p.json");
    expect(JSON.parse(files["p.layout.json"]!).editions[0].page).toEqual({ bleedShape: "round" });
    expect(drafts.hasDirtyLayouts()).toBe(false);
  });

  it("writes nothing for a deleted Prayer", async () => {
    const { api, files, drafts } = await setup({ "p.json": "{}", "p.layout.json": LAYOUT });
    const { deletePrayer } = await import("../src/session/operations");
    const { emptySessionState } = await import("../src/session");
    await drafts.loadLayout("/lib", "p.json");
    drafts.changeLayoutFile("/lib", "p.json", (f) => ({ ...f, editions: [{ ...f.editions[0]!, page: { format: "A5" } }] }));
    const state = { ...emptySessionState(), catalog: { root: "/lib", entries: [] } as never };
    await deletePrayer(state, api, { path: "p.json", id: "p" } as never);
    expect(drafts.hasDirtyLayouts()).toBe(false);
    expect(drafts.dirtyLayouts()).toEqual([]);
    expect(Object.keys(files)).toEqual([]);
  });
});

it("serializes an immutable layout once across dirty checks", async () => {
  const { parseLayout, layoutText } = await import("../src/layoutDrafts");
  const file = parseLayout(LAYOUT).file;
  const stringify = vi.spyOn(JSON, "stringify");
  try {
    layoutText(file);
    layoutText(file);
    expect(stringify).not.toHaveBeenCalled();
  } finally {
    stringify.mockRestore();
  }
});
