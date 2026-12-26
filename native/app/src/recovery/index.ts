/**
 * Recovery copies in the running app: keeps them of what is unsaved, and offers
 * those of an app that stopped when their Library is opened (dialog:
 * features/dialogs/Restore.tsx; the rows: rows.ts). Until the user has decided,
 * those copies wait: the Library menu offers them, and the Library's files are
 * not moved to a newer format.
 */
import { computed, effect, signal, untracked } from "nsh";
import { revealPath } from "nsh/desktop";
import { Recovery } from "toolkit-native";
import { fileStem, onPrayerMoved } from "@orthodox-prayer-toolkit/editor/session";
import { liveSession, session } from "../app/store";
import { imports, importing, liveImports, sourceFiles } from "../import/store";
import { isMac } from "../platform/shortcut";
import { toast } from "../ui/Feedback";
import { createCopies, type Copies, type Leftover } from "./copies";
import { restoreRow } from "./restore";
import { rowsOf, sameLibrary, type Row } from "./rows";
import { onTyped } from "./waiting";
import { unsavedNow, workKey, type PrayerData } from "./work";

export { checkedAtFirst, type Row } from "./rows";

let copies: Copies | null = null;

/** The open Library's undecided copies. */
export const undecided = signal<readonly Row[]>([]);
/** The dialog about them is up. */
export const asking = signal(false);
/** A choice is being carried out. */
export const restoring = signal(false);
/** The Library whose copies have been looked at. */
const looked = signal<string | null>(null);

/** Unsaved work may still be waiting: nothing moves the Library's files to a new format. */
export const recoveryHolds = (): boolean => {
  const root = liveSession().library?.root;
  return copies !== null && root !== undefined && (looked() !== root || undecided().length > 0);
};

const notBackedUp = () =>
  toast({
    color: "accent",
    title: "Unsaved changes are not backed up",
    message: "After a crash they would be lost. Save to keep them.",
    autoClose: 15_000,
  });

const leftAside = (message: string, path: string) =>
  toast({
    color: "dark",
    title: "Recovery copy left aside",
    message,
    autoClose: 15_000,
    action: path ? { label: isMac ? "Show in Finder" : "Show in folder", onPress: () => void revealPath(path) } : undefined,
  });

/** The app's recovery folder, or null: it cannot be used. Headless runs have none. */
function openStore(): { store: Recovery | null } | null {
  try {
    return { store: new Recovery(process.dataDir ?? "") };
  } catch (error) {
    return String(error).includes("no data folder") ? null : { store: null };
  }
}

/** Reads what waits for the Library `root`; with `ask`, shows the dialog when something does. */
async function look(root: string, ask: boolean): Promise<void> {
  if (!copies) return;
  try {
    const found = copies.leftovers();
    for (const path of found.damaged) leftAside("It is damaged. It stays in the app’s folder.", path);
    for (const path of found.newer) leftAside("A newer version of the app made it. It stays in the app’s folder.", path);
    const mine = found.copies.filter((c) => sameLibrary(c.root, root)).map((c) => ({ ...c, root }));
    const { rows, done } = await rowsOf(mine);
    copies.forget(done);
    if (session().library?.root !== root) return;
    undecided.set(rows);
    if (ask && rows.length > 0) asking.set(true);
  } finally {
    if (session().library?.root === root) looked.set(root);
  }
}

const failed = (error: unknown) => {
  console.error("Could not read recovery copies", error instanceof Error ? error.name : "");
  toast({ color: "accent", title: "Recovery copies not read", message: "They are kept. Open the Library again to try.", autoClose: 15_000 });
};

/** "Restore unsaved changes…": the files are looked at again first. */
export function askAgain(): void {
  const root = untracked(() => session().library?.root);
  if (root) void look(root, true).catch(failed);
}

