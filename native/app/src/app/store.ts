/**
 * The app's state: the session hook shared with Electron (running in a hook
 * store), find and replace (the same), and what only the shell knows.
 */
import { printActive } from "../print/state";
import { computed, effect, signal, untracked, type Accessor, type Signal } from "nsh";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { usePrayerSession } from "@orthodox-prayer-toolkit/editor/usePrayerSession";
import { useFindReplace, type FindMatch } from "@orthodox-prayer-toolkit/editor/findReplace/useFindReplace";
import { createHookStore, type HookStore } from "../platform/react";
import { dismissActionToasts, toast } from "../ui/Feedback";
import { onSettingNotSaved } from "../platform/localStorage";

export type Session = ReturnType<typeof usePrayerSession>;
export type Find = ReturnType<typeof useFindReplace>;

const EMPTY_PRAYER: Prayer = { id: "", type: "", variants: [], structure: [] };
const NO_SCROLL_ROOT = { current: null };

let sessionStore: HookStore<Session>;
let findStore: HookStore<Find>;

/**
 * The rule of an await behind something the user chose: taken before it, asked
 * after it. Null while the Library (and, for "prayer", the open Prayer) is still
 * the one it was chosen for, else why not.
 */
export function stillHere(of: "library" | "prayer" = "prayer"): () => string | null {
  const library = session().thisLibrary();
  const path = session().selectedPath;
  return () =>
    !library() ? "Another Library is open." : of === "prayer" && session().selectedPath !== path ? "Another Prayer is open." : null;
}

/** What was chosen has no place to go any more: said, nothing is done. */
export function notDone(what: string, why: string): void {
  toast({ color: "accent", title: what, message: why, autoClose: 8000 });
}

/** Call once, after the settings are loaded. */
export function startStores(): void {
  onSettingNotSaved(() =>
    toast({ color: "accent", title: "Setting not saved", message: "After a restart the old one applies again.", autoClose: 10_000 }),
  );
  // Stable, as App.tsx's `useCallback`: the session's effects depend on it.
  const onNotice = toast;
  sessionStore = createHookStore(() => usePrayerSession({ onNotice }));
  findStore = createHookStore(() => {
    const session = sessionStore.now();
    return useFindReplace({
      prayer: session.draft ?? EMPTY_PRAYER,
      prayerPath: session.selectedPath ?? "",
      // Pages hold two languages: a third is not printed, so not searched or changed there.
      visibleVariants: printActive() ? session.visibleVariants.slice(0, 2) : session.visibleVariants,
      onChange: session.updateDraft,
      scrollRootRef: NO_SCROLL_ROOT,
    });
  });
  let first = true;
  let root: string | null = null;
  effect(() => {
    const now = sessionStore.value().library?.root ?? null;
    printActive();
    if (root !== null && now !== root) untracked(dismissActionToasts);
    root = now;
    if (first) first = false;
    else findStore.invalidate();
  });
}

export const storesStarted = (): boolean => sessionStore !== undefined;

/** For event handlers: the session as it is now. */
export const session = (): Session => sessionStore.now();
/** For bindings: follows every session change. */
export const liveSession = (): Session => sessionStore.value();
export const find = (): Find => findStore.now();
export const liveFind = (): Find => findStore.value();

/** A memoised piece of the session: readers update only when it changes. */
export function pick<T>(read: (s: Session) => T): Accessor<T> {
  return computed(() => read(sessionStore.value()));
}

export function pickFind<T>(read: (f: Find) => T): Accessor<T> {
  return computed(() => read(findStore.value()));
}

/** Find and replace of one document, for the bar (FindPanel) and the editor. */
export type Finder = {
  now: () => Find;
  live: () => Find;
  pick: <T>(read: (f: Find) => T) => Accessor<T>;
};

export const prayerFinder: Finder = { now: find, live: liveFind, pick: pickFind };

/** Calls `reveal` with the current hit after each search action (`useFindReplace`'s `sought`), never else. */
export function onSought(finder: Finder, reveal: (hit: FindMatch) => void): void {
  const sought = finder.pick((f) => f.sought);
  // What was sought before this view came is not sought again.
  let seen = untracked(sought);
  effect(() => {
    const now = sought();
    if (now === seen) return;
    seen = now;
    untracked(() => {
      const f = finder.now();
      const hit = f.state.open ? f.matches[f.activeIndex] : undefined;
      if (hit) reveal(hit);
    });
  });
}

/** A value only the shell owns, loaded on first read and saved by its setter. */
export function persisted<T>(load: () => T, save: (value: T) => void) {
  let cell: Signal<T> | null = null;
  const get = () => (cell ??= signal(load()));
  const set = (value: T) => {
    get().set(value);
    save(value);
  };
  return Object.assign(() => get()(), {
    set,
    update: (change: (value: T) => T) => set(change(untracked(get()))),
  });
}
