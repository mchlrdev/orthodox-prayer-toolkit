// @vitest-environment jsdom
/**
 * One Undo list for the text, the print layout, restores and what comes from
 * outside: random but seeded sequences against the plain model of one list,
 * with text, margins and conflicts compared after each operation.
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrayerLayoutFile } from "@orthodox-prayer-toolkit/core";
import { prayerFileText } from "../src/session/persistPrayer";
import { samplePrayer } from "./helpers";
import { layoutOf, layoutText, marginsOf, startSession, textOf, withText } from "./sessionHarness";

const NEWER_LAYOUT = JSON.stringify({ formatVersion: 99, editions: [] });
const SEEDS = 150;
const OPS = 120;

function random(seed: number): (n: number) => number {
  let a = seed + 1;
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

type Field = "inside" | "outside";
type Margins = { inside: number | null; outside: number | null };
const NONE: Margins = { inside: null, outside: null };
const same = (a: Margins, b: Margins) => a.inside === b.inside && a.outside === b.outside;
/** The layout file of margins. */
const layoutFor = (m: Margins) =>
  layoutOf({ ...(m.inside === null ? {} : { marginInside: m.inside }), ...(m.outside === null ? {} : { marginOutside: m.outside }) });
/** As the pane does it: the one setting changes, the rest of the file stays. */
const setMargin = (file: PrayerLayoutFile, field: Field, value: number): PrayerLayoutFile => {
  const key = field === "inside" ? "marginInside" : "marginOutside";
  const edition = file.editions[0];
  if (!edition) return layoutOf({ [key]: value });
  return { ...file, editions: [{ ...edition, page: { ...edition.page, [key]: value } }] };
};

/**
 * A step holds the other side of what it changed. `pages`: made on the pages.
 * `alone`: nothing but the margins. `outside`: its Undo takes back what came
 * from outside, and says so.
 */
type Step = { text?: string; margins?: Margins; pages?: true; alone?: true; outside?: true };

