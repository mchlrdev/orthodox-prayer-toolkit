/**
 * Typing that is in no draft yet (the text surface before it commits, a field
 * before it is left), so that a recovery copy has it too. Looked at, never
 * committed: each place says what its text would change.
 */
import { cleanup } from "nsh";
import type { ImportDraft, Prayer, PrayerLayoutFile } from "@orthodox-prayer-toolkit/core";
import type { EditorContent } from "../editor/types";

export type Waiting =
  /** A cell of the text surface or the pages. `document`: `root\npath`, or `import\n…`. */
  | { of: "cell"; document: string; blockId: string; column: string; content: EditorContent | null }
  /** A field about the open Prayer. */
  | { of: "prayer"; edit: (prayer: Prayer) => Prayer }
  /** A field of the open Prayer's print layout. */
  | { of: "layout"; edit: (file: PrayerLayoutFile) => PrayerLayoutFile }
  | { of: "import"; edit: (draft: ImportDraft) => ImportDraft };

const places = new Set<() => Waiting | null>();
let heard = (): void => {};

/** Call inside a component: `peek` says what waits there now. */
export function onPeek(peek: () => Waiting | null): void {
  places.add(peek);
  cleanup(() => places.delete(peek));
}

export const peekAll = (): Waiting[] => [...places].flatMap((peek) => peek() ?? []);

/** Something that waits changed. Called per key: it only notes the time. */
export const typed = (): void => heard();

export const onTyped = (listener: () => void): void => {
  heard = listener;
};
