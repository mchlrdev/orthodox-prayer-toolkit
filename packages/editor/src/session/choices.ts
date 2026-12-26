/**
 * The one place that decides what a conflict's choices do, for the Prayer's
 * text and for its print layout separately. The banner offers exactly these,
 * "Save my version" and "Use the file" do exactly these.
 *
 * | the part's file      | write mine        | take the file              |
 * |----------------------|-------------------|----------------------------|
 * | readable (changed)   | yes               | yes, one Undo brings mine back |
 * | gone                 | yes, made again   | yes                        |
 * | damaged, a Trash     | yes, Trash first  | no: nothing to take        |
 * | damaged, no Trash    | no                | yes, mine is given up      |
 * | from a newer app     | no                | yes, mine is given up      |
 *
 * A text whose file holds no Prayer to take (gone, damaged, newer) is given up
 * with the whole version, its print layout too: there is no Prayer left to
 * hold one.
 */
import { readPrayerText } from "../catalog";

export type FileState = "readable" | "gone" | "damaged" | "newer";
export type Part = "text" | "layout";
export type PartState = {
  file: FileState;
  unsaved: boolean;
  /** The file changed under the unsaved work: nothing is written until a choice. */
  conflict: boolean;
};

export type Choices = {
  /** What "Save my version" writes; empty: not offered. */
  write: Part[];
  /** What "Use the file" gives up for the file's; empty: not offered. */
  take: Part[];
  /** Taking cannot be undone. */
  forGood: boolean;
};

const PARTS: readonly Part[] = ["text", "layout"];

export const canWrite = (file: FileState, trash: boolean): boolean => (file === "damaged" ? trash : file !== "newer");
const canTake = (file: FileState, trash: boolean): boolean => file !== "damaged" || !trash;

/** `trash`: whether that part's damaged file can be moved away. */
export function choicesFor(text: PartState, layout: PartState, trash: Record<Part, boolean>): Choices {
  const state = { text, layout };
  const unsaved = PARTS.filter((part) => state[part].unsaved);
  const waiting = unsaved.filter((part) => state[part].conflict);
  // Without a conflict, Save does it.
  if (waiting.length === 0) return { write: [], take: [], forGood: false };
  const write = unsaved.filter((part) => canWrite(state[part].file, trash[part]));
  let take = waiting.filter((part) => canTake(state[part].file, trash[part]));
  const whole = take.includes("text") && text.file !== "readable";
  if (whole) take = unsaved;
  const forGood =
    (whole && text.file === "gone") || take.some((part) => state[part].file === "damaged" || state[part].file === "newer");
  return { write, take, forGood };
}

/** What a Prayer's file holds (`disk` null: there is none). */
export function textFileState(disk: string | null | undefined, rawStyles: unknown): FileState {
  if (disk === null || disk === undefined) return "gone";
  const read = readPrayerText(disk, rawStyles);
  if (!read.json) return "damaged";
  if (read.result.ok) return "readable";
  return read.result.errors.some((e) => e.code === "format-version-newer") ? "newer" : "damaged";
}
