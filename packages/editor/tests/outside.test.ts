// @vitest-environment jsdom
/** Content the user did not make in this session, and what Undo, Redo and Save then do with it. */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { prayerFileText } from "../src/session/persistPrayer";
import { samplePrayer } from "./helpers";
import { layoutOf, layoutText, marginsOf, startSession, textOf, withText } from "./sessionHarness";

const PATH = "a.json";
const LAYOUT = "a.layout.json";
const file = prayerFileText(samplePrayer("a", "a"));

/** Two Blocks, so that another program can change the one the user did not. */
const two = (first: string, second: string): Prayer => {
  const prayer = withText(samplePrayer("a", "a"), first);
  prayer.structure.push({ id: "b2", kind: "verse", translations: [{ lang: "de", variant: "standard", text: second }] });
  return prayer;
};
const texts = (prayer: Prayer) => prayer.structure.map((b) => b.translations![0]!.text);

let app: Awaited<ReturnType<typeof startSession>> | null = null;
async function start(files: Record<string, string> = { [PATH]: file }) {
  app = await startSession(files);
  await app.open(PATH);
  return app;
}
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  app?.unmount();
  app = null;
  vi.useRealTimers();
});
const later = () => vi.setSystemTime(Date.now() + 2000);

const prayer = () => app!.session.draftAt(PATH)!.prayer;
const margins = () => marginsOf(app!.drafts.getLayoutDraft("/lib", PATH)!.file);
const onDisk = () => JSON.parse(app!.toolkit.files[PATH]!) as Prayer;
const save = () => act(async () => void (await app!.session.saveDraft()));
const undo = () => act(() => app!.session.undo());
const redo = () => act(() => app!.session.redo());
const type = (text: string) => {
  later();
  return act(() => app!.session.updateDraft(withText(prayer(), text)));
};
const margin = (page: { marginInside?: number; marginOutside?: number }) => {
  later();
  return act(() => app!.drafts.changeLayoutFile("/lib", PATH, () => layoutOf(page)));
};
const pages = (shown: boolean) => act(() => app!.session.showPages(shown));

describe("content from outside", () => {
  it("is not taken away by Redo: A changed and undone, B changed outside", async () => {
    await start({ [PATH]: prayerFileText(two("A", "B")) });
    await type("A mine");
    await undo();
    await app!.write(PATH, two("A", "B theirs"));
    expect(texts(prayer())).toEqual(["A", "B theirs"]);
    await redo();
    expect(texts(prayer())).toEqual(["A", "B theirs"]);
    await save();
    expect(texts(onDisk())).toEqual(["A", "B theirs"]);
    // It is a step of its own: Undo shows it go, and Redo brings it back.
    await undo();
    expect(texts(prayer())).toEqual(["A", "B"]);
    await redo();
    expect(texts(prayer())).toEqual(["A", "B theirs"]);
  });

  it("is no step where the Prayer has no history", async () => {
    await start({ [PATH]: prayerFileText(two("A", "B")) });
    await app!.write(PATH, two("A", "B theirs"));
    await undo();
    expect(texts(prayer())).toEqual(["A", "B theirs"]);
    expect(app!.session.dirty).toBe(false);
  });

  it("is a layout no older step reaches over, in the text view", async () => {
    await start();
    await pages(true);
    await margin({ marginInside: 20 });
    await pages(false);
    await act(() => void app!.session.restoreUnsaved(PATH, app!.toolkit.files[PATH]!, {
      versions: [{ text: withText(prayer(), "restored"), layout: layoutOf({ marginInside: 30 }) }],
      asBefore: () => true,
      base: null,
      layoutFile: { disk: null, asBefore: true, base: null },
    }));
    await save();
    await app!.writeLayout(PATH, layoutText(layoutOf({ marginInside: 40 })));
    expect(margins().inside).toBe(40);
    await undo(); // the restored text
    expect(textOf(prayer())).toBe("Herr, erbarme dich.");
    expect(margins().inside).toBe(40);
  });

  it("is a step on the pages for the layout, and ends Redo", async () => {
    await start();
    await pages(true);
    await type("mine");
    await margin({ marginInside: 20 });
    await save();
    await undo();
    await save();
    await app!.writeLayout(PATH, layoutText(layoutOf({ marginInside: 40 })));
    await redo();
    expect(margins().inside).toBe(40);
    await undo(); // what came from outside, seen on the pages
    expect(margins().inside).toBeNull();
    await redo();
    expect(margins().inside).toBe(40);
  });

  it("one \"Use the file\" takes a text and a layout, one Undo brings both back", async () => {
    await start();
    await pages(true);
    await type("mine");
    await margin({ marginInside: 20 });
    await pages(false);
    await app!.write(PATH, withText(prayer(), "theirs"));
    await app!.writeLayout(PATH, layoutText(layoutOf({ marginInside: 40 })));
    await act(async () => app!.session.reloadFromDisk(PATH));
    expect([textOf(prayer()), margins().inside]).toEqual(["theirs", 40]);
    expect(app!.session.draftAt(PATH)!.diskConflict).toBeUndefined();
    expect(app!.drafts.getLayoutDraft("/lib", PATH)!.conflict).toBeFalsy();
    expect(app!.session.dirty).toBe(false);
    await undo();
    expect([textOf(prayer()), margins().inside]).toEqual(["mine", 20]);
    await redo();
    expect([textOf(prayer()), margins().inside]).toEqual(["theirs", 40]);
  });
});

