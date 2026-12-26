import type { Prayer, PrayerLayoutFile } from "@orthodox-prayer-toolkit/core";

/**
 * Undo / redo stack for one prayer (or Import draft) in the session: the one
 * list, also of what was done to the print layout. Snapshots are whole
 * immutable values, so undo crosses blocks, kinds, moves and deletes. A step
 * that changed the print layout (a restore, an edit on the pages) holds that
 * beside its snapshot, and one Undo takes both.
 *
 * Content from outside (another program wrote the file; a conflict was
 * settled for the file) follows one rule, so that no Undo or Redo takes it
 * away unseen:
 * - A replaced text ends Redo and, where there is a history, is a step of it
 *   (`tookOutside`).
 * - A replaced print layout ends Redo and no older layout stays in the list
 *   (`layoutsLeave`). Where the pages show it, the replacement is one step.
 * - A step that Undo takes such content back with is marked (`outside`), and
 *   Undo says so.
 */
/** What a step holds beside its snapshot. */
export type Beside = {
  /** The print layout of the other side, where the step changed it. */
  layout?: PrayerLayoutFile;
  /** The step changed the layout only: Undo and Redo leave the text as it is then. */
  alone?: true;
  /** Made on the pages: forgotten when they go (`forgetPagesSteps`). */
  pages?: true;
  /** Undo takes back something that came from outside. */
  outside?: true;
};

/** Puts the other side's print layout in place, and gives back the one it took the place of. */
export type Turn = (layout: PrayerLayoutFile) => PrayerLayoutFile;

type Sides = (Beside | undefined)[];

export type DraftHistory<T = Prayer> = {
  past: T[];
  future: T[];
  /** By the place of its step in `past` and `future`; absent: no step has one. */
  beside?: { past: Sides; future: Sides };
  /** Consecutive edits with the same key inside COALESCE_MS share one step. */
  coalesceKey: string | null;
  at: number;
};

export const HISTORY_LIMIT = 200;
export const HISTORY_COALESCE_MS = 1500;

export function emptyHistory<T = Prayer>(): DraftHistory<T> {
  return { past: [], future: [], coalesceKey: null, at: 0 };
}

/** Record `previous` before an edit replaces it. Clears redo. */
export function recordEdit<T = Prayer>(
  history: DraftHistory<T> | undefined,
  previous: T,
  options: {
    coalesceKey?: string | null;
    now: number;
    /** Longest pause that still joins the previous step (default HISTORY_COALESCE_MS). */
    maxGap?: number;
    beside?: Beside;
  },
): DraftHistory<T> {
  const h = history ?? emptyHistory<T>();
  const key = options.coalesceKey ?? null;
  if (
    key !== null &&
    key === h.coalesceKey &&
    options.now - h.at <= (options.maxGap ?? HISTORY_COALESCE_MS) &&
    h.past.length > 0
  ) {
    return { ...h, future: [], ...(h.beside ? { beside: { past: h.beside.past, future: [] } } : {}), at: options.now };
  }
  const past = [...h.past, previous];
  const sides: Sides | undefined =
    h.beside || options.beside ? [...(h.beside?.past ?? h.past.map(() => undefined)), options.beside] : undefined;
  if (past.length > HISTORY_LIMIT) {
    sides?.splice(0, past.length - HISTORY_LIMIT);
    past.splice(0, past.length - HISTORY_LIMIT);
  }
  const beside = sides && { beside: { past: sides, future: [] } };
  return { past, future: [], ...beside, coalesceKey: key, at: options.now };
}

const turned = (side: Beside | undefined, turn: Turn | undefined): Beside | undefined =>
  side?.layout && turn ? { ...side, layout: turn(side.layout) } : side;

export function stepBack<T = Prayer>(
  history: DraftHistory<T> | undefined,
  current: T,
  turn?: Turn,
): { prayer: T; history: DraftHistory<T> } | null {
  const h = history ?? emptyHistory<T>();
  const prayer = h.past[h.past.length - 1];
  if (!prayer) return null;
  const side = h.beside?.past[h.past.length - 1];
  const other = turned(side, turn);
  return {
    prayer: side?.alone ? current : prayer,
    history: {
      ...h,
      past: h.past.slice(0, -1),
      future: [current, ...h.future],
      ...(h.beside ? { beside: { past: h.beside.past.slice(0, -1), future: [other, ...h.beside.future] } } : {}),
      coalesceKey: null,
      at: 0,
    },
  };
}

