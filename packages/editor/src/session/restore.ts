/**
 * Work recovered after a crash becomes an unsaved draft. Nothing is written.
 * Each recovery copy is one Undo step, its text and print layout together.
 */
import type { Prayer, PrayerLayoutFile } from "@orthodox-prayer-toolkit/core";
import { patchCatalogPrayer, readPrayerText } from "../catalog";
import { restoreLayout } from "../layoutDrafts";
import { conflicted } from "./conflict";
import { asEdited } from "./draftEdit";
import { recordEdit } from "./history";
import { editDraftAt, putPrayerFromText } from "./operations";
import { sameContent } from "./same";

export { sameContent };
import { resolveVisibleVariants } from "./visibleVariants";
import type { PrayerSessionState, SessionDraft } from "./types";

/** The Prayer in the file text `disk`, or null: gone, or not one. */
export function prayerIn(state: PrayerSessionState, disk: string | null): Prayer | null {
  if (disk === null) return null;
  const read = readPrayerText(disk, state.catalog?.libraryStylesRaw);
  return read.json && read.result.ok ? read.result.prayer : null;
}

/** Whether the file text `disk` reads as `prayer`: then there is nothing to restore. */
export function holdsPrayer(state: PrayerSessionState, disk: string | null, prayer: Prayer): boolean {
  return sameContent(prayerIn(state, disk), prayer);
}

/** What one recovery copy holds of a Prayer: its text, its print layout, or both. */
export type Version = { text?: Prayer; layout?: PrayerLayoutFile };

export type Recovered = {
  /** One for each copy, oldest first: each is one Undo step, the last one is what shows. */
  versions: readonly Version[];
  /** Whether a file text is what the newest text began from. */
  asBefore: (disk: string | null) => boolean;
  /** The recovery copy's mark of that file. */
  base: string | null;
  /** For the versions with a layout: the layout file now (`disk`), and what the newest one began from. */
  layoutFile?: { disk: string | null; asBefore: boolean; base: string | null };
};

/**
 * The draft of `path` with the recovered work in it. `disk`: the file now
 * (null: gone). A file that is not what the text began from puts the draft in
 * conflict. Unchanged state: there is no file and no text to make a draft of.
 */
export function restoreDraft(
  state: PrayerSessionState,
  path: string,
  disk: string | null,
  recovered: Recovered,
): PrayerSessionState {
  if (!state.catalog) return state;
  const root = state.catalog.root;
  const { versions, layoutFile } = recovered;
  const first = versions.find((v) => v.text)?.text;
  let next = state;
  if (!next.drafts[path] && disk !== null) next = putPrayerFromText(next, path, disk, { select: false }).state;
  const open = next.drafts[path];
  // Also what an open draft came from: it may have been saved while this was read.
  const asBefore = disk !== null && recovered.asBefore(disk) && (!open || recovered.asBefore(open.diskText ?? null));
  if (!open) {
    // No file to start from, or one that cannot be read: the work stands alone.
    if (!first) return state;
    const draft: SessionDraft = {
      prayer: first,
      ...asEdited([]),
      visibleVariants: resolveVisibleVariants(first, root, path, next.catalog!.manifest?.defaultVariant),
      dirty: true,
      diskText: disk ?? undefined,
    };
    next = { ...next, catalog: patchCatalogPrayer(next.catalog!, path, first), drafts: { ...next.drafts, [path]: draft } };
  }

  for (const { text, layout } of versions) {
    const current = next.drafts[path]!.prayer;
    const replaced = layout && layoutFile ? restoreLayout(root, path, layoutFile.disk, layout, layoutFile) : null;
    const prayer = text && !sameContent(current, text) ? text : current;
    next = editDraftAt(next, path, prayer, replaced ? { beside: { layout: replaced } } : {}).state;
  }

  let draft = next.drafts[path]!;
  const conflict = first !== undefined && !asBefore;
  // What it was made from is not known as text: only the user ends this.
  if (conflict) draft = { ...conflicted(draft, disk), conflictBase: undefined };
  draft = { ...draft, restored: { newer: conflict && disk !== null, base: recovered.base } };
  return { ...next, drafts: { ...next.drafts, [path]: draft } };
}

/**
 * The print layout in conflict was given up for the file's: one Undo brings it
 * back. `mine`: that layout.
 */
export function layoutGivenUp(state: PrayerSessionState, path: string, mine: PrayerLayoutFile): PrayerSessionState {
  const draft = state.drafts[path];
  if (!draft) return state;
  const history = recordEdit(draft.history, draft.prayer, { now: Date.now(), beside: { layout: mine, alone: true, outside: true } });
  const restored = draft.restored && { restored: { newer: false, base: draft.restored.base } };
  return { ...state, drafts: { ...state.drafts, [path]: { ...draft, history, ...restored } } };
}