const BROKEN = "{ broken";
const NEWER = JSON.stringify({ formatVersion: 99, editions: [] });
const layout = () => app!.drafts.getLayoutDraft("/lib", PATH)!;
const said = () => app!.notices.map((n) => [n.title, n.message]);
const saveMine = () => act(async () => app!.session.saveMyVersion(PATH));
const useFile = () => act(async () => app!.session.reloadFromDisk(PATH));

/** Unsaved text and margins, then the layout file turns into `content`. */
async function mineOver(content: string) {
  await start();
  await pages(true);
  await type("mine");
  await margin({ marginInside: 20 });
  await app!.writeLayout(PATH, content);
  expect(layout().conflict).toBe(true);
  app!.notices.length = 0;
}
/** Nothing on disk or in the session differs from before the press. */
function untouched(before: object, content: string) {
  expect(layout()).toEqual(before);
  expect(margins().inside).toBe(20);
  expect(app!.toolkit.files[LAYOUT]).toBe(content);
  expect(app!.toolkit.trash).toEqual([]);
  expect(onDisk()).toEqual(samplePrayer("a", "a"));
  expect(app!.session.dirty).toBe(true);
}

describe("a damaged layout file over unsaved margins", () => {
  it('"Save my version" moves it to the Trash, then writes mine', async () => {
    await mineOver(BROKEN);
    app!.toolkit.log.length = 0;
    await saveMine();
    expect(said().map(([title]) => title)).toEqual(["Saved"]);
    expect(app!.toolkit.trash).toEqual([{ path: LAYOUT, text: BROKEN }]);
    expect(app!.toolkit.log).toEqual([`trash ${LAYOUT}`, LAYOUT, PATH]);
    expect(marginsOf(JSON.parse(app!.toolkit.files[LAYOUT]!)).inside).toBe(20);
    expect(textOf(onDisk())).toBe("mine");
    expect(app!.session.dirty).toBe(false);
  });

  it('"Use the file" is not offered, and pressed anyway changes nothing', async () => {
    await mineOver(BROKEN);
    expect([app!.session.choiceWrite, app!.session.choiceTake]).toEqual(["text+layout", ""]);
    const before = { ...layout() };
    await useFile();
    expect(said().map(([title]) => title)).toEqual(["Cannot use the file"]);
    untouched(before, BROKEN);
  });

  for (const [how, why] of [
    ["no-trash", "There is no Trash for it."],
    ["throws", "It is in use."],
  ] as const) {
    it(`a Trash that fails (${how}) refuses the save and changes nothing`, async () => {
      await mineOver(BROKEN);
      const before = { ...layout() };
      app!.toolkit.bin.broken = how;
      await saveMine();
      expect(said()).toEqual([["Cannot save", expect.stringContaining(why)]]);
      // A disk without a Trash: the choice left is to give the layout's edits up.
      const noTrash = how === "no-trash";
      untouched(noTrash ? { ...before, noTrash: true } : before, BROKEN);
      expect([app!.session.choiceWrite, app!.session.choiceTake]).toEqual(noTrash ? ["text", "layout"] : ["text+layout", ""]);
    });
  }

  it("a write that fails after the Trash leaves the edits unsaved", async () => {
    await mineOver(BROKEN);
    app!.toolkit.failWrites.add(LAYOUT);
    await saveMine();
    expect(said()).toEqual([["Not saved", expect.stringContaining("disk full")]]);
    expect(app!.toolkit.trash).toEqual([{ path: LAYOUT, text: BROKEN }]);
    expect(app!.toolkit.files[LAYOUT]).toBeUndefined();
    expect(margins().inside).toBe(20);
    expect(layout().conflict).toBeFalsy();
    expect(app!.drafts.dirtyLayoutPaths("/lib")).toEqual([PATH]);
    expect(onDisk()).toEqual(samplePrayer("a", "a"));
    app!.toolkit.failWrites.clear();
    await save();
    expect(marginsOf(JSON.parse(app!.toolkit.files[LAYOUT]!)).inside).toBe(20);
    expect(app!.session.dirty).toBe(false);
  });

  it("nothing goes to the Trash when the text cannot be saved", async () => {
    // A broken styles file holds back the save of a Prayer in the old format.
    const old = samplePrayer("a", "a");
    old.structure[0]!.kind = "tone-label";
    const written = prayerFileText(old);
    await start({ [PATH]: written, ".orthodox-prayer-toolkit/styles.json": "[]" });
    await pages(true);
    await type("mine");
    await margin({ marginInside: 20 });
    await app!.writeLayout(PATH, BROKEN);
    app!.notices.length = 0;
    const before = { ...layout() };
    await saveMine();
    expect(said().map(([title]) => title)).toEqual(["Cannot save"]);
    expect(layout()).toEqual(before);
    expect(app!.toolkit.files[PATH]).toBe(written);
    expect(app!.toolkit.files[LAYOUT]).toBe(BROKEN);
    expect(app!.toolkit.trash).toEqual([]);
  });
});

