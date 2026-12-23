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
    vi.doMock("../src/api", () => ({ getToolkitApi: () => toolkit.api, isBrowserDev: () => true }));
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
    drafts.discardLayouts();
    expect(drafts.hasDirtyLayouts()).toBe(false);
    expect(drafts.getLayoutDraft("/lib", "p.json")?.file.editions[0]?.page).toEqual({ format: "A6" });
    expect(files["p.layout.json"]).toBe(LAYOUT);
  });

  it("removes the file when the layout sets nothing any more", async () => {
    const { files, drafts } = await setup({ "p.layout.json": LAYOUT });
    await drafts.loadLayout("/lib", "p.json");
    drafts.changeLayoutFile("/lib", "p.json", (f) => ({ ...f, editions: [] }));
    await drafts.saveAllLayouts();
    expect("p.layout.json" in files).toBe(false);
  });
});
