/**
 * What the text surface and the print pages both put around typing: the note
 * button, Shift+F10, Find's marks, and being the surface commands act on.
 * Where things are on screen stays with each view.
 */
import { cleanup, computed, effect, keymap, signal } from "nsh";
import { addFlushListener } from "@orthodox-prayer-toolkit/editor/appCommands";
import { variantKey } from "@orthodox-prayer-toolkit/editor/variant";
import { kindAllowsSpeaker, type Block, type Prayer } from "@orthodox-prayer-toolkit/core";
import { NoteButton, type Box } from "../features/textChrome";
import { onSought, type Finder } from "../app/store";
import { modalCount } from "../ui/Modal";
import type { EditorCommands } from "./handle";
import type { CellRange, SelectionChange } from "./types";

type Noted = CellRange & { overNote: boolean };

/** The note button follows a selection, or the note under the pointer. */
export function createNoteChrome<Hover extends CellRange & { rect: Box }>() {
  const selection = signal<SelectionChange | null>(null);
  const noteHover = signal<Hover | null>(null);
  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  const keepNote = () => {
    if (noteTimer) clearTimeout(noteTimer);
    noteTimer = null;
  };
  const dropNoteSoon = () => {
    keepNote();
    noteTimer = setTimeout(() => noteHover.set(null), 220);
  };
  /** Whether the last selection overlaps an inline note (the menu offers to remove it). */
  let selectionOverNote = false;
  /** The note button has the pointer or the focus: its press must not clear the selection. */
  let overButton = false;
  /** The surface has the focus (a blur to the note button keeps its selection for the press). */
  let textFocused = false;
  /** The range last shown over the note button: a press acts on it even if the selection is gone. */
  let target: Noted | null = null;

  return {
    selection,
    noteHover,
    keepNote,
    dropNoteSoon,
    overNote: () => selectionOverNote,
    /** `hidden`: a selection that gets no button. */
    selectionChanged(next: SelectionChange | null, text: () => string, hidden?: (next: SelectionChange) => boolean | undefined): string {
      const chosen = next && next.start !== next.end ? next : null;
      // The surface lost its focus to the note button: the selection stays for the press.
      if (overButton && !textFocused && !chosen) {
        selectionOverNote = false;
        return "";
      }
      selectionOverNote = next?.overNote === true;
      selection.set(chosen && !hidden?.(chosen) ? chosen : null);
      return chosen ? text() : "";
    },
    focusChanged(focused: boolean): void {
      textFocused = focused;
      if (focused) overButton = false;
      else if (!overButton) selection.set(null);
    },
    /** Another Prayer: nothing of the last one stays. */
    reset(): void {
      selection.set(null);
      selectionOverNote = false;
      overButton = false;
      textFocused = false;
      target = null;
      noteHover.set(null);
    },
    /** What the button acts on is kept while it is shown, so a press still lands after the text lost its selection. */
    follow(noteAt: () => Noted | null): void {
      effect(() => {
        const at = noteAt();
        if (at) target = at;
      });
    },
    enter(): void {
      overButton = true;
      keepNote();
    },
    leave(): void {
      overButton = false;
      if (!textFocused) selection.set(null);
      else if (!selection()) dropNoteSoon();
    },
    focusIn(): void {
      overButton = true;
    },
    focusOut(): void {
      overButton = false;
      if (!textFocused) selection.set(null);
    },
    unmounted(): void {
      overButton = false;
    },
    /** The range a press acts on; `current` is the surface's selection. */
    pressed(shown: Noted | null, current: CellRange | null): CellRange | null {
      // A kept range counts only while it is still the surface's selection.
      const kept =
        target &&
        current &&
        current.blockId === target.blockId &&
        current.column === target.column &&
        current.start === target.start &&
        current.end === target.end
          ? target
          : null;
      overButton = false;
      const range = shown ?? kept;
      if (range) noteHover.set(null);
      return range;
    },
  };
}

export function ChromeNoteButton(props: {
  note: ReturnType<typeof createNoteChrome>;
  at: Noted;
  style: { left: number; top?: number; bottom?: number };
  current: () => CellRange | null;
  onToggle: (range: CellRange) => void;
}) {
  return (
    <NoteButton
      style={props.style}
      over={props.at.overNote}
      onMouseEnter={() => props.note.enter()}
      onMouseLeave={() => props.note.leave()}
      onFocusIn={() => props.note.focusIn()}
      onFocusOut={() => props.note.focusOut()}
      onUnmount={() => props.note.unmounted()}
      onPress={() => {
        const range = props.note.pressed(props.at, props.current());
        if (range) props.onToggle(range);
      }}
    />
  );
}

/** Shift+F10 opens the menu at the caret while the surface has one; null takes it back. */
export function shiftF10(): (open: (() => void) | null) => void {
  let unbind: (() => void) | null = null;
  cleanup(() => unbind?.());
  return (open) => {
    unbind?.();
    unbind = null;
    if (!open) return;
    unbind = keymap.bind(
      "shift+f10",
      () => {
        if (modalCount() > 0) return;
        open();
      },
      { when: "always" },
    );
  };
}

type Surface = {
  selection(): CellRange | null;
  revealHit(blockId: string, column: string, start: number, end: number): void;
  flush(): void;
};

/** Find's hits as marks for the surface; a search brings its hit into view. */
export function findMarks(finder: Finder, surface: () => Pick<Surface, "revealHit"> | null | undefined) {
  const activeMatch = finder.pick((f) => (f.state.open ? f.activeIndex : -1));
  const found = finder.pick((f) => (f.state.open ? f.matches : null));
  const matches = computed(() => {
    const list = found();
    if (!list) return [];
    const current = activeMatch();
    return list.map((m, i) => ({
      blockId: m.blockId,
      column: variantKey(m.col),
      start: m.start,
      end: m.end,
      current: i === current,
    }));
  });
  onSought(finder, (hit) => surface()?.revealHit(hit.blockId, variantKey(hit.col), hit.start, hit.end));
  return matches;
}

/** What commands from outside the surface do with it. */
export function editorCommands(of: {
  surface: () => Pick<Surface, "selection">;
  actions: { blockOf(id: string | null): Block | null | undefined; toggleNote(range: CellRange): void };
  focused: () => string | null;
  prayer: () => Prayer;
  caret: () => { blockId: string; rect: Box } | null;
  openSpeaker: (blockId: string, at: Box | null) => void;
}): EditorCommands {
  return {
    openSpeakerMenu: () => {
      const block = of.actions.blockOf(of.focused());
      if (!block || (block.speaker === undefined && !kindAllowsSpeaker(block.kind, of.prayer()))) return;
      const caret = of.caret();
      of.openSpeaker(block.id, caret?.blockId === block.id ? caret.rect : null);
    },
    toggleNote: () => {
      const range = of.surface().selection();
      if (range) of.actions.toggleNote(range);
    },
    caret: () => of.surface().selection(),
  };
}

/** Typing held by the surface is handed on when asked, and when the view goes. */
export function holdsTyping(surface: () => Pick<Surface, "flush"> | null | undefined, gone: () => void): void {
  const stopFlushing = addFlushListener(() => surface()?.flush());
  cleanup(() => {
    stopFlushing();
    surface()?.flush();
    gone();
  });
}
