/**
 * Recovery copies: what is unsaved, kept in the app's data folder for after a
 * crash, a force quit or a power cut. Not a save: no Library file is touched.
 *
 * The caller says what is unsaved now (`work`) and calls `changed` or `sweep`.
 * From that: a copy is written about 2 s after the last change (at the latest
 * every 10 s), and removed at once when its work is no longer unsaved. Copies
 * left by an app that is gone are `leftovers`; they stay until `forget`, or
 * until what took their place is on the disk (`supersede`).
 *
 * The thread of the UI only passes on what changed: each piece of a long list
 * (Blocks, segments) once, then by its number. Rust writes the file.
 */
export type CopyInfo = {
  kind: "prayer" | "import";
  /** The Library, and the Prayer's file in it. */
  root: string;
  path: string;
  id: string;
  title: string;
};

export type Content = CopyInfo & {
  data: unknown;
  /** Lists in `data` that are sent piece by piece: their items never change. */
  lists: readonly (readonly object[])[];
  /** The values it is made from: all as last written, nothing is written again. */
  same: readonly unknown[];
};

export type Work = {
  /** One copy per key. */
  key: string;
  /** Built only when the copy is written. */
  read: () => Content;
};

export type Leftover = CopyInfo & { name: string; time: number; data: unknown };

/** The files (`toolkit-native`'s `Recovery`). */
export type CopyStore = {
  owner(): string;
  write(name: string, texts: string[], runs: number[][], ids: number[], fresh: string[]): void;
  remove(name: string): void;
  settle(): void;
  failed(): boolean;
  leftovers(): string[];
  /** A file of one's own that is listed among the leftovers. */
  claim(name: string): void;
  read(name: string): string | null;
  /** The path of the file set aside, or an empty string. */
  setAside(name: string, why: string): string;
};

const FORMAT = 1;
const IDLE_MS = 2000;
const LATEST_MS = 10_000;
/** New pieces turned to text in one turn: more wait for the next one. */
const SLICE = 120;

/** A piece's number, and the write it was last part of. */
type Piece = { id: number; in: number };
/** `last`: the last write, whose pieces the writer still has. */
type Held = { name: string; pieces: WeakMap<object, Piece>; last: number; same?: readonly unknown[] };

export type Copies = ReturnType<typeof createCopies>;