describe("a layout file from a newer app over unsaved margins", () => {
  it('"Save my version" writes the text and leaves the layout, "Use the file" gives it up', async () => {
    await mineOver(NEWER);
    expect([app!.session.choiceWrite, app!.session.choiceTake, app!.session.choiceForGood]).toEqual(["text", "layout", true]);
    await saveMine();
    expect(said().map(([title]) => title)).toEqual(["Saved"]);
    expect(textOf(onDisk())).toBe("mine");
    expect(app!.toolkit.files[LAYOUT]).toBe(NEWER);
    expect(margins().inside).toBe(20);
    expect(app!.drafts.hasDirtyLayouts()).toBe(true);
    app!.notices.length = 0;
    await useFile();
    expect(said()).toEqual([]);
    expect(app!.drafts.hasDirtyLayouts()).toBe(false);
    // No Undo brings the margins back over the newer file.
    for (let i = 0; i < 3; i++) await undo();
    expect(margins().inside).toBeNull();
    expect(app!.toolkit.files[LAYOUT]).toBe(NEWER);
  });
});

describe("a damaged layout file and no edits", () => {
  it("stays until a change on the pages is saved, then goes to the Trash", async () => {
    await start({ [PATH]: file, [LAYOUT]: BROKEN });
    await pages(true);
    expect(app!.drafts.hasDirtyLayouts()).toBe(false);
    await save();
    expect(app!.toolkit.files[LAYOUT]).toBe(BROKEN);
    expect(app!.toolkit.trash).toEqual([]);
    await margin({ marginInside: 20 });
    expect(app!.drafts.hasDirtyLayouts()).toBe(true);
    await save();
    expect(app!.toolkit.trash).toEqual([{ path: LAYOUT, text: BROKEN }]);
    expect(marginsOf(JSON.parse(app!.toolkit.files[LAYOUT]!)).inside).toBe(20);
    expect(app!.drafts.hasDirtyLayouts()).toBe(false);
  });

  it("is left alone by an app that cannot move to the Trash", async () => {
    await start({ [PATH]: file, [LAYOUT]: BROKEN });
    delete app!.toolkit.api.trashText;
    await app!.writeLayout(PATH, "{ broken too");
    await pages(true);
    await margin({ marginInside: 20 });
    expect(app!.drafts.hasDirtyLayouts()).toBe(false);
    expect(app!.toolkit.files[LAYOUT]).toBe("{ broken too");
  });

  it("takes a restored layout, and the save moves it to the Trash", async () => {
    await start({ [PATH]: file, [LAYOUT]: BROKEN });
    await act(() => void app!.session.restoreUnsaved(PATH, file, {
      versions: [{ text: samplePrayer("a", "a"), layout: layoutOf({ marginInside: 30 }) }],
      asBefore: () => true,
      base: null,
      layoutFile: { disk: BROKEN, asBefore: true, base: null },
    }));
    expect(margins().inside).toBe(30);
    await save();
    expect(app!.toolkit.trash).toEqual([{ path: LAYOUT, text: BROKEN }]);
    expect(marginsOf(JSON.parse(app!.toolkit.files[LAYOUT]!)).inside).toBe(30);
  });
});

