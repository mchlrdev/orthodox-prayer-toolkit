import { useCallback, useEffect, useRef, useState } from "react";
import {
  emptyMemory,
  memoryFileText,
  sanitizeMemory,
  type LibraryMemory,
  type ValidationError,
} from "@orthodox-prayer-toolkit/core";
import { isBrowserDev } from "@orthodox-prayer-toolkit/editor/host";
import { getImportApi } from "../host";

export const MEMORY_FILE = ".orthodox-prayer-toolkit/memory.json";

type Change = (memory: LibraryMemory) => LibraryMemory;
const applied = (memory: LibraryMemory, changes: readonly Change[]): LibraryMemory => changes.reduce((m, change) => change(m), memory);

export type LibraryMemoryState = {
  memory: LibraryMemory;
  /** The memory right now, including changes made earlier in this turn. */
  current: () => LibraryMemory;
  /** Problems in `memory.json`; while non-empty the app does not rewrite it. */
  errors: ValidationError[];
  /** Change and write the memory; false when the file has errors or no Library is open. */
  update: (change: (memory: LibraryMemory) => LibraryMemory) => boolean;
  /** Resolves once every change is written (before quitting). */
  settled: () => Promise<void>;
};

function parse(text: string | null): { memory: LibraryMemory; errors: ValidationError[] } {
  if (text === null) return { memory: emptyMemory(), errors: [] };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { memory: emptyMemory(), errors: [{ path: "/", message: "memory.json is not valid JSON" }] };
  }
  return sanitizeMemory(data);
}

/**
 * The open Library's memory (`.orthodox-prayer-toolkit/memory.json`): read
 * when the Library opens or the file changes on disk, written after every
 * change, one write at a time and only over what was just read: the changes go
 * on top of whatever the file holds by then. A file with errors is read as far
 * as it is valid and never rewritten, so nothing in it is lost.
 */
export function useLibraryMemory(
  root: string | null,
  /** A read or write failed: the app says so. */
  onProblem: (title: string, message: string) => void,
): LibraryMemoryState {
  const problem = useRef(onProblem);
  problem.current = onProblem;
  const [state, setState] = useState(() => ({ memory: emptyMemory(), errors: [] as ValidationError[] }));
  const ref = useRef(state);
  const writes = useRef<Promise<void>>(Promise.resolve());
  /** Changes not in the file yet, of the Library `root`. */
  const pending = useRef<{ root: string | null; changes: Change[] }>({ root, changes: [] });
  if (pending.current.root !== root) pending.current = { root, changes: [] };

  const set = useCallback((next: typeof state) => {
    ref.current = next;
    setState(next);
  }, []);

  useEffect(() => {
    set({ memory: emptyMemory(), errors: [] });
    if (!root) return;
    const api = getImportApi();
    let live = true;
    const load = () =>
      api
        .readLibraryMemory(root)
        .then((text) => {
          const read = parse(text);
          if (live) set({ ...read, memory: applied(read.memory, pending.current.changes) });
        })
        .catch((error: unknown) => {
          console.error("Cannot read the Library memory", error);
          if (!live) return;
          // As a damaged file: what it holds is unknown, so it is not rewritten.
          set({ memory: emptyMemory(), errors: [{ path: "/", message: "memory.json cannot be read" }] });
          problem.current("Library memory not read", "The file cannot be read and stays as it is.");
        });
    void load();
    const unsubscribe = isBrowserDev()
      ? undefined
      : api.onLibraryChanged(({ root: changed, paths }) => {
          if (changed === root && paths.some((p) => p.replace(/\\/g, "/") === MEMORY_FILE)) void load();
        });
    return () => {
      live = false;
      unsubscribe?.();
    };
  }, [root, set]);

  /** Puts the pending changes on top of what the file holds now. */
  const write = useCallback(
    async (of: { root: string; changes: Change[] }): Promise<void> => {
      const api = getImportApi();
      // Changed between the read and the write: read once more.
      for (let tries = 0; tries < 3; tries++) {
        const todo = [...of.changes];
        if (todo.length === 0) return;
        const disk = await api.readLibraryMemory(of.root);
        const read = parse(disk);
        if (read.errors.length > 0) {
          if (pending.current === of) set(read);
          throw new Error("memory.json has problems");
        }
        const memory = applied(read.memory, todo);
        if (!(await api.replaceText(of.root, MEMORY_FILE, disk, memoryFileText(memory)))) continue;
        of.changes.splice(0, todo.length);
        if (pending.current === of) set({ memory: applied(memory, of.changes), errors: [] });
        return;
      }
      throw new Error("memory.json keeps changing");
    },
    [set],
  );

  const update = useCallback(
    (change: Change): boolean => {
      const cur = ref.current;
      if (!root || cur.errors.length > 0) return false;
      const memory = change(cur.memory);
      if (memory === cur.memory) return true;
      set({ memory, errors: [] });
      const of = pending.current as { root: string; changes: Change[] };
      of.changes.push(change);
      writes.current = writes.current
        .then(() => write(of))
        .catch((error: unknown) => {
          console.error("Cannot write the Library memory", error);
          // The change stays here and goes with the next write.
          problem.current("Library memory not saved", "It is tried again with the next change.");
        });
      return true;
    },
    [root, set, write],
  );

  return {
    memory: state.memory,
    current: useCallback(() => ref.current.memory, []),
    /** Resolves once every change is written (before quitting). */
    settled: useCallback(() => writes.current, []),
    errors: state.errors,
    update,
  };
}
