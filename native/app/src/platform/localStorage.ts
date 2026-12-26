/**
 * The synchronous `localStorage` the shared prefs modules expect, mirrored
 * into nsh's persistent Storage. `hydrate()` loads it once before the first
 * screen; writes go to disk in order behind the caller's back.
 */
import { Storage } from "nsh";

const cache = new Map<string, string>();
let pending: Promise<unknown> = Promise.resolve();
/** Keys whose last write failed: written again on the next change of the same value. */
const unsaved = new Set<string>();

/** Said once a run: the screens go on as if the setting was kept. */
let saveFailed: (() => void) | null = null;
export const onSettingNotSaved = (say: () => void): void => void (saveFailed = say);

function persist(key: string, write: () => Promise<unknown>): void {
  pending = pending.then(write).then(
    () => unsaved.delete(key),
    (error: unknown) => {
      console.error("Could not save a setting", error);
      unsaved.add(key);
      saveFailed?.();
      saveFailed = null;
    },
  );
}

export const localStorageMirror = {
  getItem: (key: string): string | null => cache.get(key) ?? null,
  setItem(key: string, value: string): void {
    if (cache.get(key) === value && !unsaved.has(key)) return;
    cache.set(key, value);
    persist(key, () => Storage.setItem(key, value));
  },
  removeItem(key: string): void {
    if (!cache.delete(key) && !unsaved.has(key)) return;
    persist(key, () => Storage.removeItem(key));
  },
  clear(): void {
    cache.clear();
    unsaved.clear();
    persist("", () => Storage.clear());
  },
  key: (index: number): string | null => [...cache.keys()][index] ?? null,
  get length(): number {
    return cache.size;
  },
};

export async function hydrateLocalStorage(): Promise<void> {
  for (const key of await Storage.keys()) {
    const value = await Storage.getItem(key);
    if (value !== null) cache.set(key, value);
  }
}

/** Waits for every write so far; false when the one of `key` did not reach the disk. */
export async function settingsSaved(key?: string): Promise<boolean> {
  await pending;
  return key === undefined ? unsaved.size === 0 : !unsaved.has(key);
}
