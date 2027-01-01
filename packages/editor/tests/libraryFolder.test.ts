// @vitest-environment jsdom
/** The Library's folder itself: gone and back, folders inside it, another listing of it. */
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { prayerFileText } from "../src/session/persistPrayer";
import { loadRecentLibraries, pushRecentLibrary } from "../src/recentLibraries";
import { memoryLocalStorage } from "./memoryLocalStorage";
import type { memoryToolkit } from "./memoryToolkit";
import { startSession, textOf, withText } from "./sessionHarness";

const prayerAt = (id: string): Prayer => ({
  id,
  type: "prayer",
  tone: null,
  variants: [{ lang: "de", variant: "standard", title: `Title of ${id}`, license: "unknown", source: "test" }],
  structure: [{ id: "b1", kind: "verse", translations: [{ lang: "de", variant: "standard", text: "one" }] }],
});
const files = () => ({ "a.json": prayerFileText(prayerAt("a")), "b.json": prayerFileText(prayerAt("b")) });

/** `disk.gone`: every call fails, as with a stick pulled out. */
function folder() {
  const disk = { gone: false };
  const change = (toolkit: ReturnType<typeof memoryToolkit>) => {
    const api = toolkit.api as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const name of ["listJsonFiles", "readText", "readTexts", "exists", "replaceText", "createText", "writeText", "deleteText", "trashText", "openLibraryPath"]) {
      const real = api[name]!;
      api[name] = async (...args) => {
        if (disk.gone) throw new Error("The Library folder is not there");
        return real(...args);
      };
    }
    toolkit.api.libraryThere = async () => !disk.gone;
  };
  return { disk, change };
}

const flush = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

beforeEach(() => {
  vi.resetModules();
  memoryLocalStorage();
});

describe("a Library folder that is not there", () => {
  it("keeps the list and the draft, refuses a save, and goes on when it is back", async () => {
    const { disk, change } = folder();
    const s = await startSession(files(), change);
    await s.open("a.json");
    await act(async () => s.session.updateDraft(withText(s.session.draft!, "typed")));
    const kept = { ...s.toolkit.files };

    disk.gone = true;
    // The watcher sees its files go: nothing is taken for deleted.
    for (const path of Object.keys(kept)) delete s.toolkit.files[path];
    await s.seen("a.json");
    await flush();
    expect(s.session.libraryGone).toBe(true);
    expect(s.session.sidebarEntries.map((e) => e.title)).toEqual(["Title of a", "Title of b"]);
    expect(textOf(s.session.draft!)).toBe("typed");
    expect(s.session.diskConflict).toBeNull();
    expect(s.notices).toEqual([]);

    await act(async () => void (await s.session.saveDraft()));
    await flush();
    expect(s.session.dirty).toBe(true);
    expect(s.notices.at(-1)?.message).toBe("The Library folder is not there");
    expect(s.toolkit.files).toEqual({});

    // Refresh looks again and asks nothing while it is gone.
    await act(async () => s.session.requestReloadLibrary());
    await flush();
    expect(s.session.pendingLeave).toBeNull();
    expect(s.session.sidebarEntries).toHaveLength(2);

    Object.assign(s.toolkit.files, kept);
    disk.gone = false;
    await act(async () => void (await s.session.retryLibrary()));
    await flush();
    expect(s.session.libraryGone).toBe(false);
    expect(textOf(s.session.draft!)).toBe("typed");
    await act(async () => void (await s.session.saveDraft()));
    expect(s.session.dirty).toBe(false);
    expect(s.toolkit.files["a.json"]).toContain("typed");
    await s.unmount();
  });

  it("is noticed when the window comes back to the front, both ways", async () => {
    const { disk, change } = folder();
    const s = await startSession(files(), change);
    disk.gone = true;
    await act(async () => (await import("../src/appCommands")).windowFocused());
    await flush();
    expect(s.session.libraryGone).toBe(true);
    expect(s.session.sidebarEntries).toHaveLength(2);
    disk.gone = false;
    delete s.toolkit.files["b.json"];
    await act(async () => (await import("../src/appCommands")).windowFocused());
    await flush();
    expect(s.session.libraryGone).toBe(false);
    expect(s.session.sidebarEntries.map((e) => e.path)).toEqual(["a.json"]);
    await s.unmount();
  });

  it("is said when New prayer is pressed", async () => {
    const { disk, change } = folder();
    const s = await startSession(files(), change);
    disk.gone = true;
    await act(async () => void (await s.session.beginCreatePrayer()));
    await flush();
    expect(s.session.createDraft).toBeNull();
    expect(s.notices.map((n) => n.message)).toEqual(["The Library folder is not there"]);
    expect(s.session.libraryGone).toBe(true);
    await s.unmount();
  });

  it("is noticed by a create that is refused", async () => {
    const { disk, change } = folder();
    const s = await startSession(files(), change);
    disk.gone = true;
    let problem = "";
    await act(async () => void (await s.session.createPrayer(prayerAt("new"), { lang: "de", variant: "standard" }, (m) => (problem = m))));
    await flush();
    expect(problem).toBe("The Library folder is not there");
    expect(s.session.libraryGone).toBe(true);
    await s.unmount();
  });

  it("keeps its place under Recent", async () => {
    const { disk, change } = folder();
    const s = await startSession(files(), change);
    pushRecentLibrary("/stick");
    disk.gone = true;
    await act(async () => void (await s.session.openRecentLibrary("/stick")));
    expect(loadRecentLibraries().map((r) => r.path)).toContain("/stick");
    await s.unmount();
  });
});

describe("folders inside the Library", () => {
  it("one that came or went has the Library read again", async () => {
    const s = await startSession(files());
    let listings = 0;
    const list = s.toolkit.api.listJsonFiles;
    s.toolkit.api.listJsonFiles = async (root) => ((listings += 1), list(root));
    // Nothing of the Library lay below it and it is not there: nothing to read.
    await s.seen("notes.docx/");
    await flush();
    expect(listings).toBe(0);
    s.toolkit.files["sub/c.json"] = prayerFileText(prayerAt("c"));
    s.toolkit.api.exists = async (_root, path) => path === "sub" || path in s.toolkit.files;
    await s.seen("sub/");
    await flush();
    expect(listings).toBe(1);
    expect(s.session.sidebarEntries.map((e) => e.path)).toEqual(["a.json", "b.json", "sub/c.json"]);
    // Moved out again.
    delete s.toolkit.files["sub/c.json"];
    s.toolkit.api.exists = async (_root, path) => path in s.toolkit.files;
    await s.seen("sub/");
    await flush();
    expect(s.session.sidebarEntries.map((e) => e.path)).toEqual(["a.json", "b.json"]);
    await s.unmount();
  });
});

describe("Refresh", () => {
  it("keeps the titles until each file is read again", async () => {
    const s = await startSession(files());
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const read = s.toolkit.api.readTexts;
    s.toolkit.api.readTexts = async (root, paths) => (await held, read(root, paths));
    await act(async () => s.session.requestReloadLibrary());
    await flush();
    expect(s.session.sidebarEntries.map((e) => e.title)).toEqual(["Title of a", "Title of b"]);
    release();
    await flush();
    await s.unmount();
  });
});
