// @vitest-environment jsdom
/** A read that ends after the Library was switched: what it brought goes nowhere. */
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prayerFileText } from "../src/session/persistPrayer";
import { samplePrayer } from "./helpers";
import { memoryLocalStorage } from "./memoryLocalStorage";
import { startSession, textOf, withText } from "./sessionHarness";

const PATH = "a.json";
const a = samplePrayer("a", "a");

beforeEach(() => {
  vi.resetModules();
  memoryLocalStorage();
});

/** The session on `/lib`, with the next read of `method` held until `switchThenRelease`. */
async function held(method: "readText" | "exists") {
  const s = await startSession({ [PATH]: prayerFileText(a) });
  let release = () => {};
  /** `after`: that many calls pass first. */
  const hold = (after = 0) => {
    let passing = after;
    const real = s.toolkit.api[method] as (root: string, path: string) => Promise<unknown>;
    const gate = new Promise<void>((resolve) => (release = resolve));
    (s.toolkit.api as unknown as Record<string, unknown>)[method] = async (root: string, path: string) => {
      const value = await real(root, path);
      if (root === "/lib" && passing-- <= 0) await gate;
      return value;
    };
  };
  const switchThenRelease = async (meanwhile?: () => void) => {
    meanwhile?.();
    await act(async () => void (await s.session.openRecentLibrary("/other")));
    await act(async () => release());
    expect(s.session.library!.root).toBe("/other");
  };
  return { s, hold, switchThenRelease };
}

describe("after another Library was opened", () => {
  it("a Prayer read late is not opened in it", async () => {
    const { s, hold, switchThenRelease } = await held("readText");
    hold();
    let opening!: Promise<unknown>;
    await act(async () => void (opening = s.session.openEntry(s.session.sidebarEntries[0]!)));
    await switchThenRelease();
    await act(async () => void (await opening));
    expect(s.session.selectedPath).toBeNull();
    expect(s.session.draftAt(PATH)).toBeUndefined();
    await s.unmount();
  });

  it("a background edit read late changes nothing there", async () => {
    const { s, hold, switchThenRelease } = await held("readText");
    hold();
    let editing!: Promise<string[]>;
    await act(async () => void (editing = s.session.editPrayersAt([{ path: PATH, edit: (p) => withText(p, "from before") }])));
    await switchThenRelease();
    let changed: string[] = [];
    await act(async () => void (changed = await editing));
    expect(changed).toEqual([]);
    expect(s.session.draftAt(PATH)).toBeUndefined();
    expect(s.session.hasUnsaved).toBe(false);
    await s.unmount();
  });

  it("a file read late for a choice is not put there", async () => {
    const { s, hold, switchThenRelease } = await held("readText");
    await s.open(PATH);
    // The first look's read is checked already: the one after it was not.
    hold(1);
    let reading!: Promise<unknown>;
    await act(async () => void (reading = s.session.reloadFromDisk(PATH)));
    await switchThenRelease(() => (s.toolkit.files[PATH] = prayerFileText(samplePrayer("a", "the other's"))));
    await act(async () => void (await reading));
    expect(s.session.sidebarEntries[0]!.title).toBe("the other's");
    expect(s.session.draftAt(PATH)).toBeUndefined();
    expect(s.session.selectedPath).toBeNull();
    await s.unmount();
  });
});

describe("Library settings changed here", () => {
  it("count at once: the manifest of the queued write is kept", async () => {
    const s = await startSession({ [PATH]: prayerFileText(a), "manifest.json": '{"description":"Old"}' });
    await act(async () => void (await s.session.patchLibraryManifest({ description: "New", defaultVariant: { lang: "el", variant: "standard" } })));
    expect(s.session.library!.manifest).toEqual({ description: "New", defaultVariant: { lang: "el", variant: "standard" } });
    await act(async () => void (await s.session.beginCreatePrayer()));
    expect(s.session.createDraft!.variants[0]!.lang).toBe("el");
    await s.unmount();
  });
});

describe("New library, Discard all", () => {
  it("counts first what would be lost for good", async () => {
    const s = await startSession({ [PATH]: prayerFileText(a) });
    await s.open(PATH);
    await act(async () => s.session.updateDraft(withText(s.session.draft!, "typed")));
    await act(async () => void (await s.session.createLibrary({ name: "new", manifest: {} })));
    expect(s.session.pendingLeave?.type).toBe("create-library");
    expect(s.session.unsavedWithoutFile).toBe(0);
    // The file goes while the question is up, and no watcher says so.
    delete s.toolkit.files[PATH];
    let answer: unknown;
    await act(async () => void (answer = await s.session.handleLeaveDiscard()));
    expect(answer).toBeNull();
    expect(s.session.pendingLeave).not.toBeNull();
    expect(s.session.unsavedWithoutFile).toBe(1);
    expect(textOf(s.session.draft!)).toBe("typed");
    await s.unmount();
  });
});

describe("a session that unmounts", () => {
  it("leaves no timer behind", async () => {
    const s = await startSession({ [PATH]: prayerFileText(a) });
    await s.open(PATH);
    vi.useFakeTimers();
    await act(async () => s.session.updateDraft(withText(s.session.draft!, "typed")));
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await s.unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});

it("refuses the whole edit when an open Prayer disappears during another read", async () => {
  const s = await startSession({ [PATH]: prayerFileText(a), "b.json": prayerFileText(samplePrayer("b", "b")) });
  await s.open(PATH);
  const read = s.toolkit.api.readText;
  s.toolkit.api.readText = async (root, path) => {
    if (path === "b.json") await s.session.deleteEntry(s.session.sidebarEntries.find(e => e.path === PATH)!);
    return read(root, path);
  };
  const edit = vi.fn((p: typeof a) => withText(p, "edited"));
  await act(async () => {
    await expect(s.session.editPrayersAt([{ path: PATH, edit }, { path: "b.json", edit }])).rejects.toThrow("a.json");
  });
  expect(edit).not.toHaveBeenCalled();
});

it("checks the original question on a host without a Trash", async () => {
  const s = await startSession({ [PATH]: prayerFileText(a) }, toolkit => { delete toolkit.api.trashText; });
  const entry = s.session.sidebarEntries[0]!;
  await act(async () => s.session.setPendingDelete(entry));
  expect(s.session.pendingDelete?.path).toBe(PATH);
  s.toolkit.files["a.layout.json"] = "new";
  await act(async () => s.session.deleteEntry(entry));
  expect(s.toolkit.files[PATH]).toBe(prayerFileText(a));
  expect(s.toolkit.files["a.layout.json"]).toBe("new");
  expect(s.notices.at(-1)?.message).toContain("changed outside the app");
});
