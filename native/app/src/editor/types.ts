/**
 * The text surface's contract (architecture.md). The surface is a Rust
 * component with its own typesetting (`ext/prayer-editor`); `PrayerEditor.tsx`
 * puts it behind these props, events and commands.
 *
 * The surface owns the text while the user types. It reports intents; only the
 * session changes the Prayer. Before any structural intent (split, merge,
 * note) it has committed its pending text, so the offsets refer to the content
 * the app already has. Offsets are UTF-16 units of the cell's plain text, the
 * lines of a `lines` cell joined with "\n".
 */
import type { JSX } from "nsh";
import type { InlineContent, StyleMap } from "@orthodox-prayer-toolkit/core";

export type EditorContent = InlineContent | InlineContent[];

export type EditorColumn = {
  /** `variantKey`: "lang::variant". */
  key: string;
  lang: string;
  variant: string;
  rtl: boolean;
  /** Font family of this Variant (App settings); none = the Prayer font. */
  fontFamily?: string;
  /** Size in percent of the editor text size. */
  size: number;
};

export type EditorRow = {
  blockId: string;
  kind: string;
  /** Shown as placeholder in an empty cell. */
  kindLabel: string;
  /** Lines cell (verse) or one text. */
  lineMode: boolean;
  /** Speaker chip per column; null shows none. */
  speakers: (string | null)[];
  /** Accessible name of the chip's speaker. */
  speakerName: string | null;
  /** Content per column; "" or [] when the translation is missing. */
  cells: EditorContent[];
  /** Validation messages of this Block and the columns they concern. */
  invalid: { messages: string[]; columns: string[] } | null;
  /** Room above and under the row for what the app draws there (Import). */
  head?: number;
  tail?: number;
};

export type EditorMatch = { blockId: string; column: string; start: number; end: number; current: boolean };

/** A row's box relative to the surface's top left corner. */
export type Rect = { x: number; y: number; width: number; height: number };

export type RowRect = Rect & {
  blockId: string;
  /** From the top of the layer: where the row is in the scrolled text. */
  top: number;
  /** The `head` and `tail` room that `height` has in it, from the same layout. */
  head: number;
  tail: number;
};

export type CellPosition = { blockId: string; column: string };
export type CellRange = CellPosition & { start: number; end: number };

export type SelectionChange = CellRange & {
  /** The selection (or caret) is inside an inline note. */
  overNote: boolean;
  /** Caret box relative to the surface, when known. */
  rect: Rect | null;
  /** On the print pages: the space between a Prayer title above and the box. */
  room?: number | null;
};

/** A right-click in the text. */
export type ContextRequest = CellPosition & {
  /** Page coordinates, for the menu. */
  x: number;
  y: number;
  /** On the cell's text (Cut, Copy and Paste apply). */
  inText: boolean;
  /** What the click points at: the marked word, else the place itself. */
  textStart?: number | null;
  textEnd?: number | null;
  /** The marked word clicked on, and up to five proposals for it. */
  misspelled?: string | null;
  suggestions?: string[];
};

export type RevealMode = "center" | "start" | "nearest";

export type EditorHandle = {
  /** Commit pending text now. */
  flush(): void;
  /** Put the caret (or selection) into a cell; -1 = end of the text. */
  focus(blockId: string, column: string, start: number, end?: number): void;
  reveal(blockId: string, mode?: RevealMode): void;
  /** Brings a find hit's own line into view, when it is not. */
  revealHit(blockId: string, column: string, start: number, end: number): void;
  /** Mark a jump target briefly. */
  flash(blockId: string): void;
  /** Nothing is typed into until a cell is taken again. */
  blur(): void;
  scrollTo(y: number): void;
  /** Before an Undo or Redo: the caret and the view go to what it changes. */
  follow(): void;
  /** The Undo or Redo just asked for brought no text: no later change is it. */
  unfollow(): void;
  selectionText(): string;
  /** The cell holding the caret, if any. */
  selection(): CellRange | null;
};

export type PrayerEditorProps = {
  /** Names the Prayer the rows belong to; Block ids repeat across Prayers. */
  documentId: string;
  columns: EditorColumn[];
  rows: EditorRow[];
  styles: StyleMap;
  /** Editor text size in points (App settings). */
  fontSize: number;
  /** Widest a column gets, in points. */
  columnMaxWidth: number;
  matches: EditorMatch[];
  /** Row drawn as hovered although the pointer is elsewhere (its menu is open). */
  activeRow: string | null;
  /** The bar shown above a Block, in the surface: on the way there the pointer hovers no other Block. */
  bar: RowRect | null;
  /** Drawn after the last row, scrolling with the text. */
  footer?: () => JSX.Element;
  /** The footer is drawn over the text instead, from the first row's top. */
  layer?: boolean;
  /** Room on the left of the columns, for what the app draws there. */
  lead?: number;
  /** Words to underline as unsure (scans). */
  unclear?: EditorMatch[];
  onUnclearHover?: (rect: Rect | null) => void;
  ref?: (handle: EditorHandle) => void;

  /** `documentId`: the Prayer the text was typed into, perhaps no longer the one shown. */
  onCommit: (e: CellPosition & { documentId: string; content: EditorContent | null }) => void;
  onUncommittedChange: (any: boolean) => void;
  onSplit: (e: CellRange) => void;
  onMergePrevious: (e: CellPosition) => void;
  onMergeNext: (e: CellPosition) => void;
  onToggleNote: (e: CellRange) => void;
  onUndoRequest: () => void;
  onRedoRequest: () => void;
  onSelectionChange: (e: SelectionChange | null) => void;
  onFocusChange: (e: CellPosition | null) => void;
  onHoverRow: (blockId: string | null) => void;
  /**
   * A right-click: the surface has put the caret under the pointer (a selection
   * clicked into stays); the app shows the menu.
   */
  onContextMenu: (e: ContextRequest) => void;
  onRowRects: (rects: RowRect[]) => void;
  /** The top Block in view (the outline follows it). */
  onScrollAnchor: (blockId: string | null) => void;
};