/** The plain model: one list, the files as they are, and what was chosen or not yet. */
function model(start: string) {
  const now = { text: start, margins: NONE };
  /** What the draft takes the files to hold. */
  let saved = { text: start, margins: NONE };
  /** What the files hold. */
  const disk = { text: start, margins: NONE };
  const conflict = { text: false, layout: false };
  let done: Step[] = [];
  let undone: Step[] = [];
  /** The last step while typing in the same field still joins it, and since when. */
  let open: string | null = null;
  let at = 0;

  const textUnsaved = () => conflict.text || now.text !== saved.text;
  const layoutUnsaved = () => conflict.layout || !same(now.margins, saved.margins);
  const push = (step: Step) => {
    done.push(step);
    undone = [];
    open = null;
  };
  const join = (key: string, value: Step, within: number) => {
    if (open === key && Date.now() - at <= within) undone = [];
    else push(value);
    open = key;
    at = Date.now();
  };
  const swap = (step: Step) => {
    if (step.text !== undefined) [step.text, now.text] = [now.text, step.text];
    if (step.margins !== undefined) [step.margins, now.margins] = [now.margins, step.margins];
  };
  const listed = () => done.length + undone.length > 0;
  /** Another layout than the list knows takes this one's place: no older one stays. */
  const layoutsLeave = () => {
    if (!listed()) return;
    done = done.filter((step) => !step.alone).map(({ margins: _, ...step }) => step);
    undone = [];
    open = null;
  };
  /** The draft takes the margins of the file. `shown`: the pages see it happen. */
  const takeMargins = (shown: boolean) => {
    const old = now.margins;
    if (!same(old, disk.margins)) {
      const had = listed();
      layoutsLeave();
      if (had && shown) push({ margins: old, pages: true, alone: true, outside: true });
    }
    now.margins = saved.margins = disk.margins;
  };

  return {
    now,
    disk,
    conflict,
    textUnsaved,
    layoutUnsaved,
    text(value: string, key: string) {
      join(`text:${key}`, { text: now.text }, 1500);
      now.text = value;
    },
    layout(field: Field, value: number) {
      if (now.margins[field] === value) return;
      join(`layout:${field}`, { margins: now.margins, pages: true, alone: true }, 700);
      now.margins = { ...now.margins, [field]: value };
    },
    restore(versions: { text?: string; margin?: number }[]) {
      for (const version of versions) {
        const step: Step = {};
        if (version.text !== undefined) [step.text, now.text] = [now.text, version.text];
        const margins = version.margin === undefined ? now.margins : { inside: version.margin, outside: null };
        if (!same(margins, now.margins)) [step.margins, now.margins] = [now.margins, margins];
        if (step.text === undefined && step.margins === undefined) continue;
        push(step.text === undefined ? { ...step, alone: true } : step);
      }
    },
    /** Whether the app says that something from outside was undone. */
    undo(): boolean {
      const step = done.pop();
      if (!step) return false;
      swap(step);
      undone.push(step);
      open = null;
      return step.outside === true;
    },
    redo() {
      const step = undone.pop();
      if (!step) return;
      swap(step);
      done.push(step);
      open = null;
    },
    /** The pages go: their margins stay, and leave the list. */
    leave() {
      const count = done.length + undone.length;
      done = done.filter((step) => !step.pages);
      undone = undone.filter((step) => !step.pages);
      if (count !== done.length + undone.length) open = null;
    },
    save() {
      if (conflict.text || conflict.layout) return;
      if (textUnsaved()) disk.text = saved.text = now.text;
      if (layoutUnsaved()) disk.margins = saved.margins = now.margins;
    },
    /** "Use the file" over a damaged layout file: the text's part only. */
    useText() {
      if (!conflict.text) return;
      push({ text: now.text, outside: true });
      now.text = saved.text = disk.text;
      conflict.text = false;
    },
    /** The Prayer's file holds no Prayer: the draft waits, whatever was unsaved. */
    damagePrayer() {
      const was = conflict.text;
      conflict.text = true;
      /** The same file is back. */
      return () => {
        conflict.text = was;
      };
    },
    /** "Use the file" over a newer app's layout file: mine goes for good. */
    useNewer() {
      layoutsLeave();
      now.margins = saved.margins = disk.margins = NONE;
      this.useText();
      conflict.layout = false;
    },
    /** A file the app reads again takes the newer one's place: no step. */
    readable(margins: Margins) {
      layoutsLeave();
      now.margins = saved.margins = disk.margins = margins;
    },
    /** "Save my version": mine are written, whatever the files hold. */
    saveMine() {
      if (textUnsaved()) disk.text = saved.text = now.text;
      disk.margins = saved.margins = now.margins;
      conflict.text = conflict.layout = false;
    },
    outsideText(value: string) {
      disk.text = value;
      if (textUnsaved()) {
        conflict.text = true;
        return;
      }
      if (listed()) push({ text: now.text, outside: true });
      now.text = saved.text = value;
    },
    outsideLayout(margins: Margins, shown: boolean) {
      disk.margins = margins;
      if (layoutUnsaved()) conflict.layout = true;
      else takeMargins(shown);
    },
    useFile() {
      const mine = conflict.layout ? now.margins : undefined;
      if (mine) {
        if (!same(mine, disk.margins)) layoutsLeave();
        now.margins = saved.margins = disk.margins;
      }
      if (conflict.text) push({ text: now.text, ...(mine ? { margins: mine } : {}), outside: true });
      else if (mine) push({ margins: mine, alone: true, outside: true });
      if (conflict.text) now.text = saved.text = disk.text;
      conflict.text = conflict.layout = false;
    },
    discard(shown: boolean) {
      if (layoutUnsaved()) {
        // The file as it is now, chosen by the user: no step.
        if (!same(now.margins, disk.margins)) layoutsLeave();
        now.margins = saved.margins = disk.margins;
        conflict.layout = false;
      }
      // An unsaved draft is dropped, and the file read anew.
      if (textUnsaved()) {
        now.text = saved.text = disk.text;
        conflict.text = false;
        done = [];
        undone = [];
        open = null;
      }
      // The pages read the layout file again.
      if (!same(saved.margins, disk.margins)) takeMargins(shown);
    },
  };
}

