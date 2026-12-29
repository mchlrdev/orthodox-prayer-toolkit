import { describe, expect, it } from "vitest";
import { collectCatalog, scanLibraryCatalog } from "../src/catalog";
import type { PrayerToolkitApi } from "../src/host";
import { deletePrayer, emptySessionState, patchLibraryManifest, persistLibraryStyles, saveLibraryManifest } from "../src/session/operations";
import { createKindTemplate, deleteKindTemplate, saveKindTemplates } from "../src/session/templateOps";
import { memoryToolkit } from "./memoryToolkit";

const PRAYER = JSON.stringify({
  id: "a",
  type: "prayer",
  variants: [{ lang: "de", variant: "standard", title: "A", license: "x", source: "x" }],
  structure: [{ id: "b1", kind: "verse", translations: [] }],
});

async function opened(files: Record<string, string>, trash?: "trashed" | "no-trash") {
  const memory = memoryToolkit(files);
  const bin: Record<string, string> = {};
  const api: PrayerToolkitApi = trash
    ? {
        ...memory.api,
        trashText: async (_root, path, expected) => {
          if (memory.files[path] !== expected) return "changed";
          if (trash === "no-trash") return trash;
          bin[path] = memory.files[path]!;
          delete memory.files[path];
          return trash;
        },
      }
    : memory.api;
  const catalog = await collectCatalog(scanLibraryCatalog("/lib", api));
  const state = { ...emptySessionState(), catalog };
  return { api, state, files: memory.files, bin, entry: catalog.entries[0]! };
}

describe("deleting with a Trash", () => {
  it("moves the Prayer and its print layout there", async () => {
    const lib = await opened({ "a.json": PRAYER, "a.layout.json": "{}" }, "trashed");
    const result = await deletePrayer(lib.state, lib.api, lib.entry);
    expect(Object.keys(lib.bin).sort()).toEqual(["a.json", "a.layout.json"]);
    expect(result.state.catalog!.entries).toEqual([]);
    expect(result.notices[0]!.title).toBe("Moved to Trash");
  });

  it("keeps a file that changed since it was read", async () => {
    const lib = await opened({ "a.json": PRAYER }, "trashed");
    const draft = { prayer: JSON.parse(PRAYER), errors: [], visibleVariants: [], dirty: false, diskText: "as read before" };
    const result = await deletePrayer({ ...lib.state, drafts: { "a.json": draft } }, lib.api, lib.entry);
    expect(lib.files["a.json"]).toBe(PRAYER);
    expect(result.notices[0]!.title).toBe("Not deleted");
  });

  it("asks again on a disk without one, then removes for good", async () => {
    const lib = await opened({ "a.json": PRAYER }, "no-trash");
    const first = await deletePrayer(lib.state, lib.api, lib.entry);
    expect(first.state.deleteForGood).toBe(true);
    expect(first.state.pendingDelete?.path).toBe("a.json");
    expect(lib.files["a.json"]).toBe(PRAYER);
    const second = await deletePrayer(first.state, lib.api, lib.entry, { forGood: true });
    expect(lib.files["a.json"]).toBeUndefined();
    expect(second.notices[0]!.title).toBe("Deleted");
  });

  it("removes the file with a host that has no Trash", async () => {
    const lib = await opened({ "a.json": PRAYER });
    delete lib.api.trashText;
    await deletePrayer(lib.state, lib.api, lib.entry);
    expect(lib.files["a.json"]).toBeUndefined();
  });
});

