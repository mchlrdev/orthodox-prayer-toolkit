/**
 * What a typing surface reports and is asked, the same for the text surface
 * and the pages: pending text and commits, the handle, the Mac's edit keys.
 */
import { packInline, normalizeRuns, toRuns, type InlineContent, type TextRun } from "@orthodox-prayer-toolkit/core";
import { editorCommitUnchanged } from "@orthodox-prayer-toolkit/editor/prayerEdit";
import { caretPlaced } from "./caretPlace";
import { onPeek, typed } from "../recovery/waiting";
import { editKeys } from "./editKeys";
import { isMac } from "../platform/shortcut";
import type {
  CellPosition,
  CellRange,
  EditorContent,
  EditorHandle,
  PrayerEditorProps,
  SelectionChange,
} from "./types";

/** What today's editor does beyond the first contract. */
export type PrayerSurfaceHandle = EditorHandle & {
  copy(): void;
  cut(): void;
  paste(): void;
  toggleNote(): void;
  blur(): void;
  /** Puts `text` over the selection (a spelling proposal). */
  replaceSelection(text: string): void;
  /** Adds a word to the user's dictionary. */
  learnSpelling(word: string): void;
};

/** The methods the refs of both native surfaces have. */
export type SurfaceMethods = {
  focus(blockId: string, column: string, start: number, end: number): void;
  blur(): void;
  flush(): void;
  committed(generation: number): void;
  copy(): void;
  cut(): void;
  paste(): void;
  selectAll(): void;
  undo(): void;
  redo(): void;
  replace(text: string): void;
  learn(word: string): void;
  toggleNote(): void;
};

type Run = { t: string; v: string };
type Pending = { prayer: string; lineMode: boolean; blockId: string; column: string; runs: Run[]; generation: number };
type Range = CellRange & { prayer: string };
type Cell = CellPosition & { prayer: string };
type Selected = CellRange & { overNote: boolean; text: string; rect?: SelectionChange["rect"] };

/** `serializeEditable`: empty lines go, notes are normalized per line. */
export function serializeRuns(runs: readonly Run[], lineMode: boolean): EditorContent | null {
  const lines: InlineContent[] = [];
  let line: TextRun[] = [];
  const end = () => {
    const packed = packInline(normalizeRuns(line));
    if (packed !== null) lines.push(packed);
    line = [];
  };
  for (const run of runs) {
    const t = run.t === "note" ? "note" : "text";
    run.v.replace(/\u00a0/g, " ").split("\n").forEach((part, i) => {
      if (i > 0) end();
      if (part) line.push({ t, v: part });
    });
  }
  end();
  if (lineMode) return lines.length === 0 ? null : lines;
  if (lines.length <= 1) return lines[0] ?? null;
  return packInline(lines.flatMap((l, i) => [...(i > 0 ? [{ t: "text" as const, v: "\n" }] : []), ...toRuns(l)]));
}

export type WiringEvents = Pick<
  PrayerEditorProps,
  | "onCommit"
  | "onUncommittedChange"
  | "onSplit"
  | "onMergePrevious"
  | "onMergeNext"
  | "onToggleNote"
  | "onUndoRequest"
  | "onRedoRequest"
  | "onSelectionChange"
  | "onFocusChange"
> & {
  /** Cmd/Ctrl+Enter: the text after the caret moves into the next Block. */
  onSpillToNext?: (e: CellRange) => void;
};

