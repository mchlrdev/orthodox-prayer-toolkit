import { EMPTY_LAYOUT_FILE, type Prayer, type PrayerLayoutFile } from "@orthodox-prayer-toolkit/core";
import { describe, expect, it, vi } from "vitest";
import { parseLayout, putLayoutDraft } from "../src/layoutDrafts";
import { editDraftAt, emptySessionState, redoDraft, undoDraft } from "../src/session/operations";
import { mergeOpResult } from "../src/session/opMerge";
import { HISTORY_LIMIT, recordEdit, stepBack, stepForward } from "../src/session/history";
import { restoreDraft, type Recovered } from "../src/session/restore";
import type { PrayerSessionState } from "../src/session/types";
import { catalogOf, samplePrayer } from "./helpers";

const PATH = "morning.json";
const file = samplePrayer();
const disk = JSON.stringify(file);
const tone = (n: number): Prayer => ({ ...samplePrayer(), tone: n });

const start = (): PrayerSessionState => ({ ...emptySessionState(), catalog: catalogOf({ [PATH]: file }) });
const work = (texts: Prayer[], extra: Partial<Recovered> = {}): Recovered => ({
  versions: texts.map((text) => ({ text })),
  asBefore: (text) => text === disk,
  base: "mark",
  ...extra,
});
const draftOf = (state: PrayerSessionState) => state.drafts[PATH]!;
const toneOf = (state: PrayerSessionState) => draftOf(state).prayer.tone;
const step = (state: PrayerSessionState, direction: "undo" | "redo") => (direction === "undo" ? undoDraft : redoDraft)(state, PATH);

describe("restoreDraft", () => {
  it("makes an unsaved draft, the older text one Undo below the newer", () => {
    let state = restoreDraft(start(), PATH, disk, work([tone(2), tone(3)]));
    expect(toneOf(state)).toBe(3);
    expect(draftOf(state).dirty).toBe(true);
    expect(draftOf(state).diskConflict).toBeUndefined();
    state = step(state, "undo");
    expect(toneOf(state)).toBe(2);
    state = step(state, "undo");
    expect(toneOf(state)).toBe(file.tone);
    expect(draftOf(state).dirty).toBe(false);
    state = step(step(state, "redo"), "redo");
    expect(toneOf(state)).toBe(3);
  });

  it("is in conflict over a file it did not begin from, and keeps what it began from", () => {
    const newer = JSON.stringify(tone(4));
    const state = restoreDraft(start(), PATH, newer, work([tone(3)]));
    expect(draftOf(state)).toMatchObject({ diskConflict: "changed", conflictBase: undefined, restored: { newer: true, base: "mark" } });
  });

  it("is deleted, not newer, when the file is gone", () => {
    const state = restoreDraft(start(), PATH, null, work([tone(3)]));
    expect(draftOf(state)).toMatchObject({ diskConflict: "deleted", dirty: true, restored: { newer: false } });
    expect(toneOf(state)).toBe(3);
  });

  it("changes nothing without a file and without a text", () => {
    const state = start();
    expect(restoreDraft(state, PATH, null, work([]))).toBe(state);
  });

  it("looks at what an open draft came from too: it may have been saved meanwhile", () => {
    const saved = JSON.stringify(tone(4));
    const opened = restoreDraft(start(), PATH, saved, work([]));
    // Read before that save, applied after it.
    const state = restoreDraft(opened, PATH, disk, work([tone(3)]));
    expect(draftOf(state).diskConflict).toBe("changed");
  });

  it("has nothing to redo once something new was done after its Undo", () => {
    let state = step(restoreDraft(start(), PATH, disk, work([tone(3)])), "undo");
    state = editDraftAt(state, PATH, tone(5)).state;
    expect(draftOf(state).history?.future).toEqual([]);
    expect(toneOf(step(state, "undo"))).toBe(file.tone);
  });
});

describe("a step that holds the print layout", () => {
  const margin = (mm: number) => ({ page: { inside: mm } }) as unknown as PrayerLayoutFile;
  it("gives it back on Undo and takes the one it replaced, and the same on Redo", () => {
    let history = recordEdit(undefined, file, { now: 0 });
    history = recordEdit(history, file, { now: 1, beside: { layout: margin(1) } });
    history = recordEdit(history, file, { now: 2 });
    let layout = margin(2);
    const turn = (other: PrayerLayoutFile) => {
      const replaced = layout;
      layout = other;
      return replaced;
    };
    const last = stepBack(history, file, turn)!;
    expect(layout).toEqual(margin(2));
    const restore = stepBack(last.history, file, turn)!;
    expect(layout).toEqual(margin(1));
    const first = stepBack(restore.history, file, turn)!;
    expect(layout).toEqual(margin(1));
    const again = stepForward(first.history, file, turn)!;
    stepForward(again.history, file, turn);
    expect(layout).toEqual(margin(2));
  });

  it("keeps each step's own after the oldest ones are dropped", () => {
    let history = recordEdit(undefined, file, { now: 0, beside: { layout: margin(0) } });
    for (let i = 1; i <= HISTORY_LIMIT; i++) history = recordEdit(history, file, { now: i, beside: i === 1 ? { layout: margin(1) } : undefined });
    expect(history.past).toHaveLength(HISTORY_LIMIT);
    expect(history.beside!.past).toHaveLength(HISTORY_LIMIT);
    expect(history.beside!.past[0]).toEqual({ layout: margin(1) });
  });
});

describe("a restore of the print layout alone", () => {
  it("is one step, and leaves the text as saved", () => {
    vi.stubGlobal("window", new EventTarget());
    putLayoutDraft({ root: start().catalog!.root, prayerPath: PATH, savedText: null, ...parseLayout(null) });
    const layout: PrayerLayoutFile = {
      formatVersion: EMPTY_LAYOUT_FILE.formatVersion,
      editions: [{ id: "main", name: "Main", page: { format: "A6" } }],
    };
    const state = restoreDraft(start(), PATH, disk, {
      versions: [{ layout }],
      asBefore: () => true,
      base: null,
      layoutFile: { disk: null, asBefore: true, base: null },
    });
    expect(draftOf(state).history?.past).toHaveLength(1);
    expect(draftOf(state).dirty).toBe(false);
    expect(draftOf(step(state, "undo")).dirty).toBe(false);
  });
});

describe("an edit while the restored version is being saved", () => {
  it("leaves nothing of the restore on the saved draft", () => {
    const start_ = restoreDraft(start(), PATH, JSON.stringify(tone(4)), work([tone(3)]));
    expect(draftOf(start_).restored?.newer).toBe(true);
    // What the save makes of the draft, and what is typed while it runs.
    const { restored: _, diskConflict: __, ...clean } = draftOf(start_);
    const saved = { ...start_, drafts: { [PATH]: { ...clean, dirty: false, saved: clean.prayer, diskText: JSON.stringify(clean.prayer) } } };
    const typed = editDraftAt(start_, PATH, tone(7)).state;
    const merged = mergeOpResult(typed, start_, { state: saved, notices: [] });
    expect(draftOf(merged).prayer.tone).toBe(7);
    expect(draftOf(merged).dirty).toBe(true);
    expect(draftOf(merged).restored).toBeUndefined();
  });
});