describe("Undo that takes back a change from outside", () => {
  const OUTSIDE = [["Change from outside undone", ""]];

  it("says so, once, and nothing for Redo or an own change", async () => {
    await start({ [PATH]: prayerFileText(two("A", "B")) });
    await type("A mine");
    await undo();
    await app!.write(PATH, two("A", "B theirs"));
    app!.notices.length = 0;
    await undo();
    expect(said()).toEqual(OUTSIDE);
    app!.notices.length = 0;
    await redo();
    expect(said()).toEqual([]);
    later();
    await act(() => app!.session.updateDraft(two("A mine", "B theirs")));
    await undo();
    expect(said()).toEqual([]);
  });

  it("says so for a layout on the pages", async () => {
    await start();
    await pages(true);
    await margin({ marginInside: 20 });
    await save();
    await app!.writeLayout(PATH, layoutText(layoutOf({ marginInside: 40 })));
    app!.notices.length = 0;
    await undo();
    expect(said()).toEqual(OUTSIDE);
    app!.notices.length = 0;
    await redo();
    await undo();
    expect(said()).toEqual(OUTSIDE);
  });

  it('says so after "Use the file", for text and for a layout alone', async () => {
    await start();
    await type("mine");
    await app!.write(PATH, withText(prayer(), "theirs"));
    await useFile();
    app!.notices.length = 0;
    await undo();
    expect(said()).toEqual(OUTSIDE);
    await save();
    await pages(true);
    await margin({ marginInside: 20 });
    await pages(false);
    await app!.writeLayout(PATH, layoutText(layoutOf({ marginInside: 40 })));
    await useFile();
    app!.notices.length = 0;
    await undo();
    expect(said()).toEqual(OUTSIDE);
  });
});

