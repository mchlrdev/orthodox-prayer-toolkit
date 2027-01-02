import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import type { LibraryCatalog } from "../src/catalog";
import {
  applyDraftEdit,
  validationFor,
} from "../src/session/draftEdit";
import { persistPrayer } from "../src/session/persistPrayer";
import { plainError } from "../src/session/plainError";
import {
  deletePrayer,
  editDraft,
  emptySessionState,
  mergeOpResult,
  openPrayer,
  sidebarEntries,
} from "../src/session/operations";
import { saveSelected } from "../src/session/savePrayers";
import { loadExportPrefs, saveExportPrefs } from "../src/exportPrefs";
import type { PrayerToolkitApi } from "../src/host";
import { catalogOf, samplePrayer, stubApi } from "./helpers";
import { memoryLocalStorage } from "./memoryLocalStorage";

function stateWithCatalog(catalog: LibraryCatalog) {
  return { ...emptySessionState(), catalog };
}

describe("applyDraftEdit", () => {
  it("keeps valid prayers with reconciled columns", () => {
    const prayer = samplePrayer();
    const session = applyDraftEdit(prayer, [
      { lang: "de", variant: "standard" },
    ]);
    expect(session.errors).toEqual([]);
    expect(session.dirty).toBe(true);
    expect(session.visibleVariants).toEqual([
      { lang: "de", variant: "standard" },
    ]);
    expect(session.prayer.id).toBe("morning");
  });

  it("preserves previous errors until validate runs", () => {
    const prayer = samplePrayer();
    prayer.id = "";
    const session = applyDraftEdit(
      prayer,
      [{ lang: "de", variant: "standard" }],
      [{ path: "/id", message: "stale" }],
    );
    expect(session.errors).toEqual([{ path: "/id", message: "stale" }]);
    expect(session.dirty).toBe(true);
  });
});

describe("validationFor", () => {
  it("returns speaker warnings without errors", () => {
    const prayer = samplePrayer();
    prayer.formatVersion = 2;
    prayer.structure[0] = { ...prayer.structure[0]!, speaker: "starets" };
    const { errors, warnings } = validationFor(prayer);
    expect(errors).toEqual([]);
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings[0]!.code).toBe("speaker-name-missing");
    expect(warnings[0]!.message).toContain("\u201cStarets\u201d");
  });

  it("applyDraftEdit keeps previous warnings until validate runs", () => {
    const w = [{ path: "/x", message: "m", code: "speaker-name-missing" }];
    const d = applyDraftEdit(samplePrayer(), [], [], w);
    expect(d.warnings).toEqual(w);
  });
});

/** A disk on which only `path` exists and holds "old", the text the draft came from. */
const holding = (path: string) => ({
  exists: async (_root: string, p: string) => p === path,
  readText: async () => "old",
});

describe("persistPrayer", () => {
  it("writes no empty title, and says which one with the Prayer's name", async () => {
    const writeText = vi.fn(async () => undefined);
    const api = stubApi({ writeText, ...holding("morning.json") });
    const prayer = samplePrayer();
    prayer.variants.push({ lang: "en", variant: "standard", title: "  ", license: "unknown", source: "test" });
    const result = await persistPrayer(api, "/lib", "morning.json", prayer, "old");
    expect(result).toEqual({ ok: false, message: "“Morgen”: The en / standard title is empty." });
    expect(writeText).not.toHaveBeenCalled();
  });

  it("writes in place when the id matches the filename", async () => {
    const writeText = vi.fn(async () => undefined);
    const api = stubApi({ writeText, ...holding("morning.json") });
    const result = await persistPrayer(api, "/lib", "morning.json", samplePrayer(), "old");
    expect(result).toMatchObject({ ok: true, path: "morning.json" });
    expect(writeText).toHaveBeenCalledOnce();
    expect(writeText.mock.calls[0]?.[1]).toBe("morning.json");
  });

  it("renames when the id changes and the target is free", async () => {
    const writeText = vi.fn(async () => undefined);
    const deleteFile = vi.fn(async () => undefined);
    const api = stubApi({ writeText, deleteFile, ...holding("morning.json") });
    const prayer = samplePrayer();
    prayer.id = "evening";
    const result = await persistPrayer(api, "/lib", "morning.json", prayer, "old");
    expect(result).toMatchObject({ ok: true, path: "evening.json" });
    expect(writeText.mock.calls[0]?.[1]).toBe("evening.json");
    expect(deleteFile).toHaveBeenCalledWith("/lib", "morning.json");
  });

  it("blocks rename when the target already exists", async () => {
    const api = stubApi({ exists: async () => true });
    const prayer = samplePrayer();
    prayer.id = "evening";
    const result = await persistPrayer(api, "/lib", "morning.json", prayer, "old");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toMatch(/already exists/);
    }
  });
});