/** "Restore": the rows the user left checked. The others stay. */
export async function restore(keys: ReadonlySet<string>): Promise<void> {
  const root = untracked(() => session().library?.root);
  if (!copies || !root) return;
  restoring.set(true);
  const left: Row[] = [];
  let first: Row | null = null;
  try {
    for (const row of untracked(undecided)) {
      if (!keys.has(row.key) || session().library?.root !== root) {
        left.push(row);
        continue;
      }
      try {
        const { draft, used, waiting } = await restoreRow(row, root);
        // What could not be restored (print layouts) gets copies of its own, in
        // order. An old one, never rewritten, goes once its rest and the
        // draft's copy are on the disk; one without a rest stays as it is.
        const rests: Leftover[] = [];
        for (const copy of waiting) {
          const rest = copies.add({ ...copy, data: { ...(copy.data as PrayerData), edited: false } });
          if (!rest) continue;
          used.push(copy);
          rests.push(rest);
        }
        if (used.length > 0) copies.supersede(workKey(row.kind, root, row.path), used);
        if (draft && row.kind === "prayer") first ??= row;
        const waits = [...row.copies.filter((c) => !used.includes(c)), ...rests];
        if (waits.length > 0) left.push({ ...row, copies: waits });
      } catch (error) {
        console.error("Could not restore a recovery copy", error instanceof Error ? error.name : "");
        toast({ color: "accent", title: "Not restored", message: `“${row.title}” is kept.` });
        left.push(row);
      }
    }
    // The new drafts' copies; then the old ones go.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await copies.now();
    const path = (first as Row | null)?.path;
    const entry = session().sidebarEntries.find((e) => e.path === path);
    // Another Library may be open after the wait: the same file name is another Prayer there.
    if (entry && session().library?.root === root && !session().selectedPath && !importing()) await session().openEntry(entry);
  } finally {
    restoring.set(false);
    asking.set(false);
    if (session().library?.root === root) undecided.set(left);
  }
}

/** "Discard", confirmed: the checked rows. */
export function discard(keys: ReadonlySet<string>): void {
  const rows = untracked(undecided);
  copies?.forget(rows.filter((row) => keys.has(row.key)).flatMap((row) => row.copies));
  undecided.set(rows.filter((row) => !keys.has(row.key)));
  asking.set(false);
}

/** Closed without a choice. */
export const decideLater = (): void => asking.set(false);

/** A Prayer got another file: what waits of it follows. */
function follow(root: string, from: string, to: string): void {
  const rows = untracked(undecided);
  const moves = (row: Row) => row.kind === "prayer" && row.path === from;
  if (!copies || !rows.some(moves)) return;
  const moved = (copy: Leftover): Leftover => {
    const data = copy.data as PrayerData;
    // The old file's id follows it; a new File name not saved yet stays.
    const renamed = (id: string) => (id === fileStem(from) ? fileStem(to) : id);
    const next = { ...copy, path: to, id: renamed(copy.id), data: { ...data, prayer: data.prayer && { ...data.prayer, id: renamed(data.prayer.id) } } };
    copies!.rewrite(next);
    return next;
  };
  // Grouped anew: something of the new name may wait already.
  void rowsOf(rows.flatMap((row) => (moves(row) ? row.copies.map(moved) : row.copies)))
    .then((next) => {
      copies!.forget(next.done);
      if (session().library?.root === root) undecided.set(next.rows);
    })
    .catch(failed);
}

/** At the real end of the app: everything unsaved was saved or given up. */
export const recoveryGone = (): void => copies?.gone();

/** Call once, with the stores. */
export function startRecovery(): void {
  const opened = openStore();
  if (!opened) return;
  copies = createCopies({ store: opened.store, work: unsavedNow, onProblem: notBackedUp });
  onTyped(() => copies!.changed());
  onPrayerMoved(follow);
  effect(() => {
    liveSession();
    liveImports();
    sourceFiles();
    // Writing a signal inside an effect warns, and the session may still be settling.
    queueMicrotask(() => {
      copies!.sweep();
      copies!.changed();
    });
  });
  // A Library opened (and read through): what was left of it is offered.
  const library = computed(() => {
    const open = liveSession().library;
    return open ? `${open.scanComplete ? "+" : "-"}${open.root}` : "";
  });
  let asked: string | null = null;
  effect(() => {
    const now = library();
    const root = now.slice(1);
    queueMicrotask(() => {
      if (root !== asked) {
        asked = null;
        looked.set(null);
        asking.set(false);
        undecided.set([]);
      }
      if (now.startsWith("+") && asked === null) {
        asked = root;
        void look(root, true).catch(failed);
      }
    });
  });
}
