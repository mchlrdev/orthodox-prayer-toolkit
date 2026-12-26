// @vitest-environment jsdom
/**
 * The same table through the real session: every state of the text's file and
 * of the layout's, with each choice offered pressed. None refuses, none drops
 * work that was not given up, no damaged file is written over and no newer
 * one touched.
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { prayerFileText } from "../src/session/persistPrayer";
import { samplePrayer } from "./helpers";
import { layoutOf, layoutText, marginsOf, startSession, textOf, withText } from "./sessionHarness";

const PATH = "a.json";
const LAYOUT = "a.layout.json";
const BASE = samplePrayer("a", "a");
const MARGIN = layoutText(layoutOf({ marginInside: 10 }));

const TEXT = ["saved", "unsaved", "changed", "gone", "damaged", "newer"] as const;
const LAYOUTS = ["saved", "unsaved", "changed", "gone", "damaged", "newer", "damaged when opened", "newer when opened"] as const;
/** "a volume without": the app can bin, the press finds that this volume cannot. */
const TRASH = ["a Trash", "no Trash", "a volume without Trash"] as const;
type Cell = { text: (typeof TEXT)[number]; layout: (typeof LAYOUTS)[number]; trash: (typeof TRASH)[number] };

const textFiles: Record<string, string | null> = {
  changed: prayerFileText(withText(BASE, "theirs")),
  gone: null,
  damaged: "{ half a prayer",
  newer: JSON.stringify({ ...BASE, formatVersion: 99 }),
};
const layoutFiles: Record<string, string | null> = {
  changed: layoutText(layoutOf({ marginInside: 40 })),
  gone: null,
  damaged: "{ half a layout",
  newer: JSON.stringify({ formatVersion: 99, editions: [] }),
};

let app: Awaited<ReturnType<typeof startSession>> | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  app?.unmount();
  app = null;
  vi.useRealTimers();
});

/** A fresh session in the state of `cell`. */
async function become(cell: Cell) {
  app?.unmount();
  vi.resetModules();
  const opened = cell.layout.endsWith("when opened") ? (cell.layout.startsWith("damaged") ? "damaged" : "newer") : null;
  app = await startSession({ [PATH]: prayerFileText(BASE), [LAYOUT]: opened ? layoutFiles[opened]! : MARGIN });
  if (cell.trash === "no Trash") delete app.toolkit.api.trashText;
  await app.open(PATH);
  await act(async () => app!.session.showPages(true));
  if (cell.text !== "saved") {
    vi.setSystemTime(Date.now() + 2000);
    await act(async () => app!.session.updateDraft(withText(app!.session.draftAt(PATH)!.prayer, "mine")));
  }
  if (cell.layout !== "saved") {
    vi.setSystemTime(Date.now() + 2000);
    await act(async () => app!.drafts.changeLayoutFile("/lib", PATH, () => layoutOf({ marginInside: 20 })));
  }
  // The layout's file first: the pages read it.
  if (cell.layout in layoutFiles) await app.writeLayout(PATH, layoutFiles[cell.layout]!);
  if (cell.text in textFiles) {
    const content = textFiles[cell.text];
    if (content === null) delete app.toolkit.files[PATH];
    else app.toolkit.files[PATH] = content;
    await app.seen(PATH);
  }
  app.toolkit.bin.broken = cell.trash === "a volume without Trash" ? "no-trash" : null;
  // A save finds that out, once for each damaged file, and may say so; the choices then work.
  const damaged = [cell.text, cell.layout].filter((state) => state.startsWith("damaged")).length;
  for (let i = 0; cell.trash === "a volume without Trash" && i < damaged; i++) {
    const s = app.session;
    if (!s.diskConflict && !s.layoutToChoose) await press("save");
    else if (s.choiceWrite) await press("mine");
  }
  app.notices.length = 0;
  app.toolkit.trash.length = 0;
}

const cells: Cell[] = TEXT.flatMap((text) => LAYOUTS.flatMap((layout) => TRASH.map((trash) => ({ text, layout, trash }))));