describe("export settings of a Prayer file", () => {
  // Node 26 has a localStorage of its own, Node 22 (CI) none.
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  beforeEach(() => {
    memoryLocalStorage();
  });
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });

  /** `morning.json` with saved export choices, open; `to` renames it in the draft. */
  async function opened(over: Partial<PrayerToolkitApi> = {}, to?: string) {
    const files: Record<string, Prayer> = { "morning.json": samplePrayer("morning", "Morgen") };
    const api = stubApi({
      readText: async (_root, path) => JSON.stringify(files[path === "evening.json" ? "morning.json" : path]),
      exists: async (_root, path) => path in files,
      ...over,
    });
    let state = stateWithCatalog(catalogOf(files));
    const root = state.catalog!.root;
    const entry = state.catalog!.entries[0]!;
    saveExportPrefs(root, "morning.json", { format: "html" });
    state = (await openPrayer(state, api, entry)).state;
    if (to) {
      const edited = structuredClone(state.drafts["morning.json"]!.prayer);
      edited.id = to;
      state = editDraft(state, edited).state;
    }
    return { api, state, root, entry };
  }

  it("moves export settings with a renamed prayer and drops them with a deleted one", async () => {
    const files: Record<string, Prayer> = {
      "morning.json": samplePrayer("morning", "Morgen"),
    };
    const api = stubApi({
      readText: async (_root, path) => JSON.stringify(files[path === "evening.json" ? "morning.json" : path]),
      exists: async (_root, path) => path in files,
    });
    let state = stateWithCatalog(catalogOf(files));
    const root = state.catalog!.root;
    saveExportPrefs(root, "morning.json", { format: "html" });
    state = (await openPrayer(state, api, state.catalog!.entries[0]!)).state;

    const edited = structuredClone(state.drafts["morning.json"]!.prayer);
    edited.id = "evening";
    state = editDraft(state, edited).state;
    state = mergeOpResult(state, state, await saveSelected(state, api, state.selectedPath!));
    expect(loadExportPrefs(root, "morning.json")).toBeNull();
    expect(loadExportPrefs(root, "evening.json")).toEqual({ format: "html" });

    await deletePrayer(state, api, state.catalog!.entries[0]!);
    expect(loadExportPrefs(root, "evening.json")).toBeNull();
  });

  it("does not hand a deleted Prayer's leftovers to one renamed onto its name", async () => {
    const { api, state, root } = await opened({}, "evening");
    localStorage.clear();
    saveExportPrefs(root, "evening.json", { format: "layout" });
    await saveSelected(state, api, state.selectedPath!);
    expect(loadExportPrefs(root, "evening.json")).toBeNull();
  });

  it.each([
    ["fails", { deleteText: async () => Promise.reject(new Error("no")) }],
    ["finds the file changed", { trashText: async () => "changed" as const }],
    ["waits for a yes without a Trash", { trashText: async () => "no-trash" as const }],
  ])("stay when a delete %s", async (_, over) => {
    const { api, state, root, entry } = await opened({ exists: async () => true, ...over });
    const result = await deletePrayer(state, api, entry);
    expect(result.state.catalog!.entries).toHaveLength(1);
    expect(loadExportPrefs(root, "morning.json")).toEqual({ format: "html" });
  });

  it("stay when a rename is refused", async () => {
    const { api, state, root } = await opened({ exists: async () => true }, "evening");
    const result = await saveSelected(state, api, state.selectedPath!);
    expect(result.state.drafts["morning.json"]?.dirty).toBe(true);
    expect(loadExportPrefs(root, "morning.json")).toEqual({ format: "html" });
    expect(loadExportPrefs(root, "evening.json")).toBeNull();
  });
});

