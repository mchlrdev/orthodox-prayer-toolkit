// @vitest-environment jsdom
/** A Prayer in conflict writes nothing, neither text nor layout, until the user has chosen. */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prayerFileText } from "../src/session/persistPrayer";
import type { SessionNotice } from "../src/session";
import { samplePrayer } from "./helpers";
import { memoryToolkit } from "./memoryToolkit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Session = ReturnType<typeof import("../src/usePrayerSession").usePrayerSession>;

const file = (id: string, title = id) => prayerFileText(samplePrayer(id, title));
const layout = (name: string) => `{\n  "formatVersion": 1,\n  "editions": [{ "id": "main", "name": "${name}" }]\n}\n`;

describe("a Prayer in conflict", () => {
  let root: Root | null = null;
  let session: Session;
  let notices: SessionNotice[];
  let toolkit: ReturnType<typeof memoryToolkit>;
  let changed: (change: { root: string; paths: string[] }) => void;
  let layouts: typeof import("../src/layoutDrafts");
  let usePrayerSession: typeof import("../src/usePrayerSession").usePrayerSession;

  beforeEach(async () => {
    vi.resetModules();
    notices = [];
    toolkit = memoryToolkit({ "a.json": file("a"), "b.json": file("b") });
    toolkit.api.onLibraryChanged = (cb) => {
      changed = cb;
      return () => undefined;
    };
    vi.doMock("../src/host", () => ({ getToolkitApi: () => toolkit.api, isBrowserDev: () => false }));
    ({ usePrayerSession } = await import("../src/usePrayerSession"));
    layouts = await import("../src/layoutDrafts");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    vi.restoreAllMocks();
  });

  async function start() {
    toolkit.api.getStartupLibrary = async () => "/lib";
    const onNotice = (n: SessionNotice) => void notices.push(n);
    function Probe() {
      session = usePrayerSession({ onNotice });
      return null;
    }
    root = createRoot(document.createElement("div"));
    await act(async () => root!.render(createElement(Probe)));
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(session.sidebarEntries).toHaveLength(2);
    });
  }
  const entry = (path: string) => session.sidebarEntries.find((e) => e.path === path)!;
  const draft = (path = "a.json") => session.draftAt(path)!;
  const title = (path = "a.json") => draft(path).prayer.variants[0]!.title;
  const open = async (path: string) => {
    await act(async () => void (await session.openEntry(entry(path))));
  };
  const type = async (text: string) => {
    const next = structuredClone(draft(session.selectedPath!).prayer);
    next.variants[0]!.title = text;
    await act(async () => session.updateDraft(next));
  };
  /** Outside the app: the file is written or removed, and the watcher says so. */
  const outside = async (path: string, text: string | null) => {
    await act(async () => {
      if (text === null) delete toolkit.files[path];
      else toolkit.files[path] = text;
      changed({ root: "/lib", paths: [path] });
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    });
  };
  const run = async <T>(op: () => Promise<T>) => {
    let value!: T;
    await act(async () => void (value = await op()));
    return value;
  };

  /** "a" open and changed here, then changed or removed outside, then undone to what was saved. */
  async function undone(how: "changed" | "deleted") {
    await start();
    await open("a.json");
    await type("mine");
    await outside("a.json", how === "changed" ? file("a", "theirs") : null);
    expect(draft().diskConflict).toBe(how);
    await act(async () => void session.undo());
    expect(title()).toBe("a");
    expect(draft()).toMatchObject({ dirty: true, diskConflict: how });
  }
  const onDisk = () => (toolkit.files["a.json"] ? (JSON.parse(toolkit.files["a.json"]).variants[0].title as string) : null);

  describe.each(["changed", "deleted"] as const)("%s outside, then Undo back", (how) => {
    const kept = how === "changed" ? "theirs" : null;

    it("Save my version writes what is on screen", async () => {
      await undone(how);
      await run(() => session.saveMyVersion("a.json"));
      expect(onDisk()).toBe("a");
      expect(draft().dirty).toBe(false);
    });

    it("another Prayer keeps it, and coming back it can still be saved", async () => {
      await undone(how);
      await open("b.json");
      expect(draft()).toMatchObject({ dirty: true, diskConflict: how });
      expect(onDisk()).toBe(kept);
      await open("a.json");
      await run(() => session.saveMyVersion("a.json"));
      expect(onDisk()).toBe("a");
    });

    it("leaving asks, and Save all writes nothing of it", async () => {
      await undone(how);
      await act(async () => session.setPendingLeave({ type: "close-window" }));
      expect(session.hasUnsaved).toBe(true);
      expect(await run(() => session.saveAll())).toBe(false);
      expect(onDisk()).toBe(kept);
    });
  });

  it.each(["changed", "deleted"] as const)("its print layout is not written by Save, Save all or an agent (%s)", async (how) => {
    toolkit.files["a.layout.json"] = layout("Read");
    await start();
    await open("a.json");
    await type("a");
    await act(async () => {
      await layouts.loadLayout("/lib", "a.json");
      layouts.changeLayoutFile("/lib", "a.json", (f) => ({ ...f, editions: [{ ...f.editions[0]!, name: "Mine" }] }));
    });
    await outside("a.json", how === "changed" ? file("a", "theirs") : null);
    expect(draft().diskConflict).toBe(how);

    await run(() => session.saveDraft());
    expect(await run(() => session.saveAll())).toBe(false);
    expect(await run(() => session.savePrayersAt(["a.json"]))).toContain("outside the app");
    expect(toolkit.files["a.layout.json"]).toBe(layout("Read"));
    expect(onDisk()).toBe(how === "changed" ? "theirs" : null);

    await run(() => session.saveMyVersion("a.json"));
    expect(toolkit.files["a.layout.json"]).toContain("Mine");
    expect(onDisk()).toBe("a");
  });

  it("a Save that finds the change before the watcher says so writes no layout either", async () => {
    toolkit.files["a.layout.json"] = layout("Read");
    await start();
    await open("a.json");
    await type("mine");
    await act(async () => {
      await layouts.loadLayout("/lib", "a.json");
      layouts.changeLayoutFile("/lib", "a.json", (f) => ({ ...f, editions: [{ ...f.editions[0]!, name: "Mine" }] }));
    });
    toolkit.files["a.json"] = file("a", "theirs");
    await run(() => session.saveDraft());
    expect(draft().diskConflict).toBe("changed");
    expect(toolkit.files["a.layout.json"]).toBe(layout("Read"));
    expect(onDisk()).toBe("theirs");
  });

  it("a print layout in conflict stays unsaved when undone", async () => {
    toolkit.files["a.layout.json"] = layout("Read");
    await start();
    await open("a.json");
    const rename = async (name: string) => {
      await act(async () => layouts.changeLayoutFile("/lib", "a.json", (f) => ({ ...f, editions: [{ ...f.editions[0]!, name }] })));
    };
    await act(async () => layouts.loadLayout("/lib", "a.json"));
    await rename("Mine");
    toolkit.files["a.layout.json"] = layout("Theirs");
    await act(async () => layouts.loadLayout("/lib", "a.json"));
    await rename("Read");
    expect(layouts.dirtyLayoutPaths("/lib")).toEqual(["a.json"]);
    await run(() => session.saveDraft());
    expect(toolkit.files["a.layout.json"]).toBe(layout("Theirs"));
    await run(() => session.saveMyVersion("a.json"));
    expect(toolkit.files["a.layout.json"]).toContain("Read");
  });

  it.each([
    ["a deleted file that comes back", null],
    ["a changed file put back", file("a", "theirs")],
  ])("ends by itself: %s", async (_name, first) => {
    await start();
    await open("a.json");
    await type("mine");
    await outside("a.json", first);
    await outside("a.json", file("a"));
    expect(draft().diskConflict).toBeUndefined();
    expect(draft().dirty).toBe(true);
    await run(() => session.saveDraft());
    expect(onDisk()).toBe("mine");
  });

  it("a deleted file that comes back after Undo leaves nothing unsaved", async () => {
    await undone("deleted");
    await outside("a.json", file("a"));
    expect(draft()).toMatchObject({ dirty: false });
    expect(draft().diskConflict).toBeUndefined();
  });

  it("a blank title that arrives from outside is listed at once", async () => {
    await start();
    await open("a.json");
    await outside("a.json", file("a", "  "));
    expect(session.draftErrors.map((e) => e.code)).toEqual(["title-blank"]);
  });

  it("a Save right behind a Kind rename writes the renamed Kind, with no conflict", async () => {
    const prayer = samplePrayer("a", "a");
    prayer.kinds = [{ id: "refrain" }];
    prayer.structure[0]!.kind = "refrain";
    toolkit.files["a.json"] = prayerFileText(prayer);
    await start();
    await open("a.json");
    await type("mine");
    await run(async () => {
      const renamed = session.requestKindRename("refrain", "chorus");
      await session.saveDraft();
      await renamed;
    });
    expect(toolkit.files["a.json"]).toContain('"chorus"');
    expect(toolkit.files["a.json"]).toContain("mine");
    expect(draft()).toMatchObject({ dirty: false });
    expect(session.diskConflict).toBeNull();
  });

  it("is not written by a Kind rename: the rename says to choose first", async () => {
    const prayer = samplePrayer("a", "a");
    prayer.kinds = [{ id: "refrain" }];
    prayer.structure[0]!.kind = "refrain";
    toolkit.files["a.json"] = prayerFileText(prayer);
    await start();
    await open("a.json");
    await type("mine");
    const theirs = structuredClone(prayer);
    theirs.variants[0]!.title = "theirs";
    await outside("a.json", prayerFileText(theirs));
    await run(() => session.requestKindRename("refrain", "chorus"));
    expect(toolkit.files["a.json"]).toBe(prayerFileText(theirs));
    expect(notices.at(-1)?.message).toContain("changed outside the app");
  });
});
