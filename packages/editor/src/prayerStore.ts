import { readStored, writeStored } from "./stored";

/** One preference per Library and Prayer file, kept under a single localStorage key. */
export function prayerStore<T>(
  storageKey: string,
  /** What is kept of a stored value; undefined = broken, left out. */
  read: (value: unknown) => T | undefined,
) {
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

  function readStore(): Record<string, Record<string, T>> {
    const parsed = readStored(storageKey);
    if (!isRecord(parsed)) return {};
    const store: Record<string, Record<string, T>> = {};
    for (const [root, prayers] of Object.entries(parsed)) {
      if (!isRecord(prayers)) continue;
      const byPath: Record<string, T> = {};
      for (const [path, value] of Object.entries(prayers)) {
        const kept = read(value);
        if (kept !== undefined) byPath[path] = kept;
      }
      if (Object.keys(byPath).length > 0) store[root] = byPath;
    }
    return store;
  }

  return {
    load(libraryRoot: string, path: string): T | undefined {
      return readStore()[libraryRoot]?.[path];
    },

    write(libraryRoot: string, path: string, value: T): void {
      const store = readStore();
      store[libraryRoot] = { ...store[libraryRoot], [path]: value };
      writeStored(storageKey, store);
    },

    remove(libraryRoot: string, path: string): void {
      const store = readStore();
      const byPath = store[libraryRoot];
      if (!byPath || !(path in byPath)) return;
      delete byPath[path];
      if (Object.keys(byPath).length === 0) delete store[libraryRoot];
      writeStored(storageKey, store);
    },

    /** When a Prayer file is renamed (`id` change), its preference goes with it. */
    move(libraryRoot: string, fromPath: string, toPath: string): void {
      if (fromPath === toPath) return;
      const store = readStore();
      const byPath = store[libraryRoot];
      const value = byPath?.[fromPath];
      if (!byPath || value === undefined) return;
      delete byPath[fromPath];
      byPath[toPath] = value;
      writeStored(storageKey, store);
    },
  };
}