describe("leaving with unsaved work", () => {
  it("counts the Prayers a discard would lose for good: their file is no Prayer to go back to", async () => {
    await start({ [PATH]: file, "b.json": prayerFileText(samplePrayer("b", "b")) });
    await type("mine");
    expect(app!.session.unsavedWithoutFile).toBe(0);
    app!.toolkit.files[PATH] = "{ half";
    await app!.seen(PATH);
    expect(app!.session.unsavedWithoutFile).toBe(1);
  });

  it('"Discard all" takes the layout the file holds now, not the one last read', async () => {
    await start();
    await pages(true);
    await margin({ marginInside: 20 });
    await app!.writeLayout(PATH, layoutText(layoutOf({ marginInside: 40 })));
    await act(async () => app!.session.requestReloadLibrary());
    app!.toolkit.files[LAYOUT] = layoutText(layoutOf({ marginInside: 50 }));
    await act(async () => void (await app!.session.handleLeaveDiscard()));
    expect(margins().inside).toBe(50);
    expect(app!.drafts.hasDirtyLayouts()).toBe(false);
  });

  it("says the system's word for the Trash", async () => {
    await start();
    app!.toolkit.api.trashName = "Recycle Bin";
    app!.toolkit.bin.broken = "no-trash";
    await pages(true);
    await margin({ marginInside: 20 });
    await app!.writeLayout(PATH, BROKEN);
    app!.notices.length = 0;
    await saveMine();
    expect(said()[0]![1]).toContain("could not be moved to the Recycle Bin. There is no Recycle Bin for it.");
  });
});

describe("an edit of several Prayers at once", () => {
  const two = { [PATH]: file, "b.json": prayerFileText(samplePrayer("b", "b")) };
  const changes = () => [PATH, "b.json"].map((path) => ({ path, edit: (p: Prayer) => withText(p, "theirs") }));

  it("changes none when a file cannot be read, and all the others where asked to", async () => {
    await start(two);
    delete app!.toolkit.files["b.json"];
    let failed = "";
    await act(async () => app!.session.editPrayersAt(changes()).then(() => {}, (err: Error) => void (failed = err.message)));
    expect(failed).toContain("Missing file");
    expect(textOf(prayer())).toBe("Herr, erbarme dich.");
    await act(async () => void (await app!.session.editPrayersAt(changes(), undefined, { skipUnreadable: true })));
    expect(textOf(prayer())).toBe("theirs");
  });

  it("treats a file that is no Prayer like one that cannot be read", async () => {
    await start(two);
    app!.toolkit.files["b.json"] = "{";
    await act(async () => void (await expect(app!.session.editPrayersAt(changes())).rejects.toThrow("b.json")));
    expect(textOf(prayer())).toBe("Herr, erbarme dich.");
    await act(async () => void (await app!.session.editPrayersAt(changes(), undefined, { skipUnreadable: true })));
    expect(textOf(prayer())).toBe("theirs");
  });
});