const OP = [
  "text", "text", "layout", "layout", "layout", "restore", "pages", "undo", "undo", "undo", "undo", "redo", "redo", "redo",
  "save", "save", "save", "outsideText", "outsideLayout", "useFile", "useFile", "damaged", "saveOverDamaged", "damagedPrayer", "newerLayout", "discard",
] as const;

describe("one Undo list for text, print layout, restores and outside changes", () => {
  let app: Awaited<ReturnType<typeof startSession>>;
  const files = Object.fromEntries(
    Array.from({ length: SEEDS }, (_, i) => [`p${i}.json`, prayerFileText(samplePrayer(`p${i}`, `p${i}`))]),
  );

  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ["Date"] });
    app = await startSession(files);
  });
  afterEach(() => {
    app.unmount();
    vi.useRealTimers();
  });

  it("matches the plain single list after every operation", async () => {
    const counts: Record<string, number> = {};
    for (let seed = 0; seed < SEEDS; seed++) {
      const path = `p${seed}.json`;
      const layoutPath = `p${seed}.layout.json`;
      await act(async () => app.session.showPages(false));
      await app.open(path);
      const pick = random(seed);
      const expected = model("Herr, erbarme dich.");
      const log: string[] = [];
      /** With the keys in the order the app reads them in: "unsaved" goes by the file's text. */
      const ordered = (file: PrayerLayoutFile) => app.drafts.parseLayout(JSON.stringify(file)).file;
      const prayer = () => app.session.draftAt(path)!.prayer;
      const layout = () => app.drafts.getLayoutDraft("/lib", path)!;
      const shown = () => ({
        text: textOf(prayer()),
        margins: marginsOf(layout().file),
        textConflict: app.session.draftAt(path)!.diskConflict !== undefined,
        layoutConflict: layout().conflict === true,
      });
      let pages = false;
      let typed = 0;
      let key = "";

      for (let i = 0; i < OPS; i++) {
        const op = OP[pick(OP.length)]!;
        const joins = pick(3) === 0;
        vi.setSystemTime(Date.now() + (joins && (op === "text" || op === "layout") ? 100 : 2000));
        const conflicted = expected.conflict.text || expected.conflict.layout;
        const unsaved = expected.textUnsaved() || expected.layoutUnsaved();
        if (op === "text") {
          const value = `t${++typed}`;
          if (!joins || !key) key = `field-${typed}`;
          act(() => app.session.updateDraft(withText(prayer(), value), { coalesceKey: key }));
          expected.text(value, key);
        } else if (op === "layout") {
          // Margins change on the pages only.
          if (!pages) continue;
          const field: Field = pick(3) === 0 ? "outside" : "inside";
          const value = 10 + pick(8);
          act(() => app.drafts.changeLayoutFile("/lib", path, (file) => ordered(setMargin(file, field, value))));
          expected.layout(field, value);
        } else if (op === "restore") {
          if (conflicted) continue;
          const versions = Array.from({ length: 1 + pick(2) }, () => {
            const what = pick(3);
            return { ...(what !== 1 ? { text: `r${++typed}` } : {}), ...(what !== 0 ? { margin: 40 + pick(9) } : {}) };
          });
          const disk = app.toolkit.files[path]!;
          act(
            () =>
              void app.session.restoreUnsaved(path, disk, {
                versions: versions.map((v) => ({
                  ...(v.text !== undefined ? { text: withText(prayer(), v.text) } : {}),
                  ...(v.margin !== undefined ? { layout: ordered(layoutFor({ inside: v.margin, outside: null })) } : {}),
                })),
                asBefore: (text) => text === disk,
                base: null,
                layoutFile: { disk: app.toolkit.files[layoutPath] ?? null, asBefore: true, base: null },
              }),
          );
          expected.restore(versions);
        } else if (op === "pages") {
          pages = !pages;
          act(() => app.session.showPages(pages));
          if (!pages) expected.leave();
        } else if (op === "undo" || op === "redo") {
          app.notices.length = 0;
          act(() => app.session[op]());
          const outside = op === "undo" ? expected.undo() : (expected.redo(), false);
          expect(app.notices.map((n) => n.title), `seed ${seed}: ${log.join(" ")} ${op}`).toEqual(
            outside ? ["Change from outside undone"] : [],
          );
        } else if (op === "save") {
          if (!unsaved) continue;
          await act(async () => void (await app.session.saveDraft()));
          expected.save();
        } else if (op === "outsideText") {
          const value = `o${++typed}`;
          await app.write(path, withText(prayer(), value));
          expected.outsideText(value);
        } else if (op === "outsideLayout") {
          // Within what a layout may hold (5 to 60 mm); each write is another text.
          const margins = { inside: 30 + (++typed % 30), outside: null };
          await app.writeLayout(path, layoutText(layoutFor(margins)) + "\n".repeat(typed));
          expected.outsideLayout(margins, pages);
        } else if (op === "useFile") {
          if (!conflicted) continue;
          await act(async () => app.session.reloadFromDisk(path));
          expected.useFile();
        } else if (op === "damaged") {
          if (!expected.layoutUnsaved()) continue;
          const good = app.toolkit.files[layoutPath] ?? null;
          await app.writeLayout(path, "{ broken");
          app.notices.length = 0;
          await act(async () => app.session.reloadFromDisk(path));
          // Only a text in conflict can be taken; the damaged layout file never.
          expect(app.notices.map((n) => n.title), log.join(" ")).toEqual(expected.conflict.text ? [] : ["Cannot use the file"]);
          expected.useText();
          expect(app.toolkit.files[layoutPath]).toBe("{ broken");
          // Repaired: everything is as before the file broke, a conflict too.
          await app.writeLayout(path, good);
        } else if (op === "saveOverDamaged") {
          if (!expected.layoutUnsaved()) continue;
          const broken = `{ broken ${++typed}`;
          await app.writeLayout(path, broken);
          await act(async () => app.session.saveMyVersion(path));
          // The damaged file is in the Trash, never written over; mine took its place.
          expect(app.toolkit.trash.at(-1), log.join(" ")).toEqual({ path: layoutPath, text: broken });
          expected.saveMine();
          const written = app.toolkit.files[layoutPath];
          expect(written === undefined ? NONE : marginsOf(JSON.parse(written) as PrayerLayoutFile), log.join(" ")).toEqual(
            expected.disk.margins,
          );
          expect(textOf(JSON.parse(app.toolkit.files[path]!)), log.join(" ")).toBe(expected.disk.text);
        } else if (op === "damagedPrayer") {
          if (!unsaved) continue;
          const good = app.toolkit.files[path]!;
          const broken = `{ half ${++typed}`;
          app.toolkit.files[path] = broken;
          await app.seen(path);
          const repaired = expected.damagePrayer();
          expect(shown().textConflict, log.join(" ")).toBe(true);
          expect(shown().text, log.join(" ")).toBe(expected.now.text);
          if (pick(2) === 0) {
            await act(async () => app.session.saveMyVersion(path));
            expect(app.toolkit.trash.at(-1), log.join(" ")).toEqual({ path, text: broken });
            expected.saveMine();
            expect(textOf(JSON.parse(app.toolkit.files[path]!)), log.join(" ")).toBe(expected.disk.text);
          } else {
            app.toolkit.files[path] = good;
            await app.seen(path);
            repaired();
          }
        } else if (op === "newerLayout") {
          if (!expected.layoutUnsaved()) continue;
          const good = app.toolkit.files[layoutPath] ?? null;
          await app.writeLayout(path, NEWER_LAYOUT);
          if (pick(2) === 0) {
            await act(async () => app.session.reloadFromDisk(path));
            expected.useNewer();
            expect(shown().margins, log.join(" ")).toEqual(NONE);
            expect(app.toolkit.files[layoutPath]).toBe(NEWER_LAYOUT);
            // Another program writes a layout this app reads again.
            const margins = { inside: 30 + (++typed % 30), outside: null };
            await app.writeLayout(path, layoutText(layoutFor(margins)) + "\n".repeat(typed));
            expected.readable(margins);
          } else await app.writeLayout(path, good);
        } else {
          if (!unsaved) continue;
          await act(async () => app.session.requestReloadLibrary());
          await act(async () => void (await app.session.handleLeaveDiscard()));
          await act(async () => app.drafts.loadLayout("/lib", path));
          expected.discard(pages);
        }
        counts[op] = (counts[op] ?? 0) + 1;
        log.push(joins && (op === "text" || op === "layout") ? `${op}+` : op);
        expect(shown(), `seed ${seed}: ${log.join(" ")}`).toEqual({
          ...expected.now,
          textConflict: expected.conflict.text,
          layoutConflict: expected.conflict.layout,
        });
      }
    }
    expect(Object.keys(counts).sort()).toEqual([...new Set(OP)].sort());
    for (const [op, count] of Object.entries(counts)) expect(count, op).toBeGreaterThan(100);
  }, 120_000);

  it("shows a text that changed on disk going, before a margin made under it can be undone", async () => {
    await app.open("p0.json");
    act(() => {
      app.session.showPages(true);
      app.drafts.changeLayoutFile("/lib", "p0.json", () => layoutOf({ marginInside: 25 }));
    });
    await app.write("p0.json", withText(samplePrayer("p0", "p0"), "from outside"));
    const shown = () => [textOf(app.session.draftAt("p0.json")!.prayer), marginsOf(app.drafts.getLayoutDraft("/lib", "p0.json")!.file).inside];
    act(() => app.session.undo()); // what came from outside
    expect(shown()).toEqual(["Herr, erbarme dich.", 25]);
    act(() => app.session.undo()); // the margin
    expect(shown()).toEqual(["Herr, erbarme dich.", null]);
    act(() => {
      app.session.redo();
      app.session.redo();
    });
    expect(shown()).toEqual(["from outside", 25]);
  });

  it("forgets the margins of the pages when the layout is read from its file again", async () => {
    await app.open("p0.json");
    act(() => {
      app.session.updateDraft(withText(app.session.draftAt("p0.json")!.prayer, "typed"));
      app.session.showPages(true);
    });
    act(() => app.drafts.changeLayoutFile("/lib", "p0.json", () => layoutOf({ marginInside: 25 })));
    await act(async () => app.drafts.reloadLayout("/lib", "p0.json"));
    act(() => app.session.undo());
    // The text's step is next: the margin of the file stays.
    expect([textOf(app.session.draftAt("p0.json")!.prayer), marginsOf(app.drafts.getLayoutDraft("/lib", "p0.json")!.file).inside]).toEqual([
      "Herr, erbarme dich.",
      null,
    ]);
  });

  it("does not take a margin for the text change of a caller by path", async () => {
    await app.open("p0.json");
    const text = () => textOf(app.session.draftAt("p0.json")!.prayer);
    act(() => {
      app.session.updateDraft(withText(app.session.draftAt("p0.json")!.prayer, "typed"));
      app.session.showPages(true);
      app.drafts.changeLayoutFile("/lib", "p0.json", () => layoutOf({ marginInside: 25 }));
    });
    let stepped = true;
    act(() => void (stepped = app.session.stepPrayerAt("p0.json", "undo")));
    expect(stepped).toBe(false);
    expect([text(), marginsOf(app.drafts.getLayoutDraft("/lib", "p0.json")!.file).inside]).toEqual(["typed", 25]);
  });
});
