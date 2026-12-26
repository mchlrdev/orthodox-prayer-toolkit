/**
 * No dialog over a dialog, for every dialog at once (ui/Modal.tsx): of those
 * that are open, one shows. A "guard" (quit, close, "Unsaved changes") takes
 * the place of whatever shows, which comes back as it was when the guard goes.
 * One that opens by itself ("waits": update, agent, migration) stays away until
 * nothing else is open. The rest are the user's, the newest in front.
 */
import { cleanup, computed, effect, signal, untracked, type Accessor } from "nsh";

export type DialogRank = "guard" | "user" | "waits";

/** `rank` is read where it counts: a waiting dialog can be called to the front. */
type Entry = { rank: () => DialogRank; at: number };

const RANK: Record<DialogRank, number> = { waits: 0, user: 1, guard: 2 };

const open = signal<readonly Entry[]>([]);
let next = 0;

const front = computed(() =>
  open().reduce<Entry | null>((best, entry) => {
    if (!best) return entry;
    const rank = entry.rank();
    const held = best.rank();
    if (RANK[rank] > RANK[held]) return entry;
    if (rank !== held) return best;
    // Those that wait take turns; of the others the newest is in front.
    const later = entry.at > best.at;
    return (rank === "waits" ? !later : later) ? entry : best;
  }, null),
);

/** How many dialogs are open, shown or not: shortcuts pause and the content blurs. */
export const modalCount = computed(() => open().length);

export type Turn = {
  /** To be built: once shown it stays, so that what was typed stays. */
  mounted: Accessor<boolean>;
  /** The one the user sees. */
  shown: Accessor<boolean>;
};

/** A dialog's place among the others while `isOpen`. */
export function dialogTurn(rank: () => DialogRank, isOpen: () => boolean): Turn {
  const mine = signal<Entry | null>(null);
  const mounted = signal(false);
  const shown = () => mine() !== null && front() === mine();
  // Written a microtask later: a signal written inside the effect's run would
  // restart the graph from within.
  // Its yes or no only: what that is read from changes with every edit, and a
  // dialog that took its turn anew would be built anew, losing where one was.
  const wanted = computed(() => Boolean(isOpen()));
  effect(() => {
    if (!wanted()) return;
    const entry: Entry = { rank, at: next++ };
    queueMicrotask(() => {
      open.set([...untracked(open), entry]);
      mine.set(entry);
    });
    cleanup(() =>
      queueMicrotask(() => {
        open.set(untracked(open).filter((e) => e !== entry));
        mine.set(null);
        mounted.set(false);
      }),
    );
  });
  effect(() => {
    if (shown()) queueMicrotask(() => mounted.set(true));
  });
  return { mounted, shown };
}