describe("persistPrayer folders and collisions", () => {
  it("renames inside the prayer's folder", async () => {
    const writeText = vi.fn(async () => undefined);
    const deleteFile = vi.fn(async () => undefined);
    const api = stubApi({ writeText, deleteFile, ...holding("sub/morning.json") });
    const prayer = samplePrayer();
    prayer.id = "evening";
    const result = await persistPrayer(api, "/lib", "sub/morning.json", prayer, "old");
    expect(result).toMatchObject({ ok: true, path: "sub/evening.json" });
    expect(writeText.mock.calls[0]?.[1]).toBe("sub/evening.json");
    expect(deleteFile).toHaveBeenCalledWith("/lib", "sub/morning.json");
  });

  it("blocks a rename onto an id that lives in another folder", async () => {
    const writeText = vi.fn(async () => undefined);
    const api = stubApi({ writeText });
    const prayer = samplePrayer();
    prayer.id = "evening";
    const result = await persistPrayer(api, "/lib", "sub/morning.json", prayer, "old", [
      { path: "sub/morning.json", id: "morning" },
      { path: "other/evening.json", id: "evening" },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("file name “evening” already exists");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("blocks a rename onto an id that differs only in case", async () => {
    const writeText = vi.fn(async () => undefined);
    const api = stubApi({ writeText });
    const prayer = samplePrayer();
    prayer.id = "Evening Prayer";
    const result = await persistPrayer(api, "/lib", "morning.json", prayer, "old", [
      { path: "morning.json", id: "morning" },
      { path: "evening prayer.json", id: "evening prayer" },
    ]);
    expect(result.ok).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("changes only the case of a file name through a free name", async () => {
    const writeText = vi.fn(async () => undefined);
    const renameFile = vi.fn(async () => undefined);
    const deleteFile = vi.fn(async () => undefined);
    // A case-insensitive disk: the new name already "exists".
    const api = stubApi({ writeText, renameFile, deleteFile, exists: async () => true });
    const prayer = samplePrayer();
    prayer.id = "Morning";
    const result = await persistPrayer(api, "/lib", "sub/morning.json", prayer, "", [
      { path: "sub/morning.json", id: "morning" },
    ]);
    expect(result).toMatchObject({ ok: true, path: "sub/Morning.json" });
    const [first, second] = renameFile.mock.calls as unknown as [string, string, string][];
    expect(first?.[1]).toBe("sub/morning.json");
    expect(second?.[2]).toBe("sub/Morning.json");
    expect(first?.[2]).toBe(second?.[1]);
    expect(writeText.mock.calls[0]?.[1]).toBe("sub/Morning.json");
    expect(deleteFile).not.toHaveBeenCalled();
  });

  it("does not overwrite a file that appears during the rename", async () => {
    const writeText = vi.fn(async () => undefined);
    const deleteFile = vi.fn(async () => undefined);
    const api = stubApi({
      writeText,
      deleteFile,
      createText: async () => false,
    });
    const prayer = samplePrayer();
    prayer.id = "evening";
    const result = await persistPrayer(api, "/lib", "morning.json", prayer, "old");
    expect(result.ok).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
    expect(deleteFile).not.toHaveBeenCalled();
  });
});

describe("session operations", () => {
  it("marks a draft dirty and evicts a clean prayer on switch", async () => {
    const files: Record<string, Prayer> = {
      "a.json": samplePrayer("a", "A"),
      "b.json": samplePrayer("b", "B"),
    };
    const api = stubApi({
      readText: async (_root, path) => JSON.stringify(files[path]),
    });
    let state = stateWithCatalog(catalogOf(files));

    const entryA = state.catalog!.entries.find((e) => e.path === "a.json")!;
    state = (await openPrayer(state, api, entryA)).state;
    expect(state.drafts["a.json"]?.dirty).toBe(false);

    const edited = structuredClone(state.drafts["a.json"]!.prayer);
    edited.variants[0]!.title = "A*";
    state = editDraft(state, edited).state;
    expect(state.drafts["a.json"]?.dirty).toBe(true);

    const entryB = state.catalog!.entries.find((e) => e.path === "b.json")!;
    state = (await openPrayer(state, api, entryB)).state;
    expect(state.selectedPath).toBe("b.json");
    expect(state.drafts["a.json"]?.dirty).toBe(true);
    expect(state.drafts["b.json"]?.dirty).toBe(false);

    state = (await openPrayer(state, api, entryA)).state;
    expect(state.selectedPath).toBe("a.json");
    expect(state.drafts["a.json"]?.dirty).toBe(true);
    expect(state.drafts["b.json"]).toBeUndefined();
  });

  it("save patches catalog title without listing or reading the library", async () => {
    const files: Record<string, Prayer> = {
      "a.json": samplePrayer("a", "A"),
      "b.json": samplePrayer("b", "B"),
    };
    const listJsonFiles = vi.fn(async () => Object.keys(files));
    const readTexts = vi.fn(async () => {
      throw new Error("readTexts should not run on save");
    });
    const readText = vi.fn(async (_root: string, path: string) =>
      JSON.stringify(files[path]),
    );
    const api = stubApi({ listJsonFiles, readTexts, readText });
    let state = stateWithCatalog(catalogOf(files));
    const entryA = state.catalog!.entries.find((e) => e.path === "a.json")!;
    state = (await openPrayer(state, api, entryA)).state;

    listJsonFiles.mockClear();
    readTexts.mockClear();
    readText.mockClear();

    const edited = structuredClone(state.drafts["a.json"]!.prayer);
    edited.variants[0]!.title = "Patched A";
    state = editDraft(state, edited).state;
    state = (await saveSelected(state, api, state.selectedPath!)).state;

    expect(listJsonFiles).not.toHaveBeenCalled();
    expect(readTexts).not.toHaveBeenCalled();
    expect(readText).not.toHaveBeenCalled();
    expect(state.catalog?.entries.find((e) => e.path === "a.json")?.title).toBe(
      "Patched A",
    );
    expect(state.drafts["a.json"]?.dirty).toBe(false);
  });

  it("drops the old catalog path when saving a new id", async () => {
    const files: Record<string, Prayer> = {
      "morning.json": samplePrayer("morning", "Morgen"),
    };
    const api = stubApi({
      readText: async (_root, path) => JSON.stringify(files[path]),
      exists: async (_root, path) => path in files,
    });
    let state = stateWithCatalog(catalogOf(files));
    const entry = state.catalog!.entries.find((e) => e.path === "morning.json")!;
    state = (await openPrayer(state, api, entry)).state;

    const edited = structuredClone(state.drafts["morning.json"]!.prayer);
    edited.id = "evening";
    state = editDraft(state, edited).state;
    const before = state;
    const result = await saveSelected(state, api, state.selectedPath!);
    state = mergeOpResult(before, before, result);

    expect(state.catalog?.entries.map((e) => e.path)).toEqual(["evening.json"]);
    expect(sidebarEntries(state).map((e) => e.id)).toEqual(["evening"]);
    expect(state.selectedPath).toBe("evening.json");
    expect(state.drafts["morning.json"]).toBeUndefined();
    expect(state.drafts["evening.json"]?.dirty).toBe(false);
  });

  it("keeps typing that lands while a save awaits the disk", async () => {
    const files: Record<string, Prayer> = { "a.json": samplePrayer("a", "A") };
    const api = stubApi({
      readText: async (_root, path) => JSON.stringify(files[path]),
    });
    let state = stateWithCatalog(catalogOf(files));
    const entry = state.catalog!.entries.find((e) => e.path === "a.json")!;
    state = (await openPrayer(state, api, entry)).state;
    const first = structuredClone(state.drafts["a.json"]!.prayer);
    first.variants[0]!.title = "Saved title";
    state = editDraft(state, first).state;

    const start = state;
    const result = await saveSelected(start, api, start.selectedPath!);
    const typed = structuredClone(first);
    typed.variants[0]!.title = "Typed meanwhile";
    const current = editDraft(start, typed).state;
    state = mergeOpResult(current, start, result);

    const draft = state.drafts["a.json"]!;
    expect(draft.prayer.variants[0]!.title).toBe("Typed meanwhile");
    expect(draft.dirty).toBe(true);
    expect(draft.saved?.variants[0]!.title).toBe("Saved title");
    expect(
      state.catalog?.entries.find((e) => e.path === "a.json")?.title,
    ).toBe("Saved title");
  });

  it("moves an edit made during a rename-on-save to the new path", async () => {
    const files: Record<string, Prayer> = {
      "morning.json": samplePrayer("morning", "Morgen"),
    };
    const api = stubApi({
      readText: async (_root, path) => JSON.stringify(files[path]),
      exists: async (_root, path) => path in files,
    });
    let state = stateWithCatalog(catalogOf(files));
    const entry = state.catalog!.entries.find((e) => e.path === "morning.json")!;
    state = (await openPrayer(state, api, entry)).state;
    const renamed = structuredClone(state.drafts["morning.json"]!.prayer);
    renamed.id = "evening";
    state = editDraft(state, renamed).state;

    const start = state;
    const result = await saveSelected(start, api, start.selectedPath!);
    const typed = structuredClone(renamed);
    typed.variants[0]!.title = "Abend";
    const current = editDraft(start, typed).state;
    state = mergeOpResult(current, start, result);

    expect(state.selectedPath).toBe("evening.json");
    expect(state.drafts["morning.json"]).toBeUndefined();
    expect(state.drafts["evening.json"]?.prayer.variants[0]!.title).toBe("Abend");
    expect(state.drafts["evening.json"]?.dirty).toBe(true);
    expect(state.catalog?.entries.map((e) => e.path)).toEqual(["evening.json"]);
  });

  it("keeps library styles written while a save was running", async () => {
    const files: Record<string, Prayer> = { "a.json": samplePrayer("a", "A") };
    const api = stubApi({
      readText: async (_root, path) => JSON.stringify(files[path]),
    });
    let state = stateWithCatalog(catalogOf(files));
    const entry = state.catalog!.entries.find((e) => e.path === "a.json")!;
    state = (await openPrayer(state, api, entry)).state;
    const edited = structuredClone(state.drafts["a.json"]!.prayer);
    edited.variants[0]!.title = "A2";
    state = editDraft(state, edited).state;

    const start = state;
    const result = await saveSelected(start, api, start.selectedPath!);
    const libraryStyles = { verse: { color: "#112233" } };
    const current = {
      ...start,
      catalog: { ...start.catalog!, libraryStyles },
    };
    state = mergeOpResult(current, start, result);

    expect(state.catalog?.libraryStyles).toBe(libraryStyles);
    expect(state.drafts["a.json"]?.dirty).toBe(false);
  });

  it("removes a deleted prayer's draft even if it was edited meanwhile", async () => {
    const files: Record<string, Prayer> = { "a.json": samplePrayer("a", "A") };
    const api = stubApi({
      readText: async (_root, path) => JSON.stringify(files[path]),
    });
    let state = stateWithCatalog(catalogOf(files));
    const entry = state.catalog!.entries.find((e) => e.path === "a.json")!;
    state = (await openPrayer(state, api, entry)).state;

    const start = state;
    const result = await deletePrayer(start, api, entry);
    const typed = structuredClone(start.drafts["a.json"]!.prayer);
    typed.variants[0]!.title = "Typed";
    const current = editDraft(start, typed).state;
    state = mergeOpResult(current, start, result);

    expect(state.drafts["a.json"]).toBeUndefined();
    expect(state.selectedPath).toBeNull();
    expect(state.catalog?.entries).toEqual([]);
  });

  it("drops an op result when the library changed while it ran", async () => {
    const files: Record<string, Prayer> = { "a.json": samplePrayer("a", "A") };
    const api = stubApi({
      readText: async (_root, path) => JSON.stringify(files[path]),
    });
    let state = stateWithCatalog(catalogOf(files));
    const entry = state.catalog!.entries.find((e) => e.path === "a.json")!;
    state = (await openPrayer(state, api, entry)).state;
    const edited = structuredClone(state.drafts["a.json"]!.prayer);
    edited.variants[0]!.title = "A2";
    state = editDraft(state, edited).state;

    const start = state;
    const result = await saveSelected(start, api, start.selectedPath!);
    const other = stateWithCatalog({ ...catalogOf({}), root: "/other" });
    expect(mergeOpResult(other, start, result)).toBe(other);
  });

  it("opens a stub with one-file read and does not wait for other files", async () => {
    const files: Record<string, Prayer> = {
      "a.json": samplePrayer("a", "A"),
      "b.json": samplePrayer("b", "B"),
    };
    const readText = vi.fn(async (_root: string, path: string) => {
      if (path === "b.json") throw new Error("must not read b.json");
      return JSON.stringify(files[path]);
    });
    const readTexts = vi.fn(async () => {
      throw new Error("readTexts should not run for a stub open");
    });
    const listJsonFiles = vi.fn(async () => {
      throw new Error("listJsonFiles should not run for a stub open");
    });
    const api = stubApi({ readText, readTexts, listJsonFiles });
    const catalog = catalogOf({}, ["a.json", "b.json"]);
    let state = stateWithCatalog(catalog);
    const stubA = catalog.entries.find((e) => e.path === "a.json")!;
    expect(stubA.scanned).toBe(false);

    state = (await openPrayer(state, api, stubA)).state;
    expect(state.selectedPath).toBe("a.json");
    expect(state.drafts["a.json"]?.prayer.id).toBe("a");
    expect(state.drafts["a.json"]?.dirty).toBe(false);
    expect(
      state.catalog?.entries.find((e) => e.path === "a.json")?.scanned,
    ).toBe(true);
    expect(
      state.catalog?.entries.find((e) => e.path === "b.json")?.scanned,
    ).toBe(false);
    expect(readText.mock.calls.map((c) => c[1])).toEqual(["a.json"]);
    expect(readTexts).not.toHaveBeenCalled();
    expect(listJsonFiles).not.toHaveBeenCalled();
  });
});

describe("plain file errors", () => {
  it("names a folder that cannot be written to, without the system's words", () => {
    expect(plainError(new Error("Permission denied (os error 13)"))).toBe("This Library cannot be written to.");
    expect(plainError(new Error("No space left on device (os error 28)"))).toBe("The disk is full.");
    expect(plainError(new Error("Something else"))).toBe("Something else");
  });

  it("says the usual ones in words, and no system number", () => {
    const said = (message: string) => plainError(new Error(message));
    expect(said("No such file or directory (os error 2)")).toBe("The file or folder is not there.");
    expect(said("ENOENT: no such file or directory, open '/lib/a.json'")).toBe("The file or folder is not there.");
    expect(said("The system cannot find the path specified. (os error 3)")).toBe("The file or folder is not there.");
    expect(said("Read-only file system (os error 30)")).toBe("This Library cannot be written to.");
    expect(said("Access is denied. (os error 5)")).toBe("This Library cannot be written to.");
    expect(said("File name too long (os error 63)")).toBe("The name is too long.");
    expect(said("There is not enough space on the disk. (os error 112)")).toBe("The disk is full.");
    expect(said("Device not configured (os error 6)")).toBe("Device not configured");
    expect(said("The Library folder is not there")).toBe("The Library folder is not there");
  });
});
