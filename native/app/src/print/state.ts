/** The print view's state: whether it shows, its zoom, what is picked, and the Prayer's print layout. */
import { computed, effect, signal, untracked, type Accessor } from "nsh";
import { usePrayerLayout, type PrayerLayoutState } from "@orthodox-prayer-toolkit/editor/usePrayerLayout";
import { createHookStore, type HookStore } from "../platform/react";
import { flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import { find, notDone, pick, session, stillHere } from "../app/store";
import { sidebars } from "../app/ui";
import { editorPlace, rememberPlace } from "../features/EditorHost";
import { takeCaret, type PlacedCaret } from "../editor/caretPlace";
import { variantKey } from "@orthodox-prayer-toolkit/editor/variant";
import type { PagesHandle } from "./PrintPages";
import { hasDraft } from "../import/store";

export const printView = signal(false);
/** The Export dialog asked for the PDF (its Prayer's `stillHere`): the pages make it once they are set. */
export const pdfWanted = signal<(() => string | null) | null>(null);
/** 1: a spread fits the view. */
export const printZoom = signal(1);
/** The Block pressed on the pages. */
export const pickedBlock = signal<string | null>(null);
/** A page or margin field has the focus: the pages show the trim. */
export const trimGuides = signal(false);
/** A section of the pane's Book tab to open and bring into view. */
export const paneTarget = signal<{ section: string } | null>(null);
/** The Library sidebar is folded while the pages show; it can still be opened. */
export const printLibraryOpen = signal(false);
/** The pages on screen, and the first Block they show. */
export const pagesHandle = signal<PagesHandle | null>(null);
export const pagesAnchor = signal<string | null>(null);

let store: HookStore<PrayerLayoutState> | null = null;
/** The pages show (a Prayer is open and the view is on). */
export let printActive: Accessor<boolean> = () => false;

/** Call once, after the session store. */
export function startPrintStore(): void {
  const root = pick((s) => s.library?.root ?? null);
  const path = pick((s) => s.selectedPath);
  const ready = pick((s) => Boolean(s.draft) && s.visibleVariants.length > 0);
  printActive = computed(() => printView() && ready() && !hasDraft());
  store = createHookStore(() => usePrayerLayout(untracked(root), untracked(path), untracked(printActive)));
  effect(() => {
    root();
    path();
    printActive();
    store!.invalidate();
  });
  // The Undo list takes the layout edits for one Prayer's time on the pages.
  effect(() => {
    path();
    const active = printActive();
    untracked(() => session().showPages(active));
  });
  effect(() => {
    path();
    untracked(() => {
      pickedBlock.set(null);
      if (printActive()) takeCaret();
    });
  });
  effect(() => {
    const active = printActive();
    untracked(() => {
      if (active) {
        printLibraryOpen.set(false);
      } else {
        pickedBlock.set(null);
        trimGuides.set(false);
      }
    });
  });
}

/** Where the pages were entered: the Block, and the first one they then showed. */
let arrival: { block: string; shown: string | null } | null = null;
/** The Block to bring into view once the pages are set, and the caret to put. */
let goal: string | null = null;
let caretGoal: PlacedCaret | null = null;

/** The pages report their first Block. */
export function pagesShow(blockId: string | null): void {
  pagesAnchor.set(blockId);
  if (arrival && arrival.shown === null) arrival.shown = blockId;
}

/** Text and pages were switched: the view that comes brings an open Find's hit into view. */
let hitWanted = false;
export function takeWantedHit() {
  if (!hitWanted) return undefined;
  hitWanted = false;
  const f = find();
  return f.state.open ? f.matches[f.activeIndex] : undefined;
}

/** The pages are set: the place and the caret from the text are brought over. */
export function pagesSet(): void {
  if (goal) pagesHandle()?.reveal(goal);
  goal = null;
  const caret = caretGoal;
  if (caret) pagesHandle()?.focus(caret.blockId, caret.column, caret.start, caret.end);
  caretGoal = null;
  // (Pages on their way out may still report.)
  const hit = untracked(printActive) ? takeWantedHit() : undefined;
  if (hit) pagesHandle()?.revealHit(hit.blockId, variantKey(hit.col), hit.start, hit.end);
}

/** Shows a section of the Book settings: nothing stays picked. */
export function showInBook(section: string): void {
  pickedBlock.set(null);
  layoutNow().select(null);
  sidebars.set({ ...untracked(sidebars), contentCollapsed: false });
  paneTarget.set({ section });
}

/** The print pane on the whole book, opening or closing its sidebar. */
export function toggleBook(): void {
  const open = !untracked(sidebars).contentCollapsed;
  pickedBlock.set(null);
  layoutNow().select(null);
  sidebars.set({ ...untracked(sidebars), contentCollapsed: open });
}

/** Text and pages, keeping the place. */
export function togglePrintView(): void {
  if (process.env.PRAYER_EDITOR_TIMING) console.log(`TIMING toggle t ${Date.now()}`);
  flushPendingEdits();
  hitWanted = true;
  if (!untracked(printActive)) {
    const at = editorPlace();
    arrival = at ? { block: at, shown: null } : null;
    // From the top of the text the pages start at their top, title page included.
    goal = at === session().draft?.structure[0]?.id ? null : at;
    const caret = takeCaret();
    // A caret out of sight stays behind: the view follows what was in view.
    caretGoal = caret && caret.blockId === at ? caret : null;
    pagesAnchor.set(null);
    printView.set(true);
    return;
  }
  const shown = untracked(pagesAnchor);
  // Not scrolled on the pages: the very Block the text stood at.
  const still = arrival && (arrival.shown === shown || shown === null) ? arrival.block : shown;
  // The caret put on the pages, or brought there, leads.
  const caret = takeCaret();
  const back = caret?.blockId ?? still;
  const path = session().selectedPath;
  if (back && path) rememberPlace(path, back, caret);
  arrival = null;
  printView.set(false);
}

/** For bindings. */
export const layoutState = (): PrayerLayoutState => store!.value();
/** For handlers. */
export const layoutNow = (): PrayerLayoutState => store!.now();

/** `stillHere` on the pages: the same Prayer, shown as pages, in the same edition. */
export function stillOnPages(): () => string | null {
  const here = stillHere();
  const edition = untracked(() => layoutNow().layout.id);
  return () =>
    here() ??
    (!untracked(printActive) ? "The pages are closed." : layoutNow().layout.id !== edition ? "Another edition is shown." : null);
}

export const pictureNotAdded = (why: string): void => notDone("Picture not added", why);

/** The pages, then their "Export PDF". */
export function exportPages(): void {
  pdfWanted.set(stillHere());
  if (!untracked(printActive)) togglePrintView();
}
