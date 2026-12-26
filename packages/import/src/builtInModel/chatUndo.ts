/**
 * The chat's change of Library Prayers, and the Undo on its answer: the
 * Prayers it changed step back as a whole, as an agent's change does.
 */

import { leftOutOfUndo, undoChange, type Prayer } from "@orthodox-prayer-toolkit/core";
import type { ChatUndo } from "./chatHost";

type Session = {
  library: { root: string; entries: Array<{ id: string | null; path: string; title: string | null }> } | null;
  editPrayersAt(
    changes: Array<{ path: string; edit: (prayer: Prayer) => Prayer }>,
    beforeApply: undefined,
    options: { skipUnreadable: boolean },
  ): Promise<string[]>;
  draftAt(path: string): { prayer: Prayer } | undefined;
  stepPrayerAt(path: string, direction: "undo"): boolean;
};

/**
 * `prayer`: a path, or an id. `session` gives the session as it is when asked;
 * `root`: the Library the instruction was about.
 */
export async function editChatPrayers(
  session: () => Session,
  root: string | null,
  list: Array<{ prayer: string; apply: (prayer: Prayer) => Prayer }>,
  changed?: (undo: ChatUndo) => void,
): Promise<number> {
  const library = session().library;
  // Paths repeat across Libraries: a confirm card answered late must not change another one.
  if (!library || library.root !== root) throw new Error("Another Library was opened meanwhile; nothing was changed");
  const changes = list.flatMap(({ prayer, apply }) => {
    const entry = library.entries.find((e) => e.path === prayer) ?? library.entries.find((e) => e.id === prayer);
    return entry ? [{ path: entry.path, edit: apply }] : [];
  });
  const paths = await session().editPrayersAt(changes, undefined, { skipUnreadable: true });
  const steps = paths.map((path) => ({
    path,
    after: session().draftAt(path)!.prayer,
    title: library.entries.find((e) => e.path === path)?.title ?? path,
  }));
  const stands = () => session().library?.root === library.root;
  if (steps.length > 0) {
    changed?.({
      stands,
      run: async () => {
        if (!stands()) return { undone: 0, message: "" };
        const left = await undoChange(steps, async ({ path, after }) => {
          return session().draftAt(path)?.prayer === after && session().stepPrayerAt(path, "undo");
        });
        return { undone: steps.length - left.length, message: left.length > 0 ? leftOutOfUndo(left.map((s) => s.title)) : "" };
      },
    });
  }
  return paths.length;
}
