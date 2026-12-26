/** How a Prayer is named to people: by its title, never by a path or ".json". */
import { resolveDisplayTitle } from "@orthodox-prayer-toolkit/core";
import type { PrayerSessionState } from "./types";

/** A file without its folder and ending, for one that has no title. */
export const fileStem = (path: string): string => path.replace(/^.*[\\/]/, "").replace(/\.json$/i, "");

/** The open draft's title, else the catalog's, else the file's own name. */
export function prayerName(state: PrayerSessionState, path: string): string {
  const draft = state.drafts[path];
  if (draft) return resolveDisplayTitle(draft.prayer, state.catalog?.manifest?.defaultVariant ?? null);
  return state.catalog?.entries.find((e) => e.path === path)?.title?.trim() || fileStem(path);
}

/** “A”, “B”; two of one title are told apart by their files, as in the list. */
export function prayerNames(state: PrayerSessionState, paths: readonly string[]): string {
  const names = paths.map((path) => prayerName(state, path));
  return names
    .map((name, i) => (names.indexOf(name) === names.lastIndexOf(name) ? `“${name}”` : `“${name}” (${fileStem(paths[i]!)})`))
    .join(", ");
}
