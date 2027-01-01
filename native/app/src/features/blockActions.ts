/**
 * What typing does to the Prayer, on the text surface and on the pages alike:
 * commit, split, join, note, Kind, speaker, add, move, delete and the Block's
 * right-click menu. Call inside a component.
 */
import { toast } from "../ui/Feedback";
import { signal, untracked } from "nsh";
import {
  isBlockEmptyAcrossVariants,
  usesLines,
  getTranslation,
  translationEditorContent,
} from "@orthodox-prayer-toolkit/editor/prayerEdit/translations";
import { editorCommitUnchanged } from "@orthodox-prayer-toolkit/editor/prayerEdit";
import { applyCommittedContent } from "@orthodox-prayer-toolkit/editor/prayerEdit/commitContent";
import { splitEditorContent } from "@orthodox-prayer-toolkit/editor/prayerEdit/splitContent";
import {
  addBlock as addBlockToPrayer,
  createBlockId,
  moveBlock,
  removeBlock,
  setBlockKind,
  splitBlock,
} from "@orthodox-prayer-toolkit/editor/prayerEdit/structure";
import { mergeBlocks } from "@orthodox-prayer-toolkit/editor/prayerEdit/mergeBlocks";
import { moveRemainderToNext } from "@orthodox-prayer-toolkit/editor/prayerEdit/spillRemainder";
import { parseVariantKey, variantKey, type ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { notifyUncommittedChange } from "@orthodox-prayer-toolkit/editor/appCommands";
import {
  isRunArray,
  kindAllowsSpeaker,
  kindDisplayLabel,
  plainText,
  setBlockSpeaker,
  toggleNoteLines,
  toggleNoteRange,
  type Block,
  type InlineContent,
  type Prayer,
  pickerKinds,
} from "@orthodox-prayer-toolkit/core";
import { SPEAKER_SHORTCUT } from "@orthodox-prayer-toolkit/editor/appCommands";
import { declareOffered, offeredKinds } from "@orthodox-prayer-toolkit/editor/prayerEdit/kindLists";
import type { PrayerSurfaceHandle } from "../editor/wiring";
import type { CellPosition, CellRange, ContextRequest, EditorContent } from "../editor/types";
import { editorProbe } from "../platform/globals";
import { shortcut } from "../platform/shortcut";
import { pick, session } from "../app/store";
import { libraryPane, librarySettings, prayerPane, prayerSettings, uncommitted } from "../app/ui";
import type { MenuEntry } from "../ui/Menu";
import { kindEntries, speakerEntries, type SpeakerScope } from "./blockEntries";
import type { EditorEdits } from "@orthodox-prayer-toolkit/editor/prayerEdit/editorEdits";

/** The last Kind added or split, offered by the add button. */
export const lastAddedKind = signal("verse");

/** An open right-click menu: the Block, and the text it acts on. */
export type ContextMenuAt = {
  blockId: string;
  inText: boolean;
  range: CellRange | null;
  /** The selection overlaps an inline note: the menu takes it away. */
  overNote: boolean;
  spelling: { word: string; suggestions: string[] } | null;
  x: number;
  y: number;
};

export function contextAtOf(at: ContextRequest, range: CellRange | null, overNote = false): Omit<ContextMenuAt, "x" | "y"> {
  // A selection in another cell of the same Block is not this menu's.
  const selected = range && range.blockId === at.blockId && range.column === at.column ? range : null;
  // A right click moves no caret: a selection it lands in is the menu's, else the place (or marked word) it points at.
  const { textStart: start, textEnd: end } = at;
  const inside = selected && selected.start !== selected.end && start != null && selected.start <= start && start <= selected.end;
  const own =
    start == null || end == null || (inside && !at.misspelled)
      ? selected
      : { blockId: at.blockId, column: at.column, start, end };
  return {
    blockId: at.blockId,
    inText: at.inText,
    range: own,
    overNote: own !== null && own === selected && overNote,
    spelling: at.misspelled ? { word: at.misspelled, suggestions: at.suggestions ?? [] } : null,
  };
}

/**
 * An Import draft behind the editor: its Prayer is what the draft stands for,
 * and edits become Import operations (`EditorEdits`, as in Electron).
 */
export type EditedDraft = {
  prayer: () => Prayer | null;
  visible: () => ActiveVariant[];
  /** Names the draft's text (`documentId` of the surface), "import\n…". */
  documentId: () => string;
  edits: EditorEdits;
  /** "More speakers…" and "More kinds…": the panes over the draft; `group`: all Blocks like it. */
  more: { speakers: (blockId: string) => void; kinds: (blockId: string, group: boolean) => void };
};

export function blockActions(options: {
  draft?: EditedDraft;
  handle: () => PrayerSurfaceHandle;
  /** The Block under the bar moves or goes. */
  onReshape?: () => void;
  /** A note was made or taken: the selection is gone. */
  onNoteToggled?: () => void;
}) {
  const own = options.draft;
  const edits = own?.edits;
  const sessionPrayer = pick((s) => s.draft);
  const sessionVisible = pick((s) => s.visibleVariants);
  const prayer = () => (own ? own.prayer() : sessionPrayer());
  const visible = () => (own ? own.visible() : sessionVisible());
  const handle = options.handle;

  const draft = (): Prayer => (own ? untracked(own.prayer)! : session().draft!);
  const change = (next: Prayer, coalesceKey?: string): void => {
    const start = process.env.PRAYER_EDITOR_TIMING ? performance.now() : undefined;
    session().updateDraft(next, coalesceKey ? { coalesceKey } : undefined);
    // The next step reads the draft in the same turn.
    session();
    if (start !== undefined) console.log(`TIMING session ${(performance.now() - start).toFixed(2)} t ${Date.now()}`);
  };
  const indexOf = (p: Prayer, blockId: string): number => p.structure.findIndex((b) => b.id === blockId);
  const blockOf = (blockId: string | null | undefined): Block | null =>
    (blockId && untracked(prayer)?.structure.find((b) => b.id === blockId)) || null;
  const columnByKey = (key: string): ActiveVariant => visible().find((c) => variantKey(c) === key)!;
  const contentOf = (p: Prayer, blockId: string, col: ActiveVariant) => {
    const block = p.structure[indexOf(p, blockId)]!;
    return translationEditorContent(block.kind, getTranslation(p, blockId, col));
  };
  const focusSoon = (blockId: string, column: string, start: number) => {
    setTimeout(() => handle().focus(blockId, column, start, start), 0);
  };

  /** Typing that arrives after another Prayer was opened goes to its own. */
  const commitElsewhere = (from: string, blockId: string, column: string, content: EditorContent | null) => {
    const [root, at] = from.split("\n");
    const col = parseVariantKey(column);
    if (!at || !col || session().library?.root !== root) return;
    void session()
      .editPrayersAt([
        {
          path: at,
          edit: (p) =>
            indexOf(p, blockId) < 0 || editorCommitUnchanged(contentOf(p, blockId, col), content, usesLines(p.structure[indexOf(p, blockId)]!.kind))
              ? p
              : applyCommittedContent(p, blockId, col, content),
        },
      ])
      .catch((error: unknown) => {
        console.error("Could not keep typed text", at, error);
        toast({ color: "accent", title: "Typed text not kept", message: `${at} cannot be read.`, autoClose: 15_000 });
      });
  };

  /** `from`: the Prayer the text was typed into ("root\npath"). */
  const commit = ({ documentId: from, blockId, column, content }: CellPosition & { documentId: string; content: EditorContent | null }) => {
    if (from.startsWith("import\n")) {
      // Typing of a draft that is gone is dropped with it.
      const col = own && from === untracked(own.documentId) ? columnByKey(column) : undefined;
      if (col) edits!.commit(blockId, col, content);
      return;
    }
    if (own || from !== `${session().library?.root}\n${session().selectedPath}`) {
      return commitElsewhere(from, blockId, column, content);
    }
    const col = columnByKey(column);
    if (!col) return;
    change(applyCommittedContent(draft(), blockId, col, content), `${blockId}:${column}`);
  };

  const uncommittedChange = (value: boolean) => {
    editorProbe.uncommitted = value;
    uncommitted.set(value);
    notifyUncommittedChange();
  };

  const split = (range: CellRange) => {
    const p = draft();
    const index = indexOf(p, range.blockId);
    if (index < 0) return;
    const block = p.structure[index]!;
    const col = columnByKey(range.column);
    if (edits) {
      const added = edits.split(block.id, col, { content: contentOf(p, block.id, col), start: range.start, end: range.end });
      if (added !== null) focusSoon(added, range.column, 0);
      return;
    }
    const parts = splitEditorContent(contentOf(p, block.id, col), range.start, range.end, usesLines(block.kind));
    const id = createBlockId(p.structure.length);
    lastAddedKind.set(block.kind);
    change(splitBlock(p, index, col, parts.before, parts.after, id));
    focusSoon(id, range.column, parts.after === null ? -1 : 0);
  };

  const join = (cell: CellPosition, backward: boolean) => {
    const p = draft();
    const index = indexOf(p, cell.blockId);
    if (index < 0) return;
    const col = columnByKey(cell.column);
    const neighbour = p.structure[backward ? index - 1 : index + 1];
    if (edits) {
      const outcome = edits.join(cell.blockId, col, backward ? "backward" : "forward", contentOf(p, cell.blockId, col));
      if (outcome?.kind === "removed") {
        const up = backward ? index > 0 : index === p.structure.length - 1;
        const target = p.structure[up ? index - 1 : index + 1];
        if (target) focusSoon(target.id, cell.column, up ? -1 : 0);
      } else if (outcome?.kind === "merged") {
        const survivor = backward ? neighbour : p.structure[index];
        if (survivor) focusSoon(survivor.id, cell.column, outcome.caret);
      }
      return;
    }
    // A Block empty in every Variant just goes away.
    if (isBlockEmptyAcrossVariants(p, cell.blockId)) {
      const up = backward ? index > 0 : !neighbour;
      const target = p.structure[up ? index - 1 : index + 1];
      if (!target) return;
      change(removeBlock(p, index));
      focusSoon(target.id, cell.column, up ? -1 : 0);
      return;
    }
    if (!neighbour) return;
    const merged = mergeBlocks(p, backward ? index - 1 : index, backward ? "lower" : "upper", col);
    if (!merged) return;
    change(merged.prayer);
    focusSoon(merged.blockId, cell.column, merged.caret);
  };

  const toggleNote = (range: CellRange) => {
    if (range.start === range.end) return;
    handle().flush();
    const p = draft();
    const index = indexOf(p, range.blockId);
    if (index < 0) return;
    const block = p.structure[index]!;
    const col = columnByKey(range.column);
    if (!col) return;
    const content = contentOf(p, block.id, col);
    let next: InlineContent | InlineContent[] | null;
    if (usesLines(block.kind)) {
      next = toggleNoteLines(content as InlineContent[], range.start, range.end);
    } else {
      const inline = (
        Array.isArray(content) && !isRunArray(content)
          ? (content as InlineContent[]).map((l) => plainText(l)).join("\n")
          : content
      ) as InlineContent;
      const toggled = toggleNoteRange(inline, range.start, range.end);
      next = plainText(toggled).length === 0 ? null : toggled;
    }
    if (edits) edits.commit(block.id, col, next);
    else change(applyCommittedContent(p, block.id, col, next));
    options.onNoteToggled?.();
    setTimeout(() => handle().focus(range.blockId, range.column, range.start, range.end), 0);
  };

  const selectSpeaker = (blockId: string, id: string | null) => {
    handle().flush();
    const p = draft();
    const block = p.structure[indexOf(p, blockId)];
    // In a draft the same choice confirms what was guessed.
    if (!block || (!edits && (block.speaker ?? null) === id)) return;
    if (edits) edits.setSpeaker(blockId, id);
    else change(setBlockSpeaker(p, blockId, id));
  };

  const libraryKinds = pick((s) => s.libraryKinds);
  const templates = pick((s) => s.templates);
  // An Import draft keeps to its own list; it has its own "More kinds…" over it.
  const kindsOffered = () => (own ? pickerKinds(prayer()!) : offeredKinds(prayer()!, libraryKinds()));
  /** The draft, with a Kind picked from the Library declared in it. */
  const declared = (kind: string) => declareOffered(draft(), kind, templates());

  const changeKind = (blockId: string, kind: string) => {
    handle().flush();
    if (edits) return edits.setKind(blockId, kind);
    const p = declared(kind);
    change(setBlockKind(p, indexOf(p, blockId), kind));
  };

  const move = (blockId: string, dir: -1 | 1) => {
    handle().flush();
    options.onReshape?.();
    if (edits) return edits.move(blockId, dir);
    const p = draft();
    change(moveBlock(p, indexOf(p, blockId), dir));
  };

  // No confirm: deleting is one undo step (Cmd/Ctrl+Z).
  const remove = (blockId: string) => {
    handle().flush();
    options.onReshape?.();
    if (edits) return edits.remove(blockId);
    const p = draft();
    change(removeBlock(p, indexOf(p, blockId)));
  };

  const addedFocus = (id: string) => {
    const first = visible()[0];
    if (first) setTimeout(() => handle().focus(id, variantKey(first), -1), 0);
  };

  /** A new Block at the end, or behind the Block `below`. */
  const addBlock = (kind: string, below?: string) => {
    handle().flush();
    const p = declared(kind);
    const id = createBlockId(p.structure.length);
    let added = addBlockToPrayer(p, kind, id);
    if (below !== undefined) {
      const structure = [...added.structure];
      structure.splice(indexOf(p, below) + 1, 0, structure.pop()!);
      added = { ...added, structure };
    }
    lastAddedKind.set(kind);
    change(added);
    addedFocus(id);
  };

  // Cmd/Ctrl+Enter: the text after the caret moves into the next Block.
  const spill = (range: CellRange) => {
    const p = draft();
    const index = indexOf(p, range.blockId);
    if (edits) {
      if (index < 0) return;
      const col = columnByKey(range.column);
      const next = edits.spill?.(range.blockId, col, { content: contentOf(p, range.blockId, col), start: range.start, end: range.end });
      if (next) focusSoon(next, range.column, 0);
      return;
    }
    const next = p.structure[index + 1];
    if (index < 0 || !next) return;
    const block = p.structure[index]!;
    const col = columnByKey(range.column);
    const parts = splitEditorContent(contentOf(p, block.id, col), range.start, range.end, usesLines(block.kind));
    const updated = moveRemainderToNext(p, index, col, parts.before, parts.after);
    if (!updated) return;
    change(updated);
    focusSoon(next.id, range.column, 0);
  };

  const openSpeakers = (blockId: string) => {
    if (own) {
      handle().flush();
      return own.more.speakers(blockId);
    }
    prayerPane.set("speakers");
    prayerSettings.set(true);
  };
  const openKinds = (blockId: string, group = false) => {
    if (own) {
      handle().flush();
      return own.more.kinds(blockId, group);
    }
    libraryPane.set("styles");
    librarySettings.set(true);
  };

  const kindMenu = (blockId: string, current: string) =>
    kindEntries(kindsOffered(), current, (kind) => changeKind(blockId, kind), () => openKinds(blockId));
  const speakerChoices = (block: Block) =>
    speakerEntries(prayer()!, visible()[0], block, (id) => selectSpeaker(block.id, id), () => openSpeakers(block.id));
  const speakerScope = (block: Block): SpeakerScope | null => {
    const scope = edits?.speakerGroup?.(block.id);
    return scope
      ? { ...scope, entries: speakerEntries(prayer()!, visible()[0], block, scope.onChangeGroup) }
      : null;
  };
  /** The choices, and in an Import draft the same for all like the Block. */
  const speakerMenu = (block: Block): MenuEntry[] => {
    const scope = speakerScope(block);
    return scope
      ? [...speakerChoices(block), { divider: true }, { label: `All ${scope.count} like it`, submenu: scope.entries }]
      : speakerChoices(block);
  };

  // The menu had the focus: the caret goes back first.
  const textEdit = (range: CellRange, action: "cut" | "copy" | "paste") => {
    handle().focus(range.blockId, range.column, range.start, range.end);
    handle()[action]();
  };

  const contextEntries = (at: ContextMenuAt | null): MenuEntry[] => {
    const block = blockOf(at?.blockId);
    if (!at || !block) return [];
    const p = prayer()!;
    const index = indexOf(p, block.id);
    const range = at.inText ? at.range : null;
    const chosen = range !== null && range.start !== range.end;
    const speaks = block.speaker !== undefined || kindAllowsSpeaker(block.kind, p);
    const spelling = range && at.spelling;
    return [
      // As a macOS text field: the dictionary's proposals for a marked word come first.
      ...(spelling
        ? ([
            ...spelling.suggestions.map((word) => ({
              label: word,
              onSelect: () => {
                handle().focus(range.blockId, range.column, range.start, range.end);
                handle().replaceSelection(word);
              },
            })),
            { label: "Learn Spelling", onSelect: () => handle().learnSpelling(spelling.word) },
            { divider: true },
          ] satisfies MenuEntry[])
        : []),
      ...(range
        ? ([
            { label: "Cut", icon: "cut", shortcut: shortcut("Mod+X"), disabled: !chosen, onSelect: () => textEdit(range, "cut") },
            { label: "Copy", icon: "copy", shortcut: shortcut("Mod+C"), disabled: !chosen, onSelect: () => textEdit(range, "copy") },
            { label: "Paste", icon: "clipboard", shortcut: shortcut("Mod+V"), onSelect: () => textEdit(range, "paste") },
            ...(chosen
              ? [
                  {
                    label: at.overNote ? "Remove inline note" : "Inline note",
                    icon: "note",
                    onSelect: () => toggleNote(range),
                  } satisfies MenuEntry,
                ]
              : []),
            { divider: true },
          ] satisfies MenuEntry[])
        : []),
      { label: "Kind", icon: "palette", submenu: kindMenu(block.id, block.kind) },
      ...(speaks
        ? ([
            { label: "Speaker", icon: "user", shortcut: shortcut(SPEAKER_SHORTCUT), submenu: speakerMenu(block) },
          ] satisfies MenuEntry[])
        : []),
      { divider: true },
      // An Import draft adds no Blocks: its text comes from the Source.
      ...(edits
        ? []
        : ([
            {
              label: `Add ${kindDisplayLabel(block.kind)} below`,
              icon: "row-insert-bottom",
              onSelect: () => addBlock(block.kind, block.id),
            },
          ] satisfies MenuEntry[])),
      { label: "Move up", icon: "arrow-up", disabled: index === 0, onSelect: () => move(block.id, -1) },
      {
        label: "Move down",
        icon: "arrow-down",
        disabled: index === p.structure.length - 1,
        onSelect: () => move(block.id, 1),
      },
      { divider: true },
      edits
        ? { label: "Leave out", icon: "circle-off", onSelect: () => remove(block.id) }
        : { label: "Delete block", icon: "trash", accent: true, onSelect: () => remove(block.id) },
    ];
  };

  return {
    blockOf,
    columnByKey,
    commit,
    uncommittedChange,
    split,
    join,
    spill,
    toggleNote,
    selectSpeaker,
    changeKind,
    move,
    remove,
    addBlock,
    focusSoon,
    openKinds,
    kindsOffered,
    kindMenu,
    speakerChoices,
    speakerScope,
    speakerMenu,
    contextEntries,
  };
}