describe("saving kind styles and templates", () => {
  const STYLES = ".orthodox-prayer-toolkit/styles.json";
  const TEMPLATES = ".orthodox-prayer-toolkit/templates.json";
  const hymns = { id: "hymns", label: "Hymns", kinds: [{ id: "refrain" }] };

  it("does not write over a styles.json changed since it was read", async () => {
    const lib = await opened({ "a.json": PRAYER, [STYLES]: '{"verse":{"color":"#111111"}}' });
    lib.files[STYLES] = '{"verse":{"color":"#222222"},"heading":{"color":"#333333"}}';
    const theirs = lib.files[STYLES];
    const result = await persistLibraryStyles(lib.state, lib.api, { verse: { ...lib.state.catalog.libraryStyles.verse!, color: "#444444" } });
    expect(lib.files[STYLES]).toBe(theirs);
    expect(result.notices.map((n) => n.message)).toEqual(["The kind styles file was changed outside the app. Try again."]);
    // Read anew, so that the next press is over what is there.
    const again = await persistLibraryStyles(result.state, lib.api, result.state.catalog!.libraryStyles);
    expect(again.notices).toEqual([]);
  });

  it("does not write over a templates.json changed since it was read", async () => {
    const lib = await opened({ "a.json": PRAYER, [TEMPLATES]: JSON.stringify({ templates: [hymns] }) });
    const theirs = JSON.stringify({ templates: [{ ...hymns, label: "Theirs" }] });
    lib.files[TEMPLATES] = theirs;
    const result = await saveKindTemplates(lib.state, lib.api, []);
    expect(lib.files[TEMPLATES]).toBe(theirs);
    expect(result.notices.map((n) => n.message)).toEqual(["The templates file was changed outside the app. Try again."]);
    expect(result.state.catalog!.templates.map((t) => t.label)).toEqual(["Theirs"]);
  });

  it("says that a refused template was not made, and keeps a refused delete's stamp", async () => {
    const lib = await opened({ "a.json": PRAYER, [TEMPLATES]: JSON.stringify({ templates: [hymns] }) });
    lib.files[TEMPLATES] = JSON.stringify({ templates: [{ ...hymns, label: "Theirs" }] });
    const made = await createKindTemplate(lib.state, lib.api, { label: "Mine" });
    expect(made.templateId).toBeNull();
    const stamped = { ...lib.state, createTemplateId: "hymns" };
    const gone = await deleteKindTemplate(stamped, lib.api, "hymns");
    expect(gone.state.createTemplateId).toBe("hymns");
  });

  it("writes files that are not there yet", async () => {
    const lib = await opened({ "a.json": PRAYER });
    const styled = await persistLibraryStyles(lib.state, lib.api, { verse: { color: "#111111" } });
    const saved = await saveKindTemplates(styled.state, lib.api, [hymns]);
    expect([...styled.notices, ...saved.notices]).toEqual([]);
    expect(Object.keys(lib.files)).toEqual(expect.arrayContaining([STYLES, TEMPLATES]));
  });
});

describe("saving one field of the Library", () => {
  it("changes only that field of manifest.json as it is on disk", async () => {
    const lib = await opened({ "a.json": PRAYER, "manifest.json": '{"description":"Old"}' });
    lib.files["manifest.json"] = '{"description":"Old","stylePrefixStem":"opt"}';
    const result = await patchLibraryManifest(lib.state, lib.api, { description: "New" });
    expect(JSON.parse(lib.files["manifest.json"]!)).toEqual({ description: "New", stylePrefixStem: "opt" });
    expect(result.state.catalog!.manifest?.description).toBe("New");
    expect(result.notices).toEqual([]);
  });

  it("takes an emptied field out and writes a missing manifest", async () => {
    const lib = await opened({ "a.json": PRAYER });
    await patchLibraryManifest(lib.state, lib.api, { description: "New" });
    await patchLibraryManifest(lib.state, lib.api, { description: "" });
    expect(JSON.parse(lib.files["manifest.json"]!)).toEqual({});
  });

  it("leaves a Prayer called manifest.json alone", async () => {
    const theirs = JSON.stringify({ ...JSON.parse(PRAYER), id: "manifest", description: "mine" });
    const lib = await opened({ "a.json": PRAYER, "manifest.json": theirs });
    expect(lib.state.catalog.manifest).toBeNull();
    for (const write of [patchLibraryManifest(lib.state, lib.api, { description: "New" }), saveLibraryManifest(lib.state, lib.api, { description: "New" })]) {
      const result = await write;
      expect(result.notices[0]?.message).toBe("manifest.json is not a Library’s. Rename or move it first.");
    }
    expect(lib.files["manifest.json"]).toBe(theirs);
  });

  it("leaves a damaged manifest alone", async () => {
    const lib = await opened({ "a.json": PRAYER });
    lib.files["manifest.json"] = "{ not";
    const result = await patchLibraryManifest(lib.state, lib.api, { description: "New" });
    expect(lib.files["manifest.json"]).toBe("{ not");
    expect(result.notices[0]!.title).toBe("Could not save library settings");
  });
});

it.each(["Prayer", "layout", "new layout"])("keeps both files when %s changes before permanent deletion", async change => {
  const lib = await opened({ "a.json": PRAYER, ...(change === "new layout" ? {} : { "a.layout.json": "{}" }) }, "no-trash");
  const first = await deletePrayer(lib.state, lib.api, lib.entry);
  lib.files[change === "Prayer" ? "a.json" : "a.layout.json"] = "changed";
  const before = { ...lib.files };
  const second = await deletePrayer(first.state, lib.api, lib.entry, { forGood: true });
  expect(lib.files).toEqual(before);
  expect(second.notices[0]?.message).toContain("changed outside the app");
});