/** What the session holds and the disk holds, for one look. */
const layoutNow = () => app!.drafts.getLayoutDraft("/lib", PATH);
const draft = () => app!.session.draftAt(PATH);
const inside = () => (layoutNow() ? marginsOf(layoutNow()!.file).inside : undefined);
const onDisk = (path: string) => app!.toolkit.files[path] ?? null;
const unsavedText = () => draft()?.dirty === true;
const unsavedLayout = () => app!.drafts.dirtyLayoutPaths("/lib").includes(PATH);

type Press = "save" | "mine" | "file";
const press = (what: Press) =>
  act(async () => {
    if (what === "save") await app!.session.saveDraft();
    else if (what === "mine") await app!.session.saveMyVersion(PATH);
    else await app!.session.reloadFromDisk(PATH);
  });

function offered(): Press[] {
  const s = app!.session;
  if (!s.diskConflict && !s.layoutToChoose) return unsavedText() || unsavedLayout() ? ["save"] : [];
  return [...(s.choiceWrite ? (["mine"] as const) : []), ...(s.choiceTake ? (["file"] as const) : [])];
}

describe("every conflict state, through the session", () => {
  it.each(cells.map((c) => [`text ${c.text}, layout ${c.layout}, ${c.trash}`, c] as const))("%s", async (_name, cell) => {
    await become(cell);
    const text0 = unsavedText();
    const layout0 = unsavedLayout();
    const presses = offered();
    // Unsaved work always has a way on.
    if (text0 || layout0) expect(presses.length, "no choice").toBeGreaterThan(0);
    const files0 = { [PATH]: onDisk(PATH), [LAYOUT]: onDisk(LAYOUT) };

    for (const what of presses) {
      await become(cell);
      const write = app!.session.choiceWrite.split("+");
      const take = app!.session.choiceTake.split("+");
      const mineInside = inside();
      await press(what);
      // No choice refuses after the press.
      expect(app!.notices.filter((n) => /Cannot|Not saved/.test(n.title)), `${what} refused`).toEqual([]);

      const wrote = what === "save" ? ["text", "layout"] : what === "mine" ? write : [];
      const gave = what === "file" ? take : [];
      // The text.
      if (text0 && wrote.includes("text")) {
        expect(JSON.parse(onDisk(PATH)!).structure[0].translations[0].text, `${what}: my text written`).toBe("mine");
        expect(unsavedText()).toBe(false);
      } else if (text0 && !gave.includes("text")) {
        expect(unsavedText(), `${what}: my text kept`).toBe(true);
        expect(textOf(draft()!.prayer)).toBe("mine");
      }
      // The layout.
      if (layout0 && wrote.includes("layout")) {
        expect(marginsOf(JSON.parse(onDisk(LAYOUT)!)).inside, `${what}: my layout written`).toBe(20);
        expect(unsavedLayout()).toBe(false);
      } else if (layout0 && !gave.includes("layout")) {
        expect(unsavedLayout(), `${what}: my layout kept`).toBe(true);
        expect(inside()).toBe(mineInside);
      }
      // A damaged file is never written over: still there, or in the Trash.
      for (const [path, content] of Object.entries(files0)) {
        if (!content?.startsWith("{ half")) continue;
        const there = onDisk(path) === content || app!.toolkit.trash.some((t) => t.path === path && t.text === content);
        expect(there, `${what}: damaged ${path} kept`).toBe(true);
      }
      // A newer one is never touched.
      for (const [path, content] of Object.entries(files0)) {
        if (content?.includes('"formatVersion":99')) expect(onDisk(path), `${what}: newer ${path}`).toBe(content);
      }
      // No Undo puts given-up edits over a file the app must not write.
      if (cell.layout.startsWith("newer") && gave.includes("layout")) {
        for (let i = 0; i < 4; i++) await act(async () => app!.session.undo());
        for (let i = 0; i < 4; i++) await act(async () => app!.session.redo());
        for (let i = 0; i < 4; i++) await act(async () => app!.session.undo());
        expect(unsavedLayout()).toBe(false);
        if (layoutNow()) expect(inside()).not.toBe(20);
      }
    }
  });
});
