/**
 * The edits a Prayer editor hands to its owner instead of making them on a
 * Prayer itself, so that an Import draft can turn them into Import operations.
 */

import type { InlineContent } from "@orthodox-prayer-toolkit/core";
import type { ActiveVariant } from "../variant";

/** What the parent did on Backspace at a cell's start / Delete at its end. */
export type JoinOutcome =
  | { kind: "removed" }
  | { kind: "merged"; content: InlineContent | InlineContent[]; caret: number }
  | null;

export type JoinDirection = "backward" | "forward";

/** Cell content at Enter, with the plain-text selection (may be Infinity = end). */
export type SplitPoint = {
  content: InlineContent | InlineContent[] | null;
  start: number;
  end: number;
};

/** The Blocks like this one, for giving all of them the speaker at once. */
export type SpeakerGroupScope = Omit<KindGroupScope, "onChangeGroup"> & {
  onChangeGroup: (speaker: string | null) => void;
};

/** The Blocks like this one, for setting the kind of all of them at once. */
export type KindGroupScope = {
  /** Label of the single-block side, e.g. "Only this". */
  blockLabel: string;
  /** Short group mark (A, B, …). */
  letter: string;
  /** Blocks the group change touches. */
  count: number;
  /** A few texts of the group, to show what "looks the same" means. */
  samples: string[];
  onChangeGroup: (kind: string) => void;
};

/**
 * Edits the editor would otherwise make on the Prayer itself. Given, they
 * replace those edits (the Import draft turns them into Import operations);
 * adding blocks is then not offered.
 */
export type EditorEdits = {
  /** Typing in one cell (coalesced into one undo step by the owner). */
  commit: (
    blockId: string,
    col: ActiveVariant,
    content: InlineContent | InlineContent[] | null,
  ) => void;
  /** Enter: id of the new lower block, or null when refused. */
  split: (blockId: string, col: ActiveVariant, at: SplitPoint) => string | null;
  join: (
    blockId: string,
    col: ActiveVariant,
    direction: JoinDirection,
    current: InlineContent | InlineContent[] | null,
  ) => JoinOutcome;
  /** ⌘Enter: the text after the caret moves into the next block; that block's id, or null when refused. */
  spill?: (blockId: string, col: ActiveVariant, at: SplitPoint) => string | null;
  setKind: (blockId: string, kind: string) => void;
  setSpeaker: (blockId: string, speaker: string | null) => void;
  remove: (blockId: string) => void;
  move: (blockId: string, dir: -1 | 1) => void;
  /** The Blocks like this one, for the Kind picker's "All N like it". */
  kindGroup?: (blockId: string) => KindGroupScope | null;
  /** The same for the speaker menus. */
  speakerGroup?: (blockId: string) => SpeakerGroupScope | null;
};
