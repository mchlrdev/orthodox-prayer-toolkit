/**
 * The page surface (`ext/prayer-editor`, `PrintSurface`) behind a small
 * contract: it is told what Core's print input says, in changes, and reports
 * what is pressed and typed on the pages.
 */
import { cleanup, effect, signal, untracked } from "nsh";
import { PrintSurface, type PrintSurfaceRef } from "prayer-editor";
import { getTranslation, translationEditorContent, usesLines } from "@orthodox-prayer-toolkit/editor/prayerEdit/translations";
import { parseVariantKey } from "@orthodox-prayer-toolkit/editor/variant";
import type { PrintDocumentInput } from "@orthodox-prayer-toolkit/core";
import { surfaceWiring, type PrayerSurfaceHandle, type WiringEvents } from "../editor/wiring";
import type { CellRange, EditorMatch } from "../editor/types";
import { createPrintFeed, type PrintSource } from "./printFeed";

const timing = !!process.env.PRAYER_EDITOR_TIMING;

export type PagesHandle = PrayerSurfaceHandle & {
  /** The book as it shows, as PDF. */
  pdf(): Promise<Uint8Array>;
  /** The cover sheet as PDF of its own. */
  coverPdf(): Promise<Uint8Array>;
  /** The Block a picture dropped at a point of the surface goes after. */
  blockBefore(x: number, y: number): Promise<string | null>;
};

export type PagePick = {
  blockId: string;
  column: number;
  /** On the printed speaker label; `x`, `y`, `height` are then its box. */
  speaker: boolean;
  /** The press was on an insert; then there is no Block. */
  insert?: string | null;
  /** A side of the cover; then there is no Block. */
  cover?: "front" | "back" | "spine" | null;
  x: number;
  y: number;
  height: number;
  /** A right click on text that takes the caret. */
  inText: boolean;
  /** The marked word clicked on, now selected, and proposals for it. */
  misspelled?: string | null;
  suggestions?: string[];
};

/**
 * `spine`: the width of the cover sheet's spine, mm; null without a sheet.
 * `unread`: pictures that cannot be set (insert ids, `cover:front`, `cover:back`).
 */
export type LaidOut = {
  pages: number;
  /** The first characters no print font has; empty: all are there. */
  missing: string;
  error: string | null;
  spine: number | null;
  unread: string[];
};

type Box = { x: number; y: number; width: number; height: number };

/** "root\npath\nedition": the Prayer the pages' text belongs to. */
const prayerOf = (document: string) => document.split("\n").slice(0, 2).join("\n");

export function PrintPages(
  props: WiringEvents & {
    source: PrintSource | null;
    zoom: number;
    guides: boolean;
    /** The picked insert. */
    insert: string | null;
    /** The picked side of the cover sheet. */
    cover: string | null;
    /** Delete, Alt+Up, Alt+Down or Escape on it. */
    onInsertKey: (key: string) => void;
    matches: EditorMatch[];
    ref: (pages: PagesHandle | null) => void;
    onInput: (input: PrintDocumentInput) => void;
    onLaidOut: (event: LaidOut) => void;
    onPick: (pick: PagePick | null) => void;
    onContextMenu: (pick: PagePick) => void;
    onAnchor: (blockId: string | null) => void;
    onNoteHover: (e: (CellRange & { rect: Box }) | null) => void;
  },
) {
  const surface = signal<PrintSurfaceRef | null>(null);
  const feed = createPrintFeed();
  const wiring = surfaceWiring({
    surface,
    documentId: () => prayerOf(untracked(() => props.source?.document) ?? ""),
    prayerOf,
    current: (blockId, column) => {
      const prayer = untracked(() => props.source?.prayer);
      const col = parseVariantKey(column);
      const block = prayer?.structure.find((b) => b.id === blockId);
      if (!prayer || !block || !col) return null;
      const content = translationEditorContent(block.kind, getTranslation(prayer, blockId, col));
      return { content, lineMode: usesLines(block.kind) };
    },
    events: () => props,
    reveal: (blockId) => surface()?.reveal(blockId),
    revealHit: (blockId, column, start, end) => surface()?.revealHit(blockId, column, start, end),
    flash: () => {},
    scrollTo: () => {},
    follow: () => surface()?.follow(),
    unfollow: () => surface()?.unfollow(),
  });
  const handle: PagesHandle = {
    ...wiring.handle,
    pdf: async () => (await untracked(surface)!.snapshot()).pdf(false),
    coverPdf: async () => (await untracked(surface)!.snapshot()).pdf(true),
    blockBefore: async (x, y) => (await untracked(surface)!.blockBefore(x, y)) ?? null,
  };

  effect(() => {
    const target = surface();
    const source = props.source;
    if (!target || !source) return;
    untracked(() => {
      const { message, input } = feed(source);
      props.onInput(input);
      if (message) {
        const start = timing ? performance.now() : 0;
        const json = JSON.stringify(message);
        if (timing) console.log(`TIMING pages-json ${(performance.now() - start).toFixed(2)} t ${Date.now()}`);
        target.update(json);
      }
    });
  });
  effect(() => {
    const matches = props.matches;
    surface()?.setMatches(JSON.stringify(matches));
  });
  cleanup(() => props.ref(null));

  return (
    <PrintSurface
      ref={(node: PrintSurfaceRef) => {
        surface.set(node);
        props.ref(handle);
      }}
      zoom={props.zoom}
      guides={props.guides}
      insert={props.insert}
      cover={props.cover}
      onInsertKey={({ value }) => props.onInsertKey(value)}
      onLaidOut={({ value }) => props.onLaidOut({ ...value, error: value.error ?? null, spine: value.spine ?? null })}
      onPick={({ value }) => props.onPick((value ?? null) as PagePick | null)}
      onContextMenu={({ value }) => props.onContextMenu(value as PagePick)}
      onScrollAnchor={({ value }) => props.onAnchor(value ?? null)}
      onPending={wiring.onPending}
      onCommit={wiring.onCommit}
      onUncommittedChange={wiring.onUncommittedChange}
      onSplit={wiring.onSplit}
      onSpillToNext={wiring.onSpillToNext}
      onMergePrevious={wiring.onMergePrevious}
      onMergeNext={wiring.onMergeNext}
      onToggleNote={wiring.onToggleNote}
      onUndoRequest={wiring.onUndoRequest}
      onRedoRequest={wiring.onRedoRequest}
      onSelectionChange={wiring.onSelectionChange}
      onFocusChange={wiring.onFocusChange}
      onNoteHover={({ value }) => props.onNoteHover(value ?? null)}
    />
  );
}
