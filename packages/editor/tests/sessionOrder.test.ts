// @vitest-environment jsdom
/** What a press chose is what is done, whatever is opened while it waits. */
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLibraryOpQueue } from "../src/session/libraryOpMerge";
import { emptySessionState } from "../src/session/operations";
import { prayerFileText } from "../src/session/persistPrayer";
import type { PrayerSessionState, SessionNotice } from "../src/session/types";
import { samplePrayer } from "./helpers";
import { memoryLocalStorage } from "./memoryLocalStorage";
import { TEMPLATES_PATH } from "./memoryToolkit";
import { layoutOf, layoutText, startSession, textOf, withText } from "./sessionHarness";

const A = "a.json";
const B = "b.json";
const file = (id: string, title = id) => prayerFileText(samplePrayer(id, title));

beforeEach(() => {
  vi.resetModules();
  memoryLocalStorage();
});

type Session = Awaited<ReturnType<typeof startSession>>;

const two = () => startSession({ [A]: file("a"), [B]: file("b") });
const entry = (s: Session, path: string) => s.session.sidebarEntries.find((e) => e.path === path)!;
const written = (s: Session, path: string) => textOf(JSON.parse(s.toolkit.files[path]!));
const type = (s: Session, text: string) => act(async () => s.session.updateDraft(withText(s.session.draft!, text)));

/** The calls of `methods` on a path `on` names wait until `release`. */
function gate(s: Session, methods: string[], on: (path: string) => boolean) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const api = s.toolkit.api as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  for (const method of methods) {
    const real = api[method]!;
    api[method] = async (...args) => {
      if (on(args[1] as string)) await held;
      return real(...args);
    };
  }
  return () => act(async () => release());
}

/** Starts it and lets it run as far as it gets; `done` waits for its end. */
async function started<T>(work: () => Promise<T>): Promise<() => Promise<void>> {
  let running!: Promise<T>;
  await act(async () => void (running = work()));
  return () => act(async () => void (await running));
}

describe("saving writes the Prayer it was pressed on", () => {
  it("Save behind a write still under way", async () => {
    const s = await two();
    await s.open(A);
    await type(s, "typed");
    const release = gate(s, ["writeText", "createText", "replaceText"], (path) => path === TEMPLATES_PATH);
    const before = s.toolkit.files[B];
    const creating = await started(() => s.session.createTemplate({ label: "Morning" }));
    const saving = await started(() => s.session.saveDraft());
    await s.open(B);
    await release();
    await creating();
    await saving();
    expect(written(s, A)).toBe("typed");
    expect(s.toolkit.files[B]).toBe(before);
  });

  it("“Save my version” while the files are read again", async () => {
    const s = await two();
    for (const [path, id] of [[A, "a"], [B, "b"]] as const) {
      await s.open(path);
      await type(s, `typed ${id}`);
      await s.write(path, withText(samplePrayer(id, id), `outside ${id}`));
    }
    await s.open(A);
    const release = gate(s, ["readText"], (path) => path === A);
    const saving = await started(() => s.session.saveMyVersion(A));
    await s.open(B);
    await release();
    await saving();
    expect(written(s, A)).toBe("typed a");
    expect(written(s, B)).toBe("outside b");
    expect(s.session.draftAt(B)?.dirty).toBe(true);
  });
});

it("of two clicks the last one opens, however late the first file comes", async () => {
  const s = await two();
  const release = gate(s, ["readText"], (path) => path === A);
  const slow = await started(() => s.session.openEntry(entry(s, A)));
  await s.open(B);
  await release();
  await slow();
  expect(s.session.selectedPath).toBe(B);
});

describe("another Library", () => {
  it("a delete that ends there says nothing of itself", async () => {
    const s = await two();
    const release = gate(s, ["trashText"], (path) => path === A);
    const deleting = await started(() => s.session.deleteEntry(entry(s, A)));
    await act(async () => void (await s.session.openRecentLibrary("/other")));
    s.notices.length = 0;
    await release();
    await deleting();
    expect(s.notices).toEqual([]);
  });

  it("a delete that fails there is said under its own name", async () => {
    const s = await two();
    s.toolkit.api.trashText = async () => {
      await held;
      throw new Error("The disk is full.");
    };
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const deleting = await started(() => s.session.deleteEntry(entry(s, A)));
    await act(async () => void (await s.session.openRecentLibrary("/other")));
    s.notices.length = 0;
    await act(async () => release());
    await deleting();
    expect(s.notices.map((n) => n.title)).toEqual([expect.stringContaining("“lib”: ")]);
  });

  it("a queued write that ends after the same folder was opened anew is not merged into it", async () => {
    let state: PrayerSessionState = {
      ...emptySessionState(),
      catalog: { root: "/lib", entries: [], templates: [] } as unknown as PrayerSessionState["catalog"],
    };
    const emitted: SessionNotice[] = [];
    let opened = 0;
    const run = createLibraryOpQueue({
      get: () => state,
      set: (next) => (state = next),
      emit: (notices) => void emitted.push(...notices),
      opened: () => {
        const at = opened;
        return () => opened === at;
      },
    });
    const start = state;
    await run(async (from) => {
      opened += 1;
      return {
        state: { ...from, catalog: { ...from.catalog!, templates: [{ id: "old", label: "Old", kinds: [] }] } },
        notices: [{ color: "dark", title: "Saved", message: "" }],
      };
    });
    expect(state).toBe(start);
    expect(emitted).toEqual([]);
  });
});

describe("a file that cannot be read is said", () => {
  it("when the watcher reads a Prayer", async () => {
    const s = await two();
    const real = s.toolkit.api.readText;
    s.toolkit.api.readText = async (root, path) => {
      if (path === A) throw new Error("No permission.");
      return real(root, path);
    };
    s.notices.length = 0;
    await s.seen(A);
    expect(s.notices.map((n) => `${n.title}: ${n.message}`)).toEqual([expect.stringContaining(A)]);
  });

  it("when an unsaved layout's file is read again", async () => {
    const s = await two();
    await s.open(A);
    await act(async () => s.drafts.changeLayoutFile("/lib", A, () => layoutOf({ marginInside: 30 })));
    s.toolkit.files["a.layout.json"] = layoutText(layoutOf({ marginInside: 40 }));
    s.toolkit.api.readText = async () => {
      throw new Error("No permission.");
    };
    s.notices.length = 0;
    await act(async () => void (await s.drafts.loadLayout("/lib", A).catch(() => {})));
    expect(s.notices.map((n) => n.title)).toEqual(["Print layout not read"]);
  });
});

describe("what a Library leaves behind when another is opened", () => {
  it("its layouts", async () => {
    const s = await two();
    await s.open(A);
    expect(s.drafts.getLayoutDraft("/lib", A)).toBeDefined();
    await act(async () => void (await s.session.openRecentLibrary("/other")));
    expect(s.drafts.getLayoutDraft("/lib", A)).toBeUndefined();
  });

  it("the check of a draft still waiting", async () => {
    const s = await two();
    await s.open(A);
    vi.useFakeTimers();
    try {
      // Typed and taken back: nothing unsaved, the check still to come.
      await type(s, "typed");
      await act(async () => void s.session.undo());
      await act(async () => void (await s.session.openRecentLibrary("/other")));
      expect(s.session.library!.root).toBe("/other");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