export function stepForward<T = Prayer>(
  history: DraftHistory<T> | undefined,
  current: T,
  turn?: Turn,
): { prayer: T; history: DraftHistory<T> } | null {
  const h = history ?? emptyHistory<T>();
  const prayer = h.future[0];
  if (!prayer) return null;
  const side = h.beside?.future[0];
  const other = turned(side, turn);
  return {
    prayer: side?.alone ? current : prayer,
    history: {
      ...h,
      past: [...h.past, current],
      future: h.future.slice(1),
      ...(h.beside ? { beside: { past: [...h.beside.past, other], future: h.beside.future.slice(1) } } : {}),
      coalesceKey: null,
      at: 0,
    },
  };
}

/**
 * Takes the steps made on the pages out of the list, both sides: what they
 * changed stays, and no Undo or Redo reaches it any more.
 */
export function forgetPagesSteps<T>(history: DraftHistory<T>): DraftHistory<T> {
  const beside = history.beside;
  if (!beside || ![...beside.past, ...beside.future].some((side) => side?.pages)) return history;
  const kept = <U>(list: U[], sides: Sides): U[] => list.filter((_, i) => !sides[i]?.pages);
  return {
    ...history,
    past: kept(history.past, beside.past),
    future: kept(history.future, beside.future),
    beside: { past: kept(beside.past, beside.past), future: kept(beside.future, beside.future) },
    coalesceKey: null,
  };
}

/** Whether the next Undo takes back something that came from outside. */
export function undoesOutside<T>(history: DraftHistory<T> | undefined): boolean {
  return Boolean(history?.beside?.past[history.past.length - 1]?.outside);
}

/** Whether the next step on that side changed the print layout only. */
export function nextIsLayout<T>(history: DraftHistory<T> | undefined, direction: "undo" | "redo"): boolean {
  const beside = history?.beside;
  return Boolean(direction === "undo" ? beside?.past[history!.past.length - 1]?.alone : beside?.future[0]?.alone);
}

export const hasSteps = <T>(history: DraftHistory<T> | undefined): boolean =>
  Boolean(history && (history.past.length > 0 || history.future.length > 0));

/**
 * The text `replaced` gave way to content from outside: a step of its own,
 * which ends Redo. Nothing is recorded where there is no history and no work
 * of the user's (`work`) was replaced. `ours`: the step records a change of the
 * app's own, so its Undo takes nothing from outside back.
 */
export function tookOutside<T>(
  history: DraftHistory<T> | undefined,
  replaced: T,
  options: { work?: boolean; beside?: Beside; ours?: boolean } = {},
): DraftHistory<T> | undefined {
  if (!options.work && !options.beside && !hasSteps(history)) return history;
  const beside = options.ours ? options.beside : { ...options.beside, outside: true as const };
  return recordEdit(history, replaced, { now: Date.now(), beside });
}

/** Every print layout leaves the list: the layout-only steps, and Redo with them. */
export function layoutsLeave<T>(history: DraftHistory<T>): DraftHistory<T> {
  const stays = (_: unknown, i: number) => !history.beside?.past[i]?.alone;
  const past = history.past.filter(stays);
  // A text from outside stays marked as that.
  const sides: Sides | undefined = history.beside?.past
    .filter(stays)
    .map((side) => (side?.outside ? { outside: true } : undefined));
  const beside = sides?.some(Boolean) ? { beside: { past: sides, future: [] } } : {};
  return { past, future: [], ...beside, coalesceKey: null, at: 0 };
}

/** The list with what each step holds changed the same way (a Kind rename). */
export function mapHistory<T>(
  history: DraftHistory<T>,
  snapshot: (value: T) => T,
  layout: (file: PrayerLayoutFile) => PrayerLayoutFile,
): DraftHistory<T> {
  const sides = (list: Sides) => list.map((side) => side?.layout ? { ...side, layout: layout(side.layout) } : side);
  return {
    ...history,
    past: history.past.map(snapshot),
    future: history.future.map(snapshot),
    ...(history.beside ? { beside: { past: sides(history.beside.past), future: sides(history.beside.future) } } : {}),
  };
}
