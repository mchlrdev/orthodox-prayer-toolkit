import { useCallback, useEffect, useRef, useState } from "react";
import {
  EMPTY_LAYOUT_FILE,
  layoutEdition,
  layoutPathFor,
  putEdition,
  type LayoutEdition,
  type PrayerLayout,
  type PrayerLayoutFile,
  type PrintProblem,
} from "@orthodox-prayer-toolkit/core";
import { getToolkitApi, isBrowserDev } from "./host";
import { changeLayoutFile, getLayoutDraft, loadLayout, useLayoutDrafts } from "./layoutDrafts";

/** A side of the cover, as picked on the pages. */
export type CoverSide = "front" | "back" | "spine";

/** What the print pane's Selection shows: picked on the pages. */
export type PrintSelection =
  | { type: "kind"; kind: string }
  | { type: "insert"; id: string }
  | { type: "cover"; side: CoverSide };

export type PrayerLayoutState = {
  file: PrayerLayoutFile;
  /** The edition shown and edited. */
  layout: LayoutEdition;
  /** Values in the file the app could not read (they were dropped). */
  problems: PrintProblem[];
  /**
   * Why the file is not rewritten (not JSON, or from a newer app), else null.
   * Edits still show in the print view but are not saved.
   */
  readOnly: string | null;
  /** Change the edition shown (saved with the Prayer). */
  update: (change: (layout: PrayerLayout) => PrayerLayout) => void;
  /** Change the file (add, rename, remove editions). */
  updateFile: (change: (file: PrayerLayoutFile) => PrayerLayoutFile) => void;
  selectEdition: (id: string) => void;
  /** What was picked on the pages; null: nothing. */
  selection: PrintSelection | null;
  /**
   * Pick something. `reveal`: the user pointed at it (a click), so the pane
   * shows it; the caret moving while typing does not switch the pane.
   */
  select: (selection: PrintSelection | null, reveal?: boolean) => void;
  /** Counts picks with `reveal`. */
  revealed: number;
  /** The insert picked on the pages. */
  selectedInsert: string | null;
  selectInsert: (id: string | null) => void;
  /** Pages of the book as last set (the cover's spine is as thick), null before. */
  bookPages: number | null;
  setBookPages: (pages: number | null) => void;
  /**
   * The first read of the layout file for this Prayer has settled (read,
   * missing, or failed). Until then `file` is only the empty default.
   */
  loaded: boolean;
};

/** Edition chosen per layout file in this session. */
const chosenEdition = new Map<string, string>();

/**
 * The print layout of the open Prayer, from `{id}.layout.json` next to it,
 * and which of its editions is shown. Changes stay in the session until the
 * Prayer is saved (see `layoutDrafts.ts`).
 *
 * The file is read as soon as a Prayer is open, so the print view opens with
 * it. `active`: the print view is showing; closing it forgets the picked
 * Selection and the book's page count.
 */
export function usePrayerLayout(root: string | null, prayerPath: string | null, active: boolean): PrayerLayoutState {
  useLayoutDrafts();
  const draft = root && prayerPath ? getLayoutDraft(root, prayerPath) : undefined;
  const key = root && prayerPath ? `${root}\n${prayerPath}` : "";

  // Keyed, so a switch to another Prayer is "not loaded" in its first render.
  const [loadedKey, setLoadedKey] = useState("");
  useEffect(() => {
    if (!root || !prayerPath) return;
    const readKey = `${root}\n${prayerPath}`;
    let cancelled = false;
    const load = () =>
      void loadLayout(root, prayerPath)
        .catch((error: unknown) => console.error("Cannot read the print layout", error))
        .finally(() => {
          if (!cancelled) setLoadedKey(readKey);
        });
    load();
    const off = isBrowserDev()
      ? undefined
      : getToolkitApi().onLibraryChanged(({ root: changed, paths }) => {
          const path = layoutPathFor(prayerPath);
          if (changed === root && paths.some((p) => p.replace(/\\/g, "/") === path)) load();
        });
    return () => {
      cancelled = true;
      off?.();
    };
  }, [root, prayerPath]);
  const loaded = key !== "" && (loadedKey === key || draft !== undefined);

  const file = draft?.file ?? EMPTY_LAYOUT_FILE;
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => setChosen(chosenEdition.get(key) ?? null), [key]);
  const edition = layoutEdition(file, chosen);
  const editionRef = useRef(edition);
  editionRef.current = edition;

  const updateFile = useCallback(
    (change: (file: PrayerLayoutFile) => PrayerLayoutFile) => {
      if (root && prayerPath) changeLayoutFile(root, prayerPath, change);
    },
    [root, prayerPath],
  );

  const update = useCallback(
    (change: (layout: PrayerLayout) => PrayerLayout) =>
      updateFile((f) => {
        const current = layoutEdition(f, editionRef.current.id);
        const next = change(current);
        return next === current ? f : putEdition(f, { ...next, id: current.id, name: current.name });
      }),
    [updateFile],
  );

  const selectEdition = useCallback(
    (id: string) => {
      chosenEdition.set(key, id);
      setChosen(id);
    },
    [key],
  );

  const [selection, setSelection] = useState<PrintSelection | null>(null);
  const [revealed, setRevealed] = useState(0);
  useEffect(() => setSelection(null), [key, edition.id, active]);
  const select = useCallback((next: PrintSelection | null, reveal = false) => {
    setSelection((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    if (reveal && next) setRevealed((n) => n + 1);
  }, []);
  // A picked insert that is gone (removed, undone) is no longer picked.
  const live =
    selection?.type === "insert" && !edition.inserts?.some((i) => i.id === selection.id) ? null : selection;
  const selectedInsert = live?.type === "insert" ? live.id : null;
  const selectInsert = useCallback(
    (id: string | null) => {
      if (id) select({ type: "insert", id }, true);
      else setSelection((prev) => (prev?.type === "insert" ? null : prev));
    },
    [select],
  );

  const [bookPages, setBookPages] = useState<number | null>(null);
  useEffect(() => setBookPages(null), [key, active]);

  return {
    file,
    problems: draft?.problems ?? [],
    readOnly: draft?.readOnly ?? null,
    layout: edition,
    update,
    updateFile,
    selectEdition,
    selection: live,
    select,
    revealed,
    selectedInsert,
    selectInsert,
    bookPages,
    setBookPages,
    loaded,
  };
}