describe("the one Undo list", () => {
  it("\"Discard all\" leaves no layout step of the pages behind", async () => {
    await start();
    await type("mine");
    await save();
    await pages(true);
    await margin({ marginInside: 20 });
    await act(async () => app!.session.requestReloadLibrary());
    await act(async () => void (await app!.session.handleLeaveDiscard()));
    expect(margins().inside).toBeNull();
    await undo(); // the text
    expect(margins().inside).toBeNull();
    expect(textOf(prayer())).toBe("Herr, erbarme dich.");
  });

  it("two print settings changed at once are two steps", async () => {
    await start();
    await pages(true);
    await margin({ marginInside: 20 });
    act(() => app!.drafts.changeLayoutFile("/lib", PATH, () => layoutOf({ marginInside: 20, marginOutside: 15 })));
    await undo();
    expect(margins()).toEqual({ inside: 20, outside: null });
  });

  it("a margin made while a Kind rename writes keeps the new name in its step", async () => {
    const own: Prayer = { ...samplePrayer("a", "a"), kinds: [{ id: "old-kind" }] };
    own.structure[0]!.kind = "old-kind";
    await start({ [PATH]: prayerFileText(own) });
    const layout = (inside?: number) =>
      ({ formatVersion: 1, editions: [{ id: "main", name: "Main", page: { marginInside: inside }, kinds: { "old-kind": { size: 12 } } }] }) as never;
    await pages(true);
    await act(() => app!.drafts.changeLayoutFile("/lib", PATH, () => layout()));
    await save();
    // The write of the Prayer waits, and a margin is made meanwhile.
    let release!: () => void;
    const replace = app!.toolkit.api.replaceText;
    app!.toolkit.api.replaceText = async (root, path, expected, content) => {
      if (path === PATH) await new Promise<void>((resolve) => (release = resolve));
      return replace(root, path, expected, content);
    };
    let renamed!: Promise<unknown>;
    await act(async () => {
      renamed = app!.session.requestKindRename("old-kind", "new-kind");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    if (app!.session.pendingKindRename) {
      await act(async () => {
        renamed = app!.session.confirmKindRename();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
    later();
    await act(() =>
      app!.drafts.changeLayoutFile("/lib", PATH, (f) => ({ ...f, editions: f.editions.map((e) => ({ ...e, page: { marginInside: 25 } })) })),
    );
    await act(async () => {
      release();
      await renamed;
    });
    expect(Object.keys(app!.drafts.getLayoutDraft("/lib", PATH)!.file.editions[0]!.kinds!)).toEqual(["new-kind"]);
    await undo();
    expect(margins().inside).toBeNull();
    expect(Object.keys(app!.drafts.getLayoutDraft("/lib", PATH)!.file.editions[0]!.kinds!)).toEqual(["new-kind"]);
  });

  it("a Kind rename that finds the file changed outside does not let Redo undo that", async () => {
    const own: Prayer = { ...two("A", "B"), kinds: [{ id: "old-kind" }] };
    own.structure[1]!.kind = "old-kind";
    await start({ [PATH]: prayerFileText(own) });
    await type("A mine");
    await undo();
    // Changed outside, and the watcher has not told yet.
    const theirs = structuredClone(own);
    theirs.structure[1]!.translations![0]!.text = "B theirs";
    app!.toolkit.files[PATH] = prayerFileText(theirs);
    await act(async () => app!.session.requestKindRename("old-kind", "new-kind"));
    if (app!.session.pendingKindRename) await act(async () => app!.session.confirmKindRename());
    expect(texts(prayer())).toEqual(["A", "B theirs"]);
    await redo();
    expect(texts(prayer())).toEqual(["A", "B theirs"]);
  });

  it("typing while a Kind rename writes a file changed outside is a conflict, not a silent overwrite", async () => {
    const own: Prayer = { ...two("A", "B"), kinds: [{ id: "old-kind" }] };
    own.structure[1]!.kind = "old-kind";
    await start({ [PATH]: prayerFileText(own) });
    const theirs = structuredClone(own);
    theirs.structure[1]!.translations![0]!.text = "B theirs";
    app!.toolkit.files[PATH] = prayerFileText(theirs);
    let release!: () => void;
    const replace = app!.toolkit.api.replaceText;
    app!.toolkit.api.replaceText = async (root, path, expected, content) => {
      if (path === PATH) await new Promise<void>((resolve) => (release = resolve));
      return replace(root, path, expected, content);
    };
    let renamed!: Promise<unknown>;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    await act(async () => {
      renamed = app!.session.requestKindRename("old-kind", "new-kind");
      await settle();
    });
    if (app!.session.pendingKindRename) {
      await act(async () => {
        renamed = app!.session.confirmKindRename();
        await settle();
      });
    }
    await type("A mine");
    await act(async () => {
      release();
      await renamed;
    });
    expect(app!.session.draftAt(PATH)!.diskConflict).toBe("changed");
    await save();
    expect(texts(onDisk())).toEqual(["A", "B theirs"]);
    expect(texts(prayer())).toEqual(["A mine", "B"]);
  });
});