export function surfaceWiring(options: {
  surface: () => SurfaceMethods | null;
  /** The Prayer shown, as `onCommit` names it. */
  documentId: () => string;
  /** The Prayer an event of the surface was typed into. */
  prayerOf?: (name: string) => string;
  /** The cell as the app has it; null: gone. */
  current: (blockId: string, column: string) => { content: EditorContent; lineMode: boolean } | null;
  events: () => WiringEvents;
  reveal: EditorHandle["reveal"];
  revealHit: EditorHandle["revealHit"];
  flash: EditorHandle["flash"];
  scrollTo: EditorHandle["scrollTo"];
  follow: EditorHandle["follow"];
  unfollow: EditorHandle["unfollow"];
}) {
  const prayerOf = options.prayerOf ?? ((name: string) => name);
  const bindEditKeys = editKeys(options.surface);
  let selection: (SelectionChange & { text: string }) | null = null;
  let pending: Pending | null = null;

  const commit = (e: Pending) => {
    const documentId = prayerOf(e.prayer);
    const to = { documentId, blockId: e.blockId, column: e.column };
    // Typed into a Prayer no longer shown: its rows are gone, the app takes it there.
    if (documentId !== options.documentId()) {
      options.events().onCommit({ ...to, content: serializeRuns(e.runs, e.lineMode) });
      return;
    }
    const now = options.current(e.blockId, e.column);
    if (!now) return;
    const content = serializeRuns(e.runs, now.lineMode);
    if (editorCommitUnchanged(now.content, content, now.lineMode)) return;
    options.events().onCommit({ ...to, content });
  };

  // A structural key of a Prayer no longer shown changes nothing.
  const here = <T extends { prayer: string }>(take: (value: T) => void) => {
    return ({ value }: { value: T }) => {
      if (prayerOf(value.prayer) === options.documentId()) take(value);
    };
  };

  const surface = options.surface;
  const handle: PrayerSurfaceHandle = {
    // Methods of the surface run later; the app saves right after this call.
    flush() {
      const text = pending;
      if (!text) return;
      pending = null;
      commit(text);
      surface()?.committed(text.generation);
    },
    focus: (blockId, column, start, end) => surface()?.focus(blockId, column, start, end ?? start),
    reveal: options.reveal,
    revealHit: options.revealHit,
    flash: options.flash,
    scrollTo: options.scrollTo,
    follow: options.follow,
    unfollow: options.unfollow,
    selectionText: () => selection?.text ?? "",
    selection: () =>
      selection
        ? { blockId: selection.blockId, column: selection.column, start: selection.start, end: selection.end }
        : null,
    copy: () => surface()?.copy(),
    cut: () => surface()?.cut(),
    paste: () => surface()?.paste(),
    toggleNote: () => surface()?.toggleNote(),
    blur: () => surface()?.blur(),
    replaceSelection: (text) => surface()?.replace(text),
    learnSpelling: (word) => surface()?.learn(word),
  };

  // Recovery copies have what the surface has not committed yet.
  onPeek(() =>
    pending
      ? { of: "cell", document: pending.prayer, blockId: pending.blockId, column: pending.column, content: serializeRuns(pending.runs, pending.lineMode) }
      : null,
  );

  return {
    handle,
    onPending: ({ value }: { value: Pending }) => {
      pending = value;
      typed();
    },
    onCommit: ({ value }: { value: Pending }) => {
      if (pending && pending.generation <= value.generation) pending = null;
      commit(value);
    },
    onUncommittedChange: ({ value }: { value: boolean }) => {
      if (!value) pending = null;
      options.events().onUncommittedChange(value);
    },
    onSplit: here<Range>((e) => options.events().onSplit(e)),
    onSpillToNext: here<Range>((e) => options.events().onSpillToNext?.(e)),
    onMergePrevious: here<Cell>((e) => options.events().onMergePrevious(e)),
    onMergeNext: here<Cell>((e) => options.events().onMergeNext(e)),
    onToggleNote: here<Range>((e) => options.events().onToggleNote(e)),
    onUndoRequest: () => options.events().onUndoRequest(),
    onRedoRequest: () => options.events().onRedoRequest(),
    onSelectionChange: ({ value }: { value: Selected | null | undefined }) => {
      selection = value ? { ...value, rect: value.rect ?? null } : null;
      if (value) caretPlaced(value);
      options.events().onSelectionChange(selection);
    },
    onFocusChange: ({ value }: { value: Cell | null | undefined }) => {
      if (isMac) bindEditKeys(!!value);
      options.events().onFocusChange(value ?? null);
    },
    /** The surface shows another Prayer: its selection is gone. */
    reset() {
      selection = null;
    },
  };
}