export function createCopies(options: {
  /** Null: the folder cannot be used. */
  store: CopyStore | null;
  /** Everything unsaved now. */
  work: () => Work[];
  /** Said once: copies cannot be written. */
  onProblem: () => void;
}) {
  const { store, work } = options;
  const held = new Map<string, Held>();
  /** Leftovers whose work is in a draft now, by its key: gone when that draft's copy is on the disk. */
  const behind = new Map<string, Leftover[]>();
  let pieces = 0;
  let writeNo = 0;
  let names = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let first = 0;
  let last = 0;
  /** Writes follow one another. */
  let writes: Promise<void> = Promise.resolve();
  let told = false;

  const problem = () => {
    if (told) return;
    told = true;
    options.onProblem();
  };

  const arm = (ms: number) => {
    timer = setTimeout(tick, ms);
  };
  const tick = () => {
    const now = Date.now();
    const quiet = IDLE_MS - (now - last);
    const due = LATEST_MS - (now - first);
    if (quiet > 0 && due > 0) return arm(Math.min(quiet, due));
    timer = null;
    void write();
  };

  /** Something unsaved may have changed. Cheap: called per key. */
  function changed(): void {
    last = Date.now();
    if (timer === null) {
      first = last;
      arm(IDLE_MS);
    }
  }

  /** Removes, now, the copies of what is not unsaved any more. */
  function sweep(wanted?: Work[]): void {
    if (!store || (held.size === 0 && behind.size === 0)) return;
    wanted ??= work();
    const keys = new Set(wanted.map((w) => w.key));
    for (const [key, copy] of held) {
      if (keys.has(key)) continue;
      held.delete(key);
      store.remove(copy.name);
    }
    for (const [key, older] of behind) {
      if (keys.has(key)) continue;
      behind.delete(key);
      forget(older);
    }
  }

  const newName = () => `${store!.owner()}~${Date.now().toString(36)}-${++names}.json`;

  async function put(item: Work): Promise<void> {
    let since = performance.now();
    const took = () => {
      if (process.env.PRAYER_EDITOR_TIMING) console.log(`TIMING recovery ${(performance.now() - since).toFixed(2)}`);
    };
    const content = item.read();
    let copy = held.get(item.key);
    if (!copy) held.set(item.key, (copy = { name: newName(), pieces: new WeakMap(), last: 0 }));
    const { data, lists, same, ...info } = content;
    if (copy.same?.length === same.length && same.every((value, i) => value === copy.same![i])) return;
    // The lists stand in the text as marks; no typed text can look like one.
    const mark = `\u0000${Math.random().toString(36).slice(2)}:`;
    const runs: (readonly object[])[] = [];
    const whole = JSON.stringify({ format: FORMAT, ...info, time: Date.now(), data }, (_, value: unknown) => {
      if (!Array.isArray(value) || !lists.includes(value as object[])) return value;
      runs.push(value as object[]);
      return `${mark}${runs.length - 1}`;
    });
    const texts = whole.split(new RegExp(`"${JSON.stringify(mark).slice(1, -1).replace(/\\/g, "\\\\")}\\d+"`));
    for (let i = 0; i < texts.length; i++) {
      if (i > 0) texts[i] = `]${texts[i]}`;
      if (i < runs.length) texts[i] = `${texts[i]}[`;
    }
    /** Ends the turn: a long Prayer does not hold a frame. False: saved or discarded meanwhile. */
    const pause = async (): Promise<boolean> => {
      took();
      await new Promise((resolve) => setTimeout(resolve, 0));
      since = performance.now();
      return held.get(item.key) === copy;
    };
    if (runs.some((run) => run.length > SLICE) && !(await pause())) return;
    const write = ++writeNo;
    const ids: number[] = [];
    const fresh: string[] = [];
    const used: number[][] = [];
    let slice = 0;
    for (const run of runs) {
      const list: number[] = [];
      for (const piece of run) {
        let known = copy.pieces.get(piece);
        const has = known !== undefined && (known.in === copy.last || known.in === write);
        if (known) known.in = write;
        else copy.pieces.set(piece, (known = { id: ++pieces, in: write }));
        list.push(known.id);
        if (has) continue;
        ids.push(known.id);
        fresh.push(JSON.stringify(piece));
        if (++slice === SLICE) {
          slice = 0;
          if (!(await pause())) return;
        }
      }
      used.push(list);
    }
    copy.last = write;
    copy.same = same;
    store!.write(copy.name, texts, used, ids, fresh);
    took();
  }

  async function writeAll(): Promise<void> {
    const wanted = work();
    sweep(wanted);
    if (!store) {
      if (wanted.length > 0) problem();
      return;
    }
    for (const item of wanted) await put(item);
    if (behind.size > 0) {
      // What stood behind goes only once the new copy is on the disk.
      store.settle();
      if (!check()) return;
      for (const [key, older] of behind) {
        if (!held.has(key)) continue;
        behind.delete(key);
        forget(older);
      }
    } else if (wanted.length > 0) setTimeout(check, 500);
  }

  /** Whether the writer could do all it was asked; what it holds is unknown when not. */
  function check(): boolean {
    if (!store?.failed()) return true;
    for (const copy of held.values()) {
      copy.pieces = new WeakMap();
      copy.same = undefined;
    }
    problem();
    return false;
  }

  function write(): Promise<void> {
    writes = writes.then(writeAll).catch((error: unknown) => {
      console.error("Could not write a recovery copy", error instanceof Error ? error.name : "");
      problem();
    });
    return writes;
  }

  /** Writes what is unsaved now, without waiting for the time. */
  async function now(): Promise<void> {
    await write();
    store?.settle();
    check();
  }

  /** The work of `key` is a draft again: its `older` copies stay until the draft's copy is written. */
  function supersede(key: string, older: readonly Leftover[]): void {
    behind.set(key, [...(behind.get(key) ?? []), ...older]);
    changed();
  }

  /**
   * A new leftover beside the others, on the disk when this returns: what stays
   * of one that gave the rest of its work to a draft. Null: it could not be
   * written.
   */
  function add(copy: Leftover): Leftover | null {
    if (!store) return null;
    const { name: _, ...rest } = copy;
    const name = newName();
    store.write(name, [JSON.stringify({ format: FORMAT, ...rest })], [], [], []);
    store.settle();
    if (!check()) return null;
    store.claim(name);
    return { ...copy, name };
  }

  /** Puts a changed leftover in its own place. */
  function rewrite(copy: Leftover): void {
    const { name, ...rest } = copy;
    store?.write(name, [JSON.stringify({ format: FORMAT, ...rest })], [], [], []);
  }

  /**
   * The copies of apps that are gone, oldest first. One that cannot be used is
   * set aside and counted, once.
   */
  function leftovers(): { copies: Leftover[]; damaged: string[]; newer: string[] } {
    const found = { copies: [] as Leftover[], damaged: [] as string[], newer: [] as string[] };
    const waiting = new Set([...behind.values()].flat().map((copy) => copy.name));
    for (const name of store?.leftovers() ?? []) {
      if (waiting.has(name)) continue;
      const text = store!.read(name);
      let copy: (Partial<Leftover> & { format?: unknown }) | null = null;
      try {
        copy = text === null ? null : (JSON.parse(text) as Partial<Leftover> & { format?: unknown });
      } catch {
        copy = null;
      }
      if (copy && typeof copy.format === "number" && copy.format > FORMAT) {
        found.newer.push(store!.setAside(name, "newer"));
      } else if (
        !copy ||
        copy.format !== FORMAT ||
        (copy.kind !== "prayer" && copy.kind !== "import") ||
        typeof copy.root !== "string" ||
        typeof copy.path !== "string" ||
        typeof copy.data !== "object" ||
        copy.data === null
      ) {
        found.damaged.push(store!.setAside(name, "damaged"));
      } else {
        found.copies.push({ ...(copy as Leftover), name, title: String(copy.title ?? ""), time: Number(copy.time) || 0 });
      }
    }
    found.copies.sort((a, b) => a.time - b.time);
    return found;
  }

  /** The app is going, with everything saved or given up: its copies go. */
  function gone(): void {
    for (const copy of held.values()) store?.remove(copy.name);
    held.clear();
    for (const older of behind.values()) forget(older);
    behind.clear();
    if (timer !== null) clearTimeout(timer);
    timer = null;
    store?.settle();
  }

  /** The user's decision, or nothing left in them: these leftovers go. */
  function forget(copies: readonly Leftover[]): void {
    for (const copy of copies) store?.remove(copy.name);
  }

  return { changed, sweep: () => sweep(), now, gone, leftovers, forget, supersede, add, rewrite };
}
