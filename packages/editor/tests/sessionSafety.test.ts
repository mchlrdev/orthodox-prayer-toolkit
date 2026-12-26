// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prayerFileText } from "../src/session/persistPrayer";
import { FLUSH_EDITS_EVENT } from "../src/appCommands";
import type { SessionNotice } from "../src/session";
import { samplePrayer } from "./helpers";
import { memoryToolkit } from "./memoryToolkit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Session = ReturnType<typeof import("../src/usePrayerSession").usePrayerSession>;

describe("usePrayerSession", () => {
  let root: Root | null = null;
  let session: Session;
  let notices: SessionNotice[];
  let toolkit: ReturnType<typeof memoryToolkit>;
  let usePrayerSession: typeof import("../src/usePrayerSession").usePrayerSession;

  beforeEach(async () => {
    vi.resetModules();
    notices = [];
    toolkit = memoryToolkit({
      "a.json": prayerFileText(samplePrayer("a", "a")),
      "b.json": prayerFileText(samplePrayer("b", "b")),
    });
    // jsdom sees no Electron bridge; the session must still watch and listen.
    vi.doMock("../src/host", () => ({ getToolkitApi: () => toolkit.api, isBrowserDev: () => false }));
    ({ usePrayerSession } = await import("../src/usePrayerSession"));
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
  const title = (path: string) => session.draftAt(path)?.prayer.variants[0]!.title;

  it("keeps typing in the Prayer it was typed into while another one is read", async () => {
    await start();
    await act(async () => void (await session.openEntry(entry("a.json"))));

    // Stands for the text surface: it commits what is pending when asked.
    let pending: string | null = null;
    const flush = () => {
      if (pending === null) return;
      const next = structuredClone(session.draftAt(session.selectedPath!)!.prayer);
      next.variants[0]!.title = pending;
      pending = null;
      session.updateDraft(next);
    };
    window.addEventListener(FLUSH_EDITS_EVENT, flush);
    let release!: () => void;
    const read = toolkit.api.readText;
    toolkit.api.readText = (r, path) => new Promise((resolve) => (release = () => resolve(read(r, path))));

    let opened!: Promise<unknown>;
    await act(async () => void (opened = session.openEntry(entry("b.json"))));
    pending = "typed";
    await act(async () => {
      release();
      await opened;
    });
    window.removeEventListener(FLUSH_EDITS_EVENT, flush);
    expect(session.selectedPath).toBe("b.json");
    expect(title("a.json")).toBe("typed");
    expect(title("b.json")).toBe("b");
  });

  it("holds back a print layout changed outside until the user picks, and saves the rest", async () => {
    const layout = (name: string) => `{\n  "formatVersion": 1,\n  "editions": [{ "id": "main", "name": "${name}" }]\n}\n`;
    toolkit.files["a.layout.json"] = layout("Read");
    await start();
    await act(async () => void (await session.openEntry(entry("a.json"))));
    const layouts = await import("../src/layoutDrafts");
    await act(async () => {
      await layouts.loadLayout("/lib", "a.json");
      layouts.changeLayoutFile("/lib", "a.json", (f) => ({ ...f, editions: [{ ...f.editions[0]!, name: "Mine" }] }));
    });
    toolkit.files["a.layout.json"] = layout("Theirs");
    await act(async () => void (await session.openEntry(entry("b.json"))));
    const next = structuredClone(session.draftAt("b.json")!.prayer);
    next.variants[0]!.title = "B2";
    await act(async () => session.updateDraft(next));

    let done: boolean | undefined;
    await act(async () => void (done = await session.saveAll()));
    expect(done).toBe(false);
    expect(toolkit.files["b.json"]).toContain("B2");
    expect(toolkit.files["a.layout.json"]).toBe(layout("Theirs"));
    expect(notices.at(-1)?.message ?? "").toContain("print layout of “a”");

    await act(async () => void (await session.openEntry(entry("a.json"))));
    expect(session.layoutConflict).toBe(true);
    await act(async () => void (await session.saveMyVersion("a.json")));
    expect(session.layoutConflict).toBe(false);
    expect(toolkit.files["a.layout.json"]).toContain("Mine");
  });

  it.each(["setVisibleVariants", "setActiveVariant"] as const)("takes pending typing with %s", async (change) => {
    await start();
    await act(async () => void (await session.openEntry(entry("a.json"))));
    let pending: string | null = "typed";
    const flush = () => {
      if (pending === null) return;
      const next = structuredClone(session.draftAt("a.json")!.prayer);
      next.variants[0]!.title = pending;
      pending = null;
      session.updateDraft(next);
    };
    window.addEventListener(FLUSH_EDITS_EVENT, flush);
    const column = { lang: "de", variant: "standard" };
    await act(async () =>
      change === "setVisibleVariants" ? session.setVisibleVariants([column]) : session.setActiveVariant(column),
    );
    window.removeEventListener(FLUSH_EDITS_EVENT, flush);
    expect(title("a.json")).toBe("typed");
  });

  it("says once that the folder is not watched and catches up on focus", async () => {
    let works = false;
    toolkit.api.watchLibrary = vi.fn(async (libraryRoot) => {
      if (libraryRoot && !works) throw new Error("no watcher");
    });
    await start();
    const complaints = () => notices.filter((n) => n.title === "Changes outside the app are not noticed");
    expect(complaints()).toHaveLength(1);

    toolkit.files["c.json"] = prayerFileText(samplePrayer("c", "c"));
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(session.sidebarEntries).toHaveLength(3);
    });
    expect(complaints()).toHaveLength(1);

    works = true;
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await act(async () => undefined);
    const calls = vi.mocked(toolkit.api.watchLibrary).mock.calls.length;
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(toolkit.api.watchLibrary).toHaveBeenCalledTimes(calls);
  });

  describe("unsaved work whose file is gone", () => {
    let changed: (change: { root: string; paths: string[] }) => void;
    let watched: boolean;

    beforeEach(() => {
      watched = true;
      toolkit.api.onLibraryChanged = (listen) => ((changed = listen), () => undefined);
      toolkit.api.watchLibrary = async () => {
        if (!watched) throw new Error("no watcher");
      };
    });

    const edit = async (path: string) => {
      await act(async () => void (await session.openEntry(entry(path))));
      const next = structuredClone(session.draftAt(path)!.prayer);
      next.variants[0]!.title = "Mine";
      await act(async () => session.updateDraft(next));
    };
    const report = (...paths: string[]) =>
      act(async () => {
        changed({ root: "/lib", paths });
        for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
      });
    const kept = (path: string) => {
      expect(session.draftAt(path)).toMatchObject({ dirty: true, diskConflict: "deleted" });
      expect(title(path)).toBe("Mine");
      expect(session.sidebarEntries.map((e) => e.path)).toContain(path);
    };

    it.each([
      ["deleted", ["a.json"]],
      ["deleted with a manifest change", ["manifest.json", "a.json"]],
      ["deleted with a styles change", [".orthodox-prayer-toolkit/styles.json", "a.json"]],
      ["deleted with a templates change", [".orthodox-prayer-toolkit/templates.json", "a.json"]],
      ["deleted, only the meta files reported", ["manifest.json"]],
    ])("stays when %s, and saving makes the file again", async (_name, paths) => {
      await start();
      await edit("a.json");
      delete toolkit.files["a.json"];
      await report(...paths);
      kept("a.json");
      expect(session.selectedPath).toBe("a.json");

      // A plain Save leaves it; "Save my version" writes.
      await act(async () => void (await session.saveDraft()));
      expect(toolkit.files["a.json"]).toBeUndefined();
      await act(async () => void (await session.saveMyVersion("a.json")));
      expect(toolkit.files["a.json"]).toContain("Mine");
      expect(session.draftAt("a.json")).toMatchObject({ dirty: false });
    });

    it("stays when renamed outside, beside the file under its new name", async () => {
      await start();
      await edit("a.json");
      toolkit.files["z.json"] = toolkit.files["a.json"]!;
      delete toolkit.files["a.json"];
      await report("manifest.json", "a.json", "z.json");
      kept("a.json");
      expect(session.sidebarEntries.map((e) => e.path)).toContain("z.json");
    });

    it("stays when the folder cannot be watched and is read again on return", async () => {
      watched = false;
      await start();
      await edit("a.json");
      delete toolkit.files["a.json"];
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
        for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
      });
      kept("a.json");
    });

    it("stays when only its print layout is unsaved and another Prayer is open", async () => {
      await start();
      await act(async () => void (await session.openEntry(entry("a.json"))));
      const layouts = await import("../src/layoutDrafts");
      await act(async () => {
        await layouts.loadLayout("/lib", "a.json");
        layouts.putLayoutDraft({
          ...layouts.getLayoutDraft("/lib", "a.json")!,
          file: { formatVersion: 1, editions: [{ id: "main", name: "Mine" }] },
        });
      });
      await act(async () => void (await session.openEntry(entry("b.json"))));
      expect(session.draftAt("a.json")).toBeDefined();
      delete toolkit.files["a.json"];
      await report("manifest.json", "a.json");
      expect(session.draftAt("a.json")).toMatchObject({ diskConflict: "deleted" });
    });

    it("goes only when the user discards it", async () => {
      await start();
      await edit("a.json");
      delete toolkit.files["a.json"];
      await report("manifest.json", "a.json");
      await act(async () => void (await session.reloadFromDisk("a.json")));
      expect(session.draftAt("a.json")).toBeUndefined();
      expect(session.sidebarEntries.map((e) => e.path)).toEqual(["b.json"]);
    });
  });
});
