import {
  layoutPathFor,
  prayerFilename,
  prayerIdKey,
  resolveDisplayTitle,
  validateForWrite,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";
import type { SessionNotice } from "./types";
import { trashWord } from "../trashWord";
import { fileStem } from "./names";
import type { PrayerToolkitApi } from "../host";
import { plainProblem } from "../plainProblem";
import { plainError } from "./plainError";
import { prayerFileText } from "./prayerFileText";
import type { PersistResult } from "./types";
import type { CatalogEntry } from "../catalog/types";

export { prayerFileText };

export async function textAt(api: PrayerToolkitApi, root: string, path: string): Promise<string | null> {
  return (await api.exists(root, path)) ? api.readText(root, path) : null;
}

/**
 * Rename a file without ever replacing another. A change of case only goes
 * through a free name (macOS and Windows see one file); when the second step
 * fails, the file gets its old name back. That name is one the Library lists,
 * so a crash between the steps hides nothing.
 */
async function move(api: PrayerToolkitApi, root: string, from: string, to: string): Promise<void> {
  if (from.toLowerCase() !== to.toLowerCase()) return api.renameFile(root, from, to);
  const temp = from.replace(/(\.layout)?\.json$/i, `.renaming-${Date.now()}$&`);
  await api.renameFile(root, from, temp);
  try {
    await api.renameFile(root, temp, to);
  } catch (err) {
    try {
      await api.renameFile(root, temp, from);
    } catch {
      throw new Error(`${plainError(err)} The file is now at ${temp}.`);
    }
    throw err;
  }
}

/**
 * A layout file at `prayerPath` with no Prayer of its own was left behind: a
 * new Prayer there must not take it over. To the Trash, else aside under a free
 * name. Returns what to say (null: there was none); throws when it stays.
 */
export async function setAsideLayout(api: PrayerToolkitApi, root: string, prayerPath: string): Promise<string | null> {
  const path = layoutPathFor(prayerPath);
  if (!(await api.exists(root, path))) return null;
  const left = `A print layout left behind at ${path} was`;
  if (api.trashText && (await api.trashText(root, path, await api.readText(root, path))) === "trashed") {
    return `${left} moved to the ${trashWord(api)}.`;
  }
  for (let n = 1; ; n++) {
    const aside = layoutPathFor(prayerPath.replace(/\.json$/i, `.left-behind${n > 1 ? `-${n}` : ""}.json`));
    if (await api.exists(root, aside)) continue;
    await api.renameFile(root, path, aside);
    return `${left} renamed to ${aside}.`;
  }
}

/**
 * Move a Prayer's layout file (`{id}.layout.json`) along with the Prayer.
 * Never overwrites: one left behind at the target goes aside first. The Prayer
 * is saved by then, so what happened to a layout is returned for the user.
 */
export async function moveLayoutFile(
  api: PrayerToolkitApi,
  libraryRoot: string,
  fromPrayer: string,
  toPrayer: string,
): Promise<string | null> {
  const from = layoutPathFor(fromPrayer);
  const to = layoutPathFor(toPrayer);
  if (from === to) return null;
  const stayed = (why: string) => `The print layout stayed at ${from} and was not moved to ${to}. ${why}`;
  try {
    // A change of case only is the same file, not one left behind.
    const aside = from.toLowerCase() === to.toLowerCase() ? null : await setAsideLayout(api, libraryRoot, toPrayer);
    if (await api.exists(libraryRoot, from)) await move(api, libraryRoot, from, to);
    return aside;
  } catch (err) {
    console.error("Cannot move the print layout", err);
    return stayed(plainError(err));
  }
}

/**
 * Delete a Prayer's layout file, if it has one: to the Trash where the Prayer
 * went. Returns what to say when it stays.
 */
export async function deleteLayoutFile(
  api: PrayerToolkitApi,
  libraryRoot: string,
  prayerPath: string,
  confirmed?: string | null,
): Promise<string | null> {
  const path = layoutPathFor(prayerPath);
  const stays = `The print layout stayed at ${path}.`;
  try {
    const expected = confirmed === undefined ? await textAt(api, libraryRoot, path) : confirmed;
    if (expected === null) return null;
    if (api.trashText && confirmed === undefined) {
      const outcome = await api.trashText(libraryRoot, path, expected);
      if (outcome === "no-trash") return `${stays} It cannot be moved to the ${trashWord(api)}.`;
      if (outcome === "changed") return `${stays} It was changed outside the app.`;
    } else if (!(await api.deleteText(libraryRoot, path, expected))) return `${stays} It was changed outside the app.`;
    return null;
  } catch (err) {
    console.error("Cannot delete the print layout", err);
    return `${stays} ${plainError(err)}`;
  }
}

/** What happened to a layout file beside a Prayer that was made or deleted. */
export const layoutNotice = (message: string): SessionNotice => ({ color: "dark", title: "Print layout", message, autoClose: 15_000 });

/** Saved, but a file beside it (the print layout) could not follow. */
export const warningNotice = (warning: string): SessionNotice => ({
  color: "dark",
  title: "Saved, but not everything",
  message: warning,
  autoClose: 15_000,
});

const taken = (prayer: Prayer): string => `A prayer with the file name “${prayer.id}” already exists.`;

const targetOf = (path: string, prayer: Prayer): string => path.slice(0, path.lastIndexOf("/") + 1) + prayerFilename(prayer.id);

/** Why `prayer` cannot be written from `path`, before any file is touched; null: it can. */
export function writeRefusal(
  path: string,
  prayer: Prayer,
  catalogEntries: Iterable<Pick<CatalogEntry, "path" | "id">>,
  result = validateForWrite(prayer),
): string | null {
  if (!result.ok) {
    // One at a time: the first, with the Prayer it is in.
    return `“${resolveDisplayTitle(prayer)}”: ${plainProblem(result.errors[0]!, { prayer })}`;
  }
  const target = targetOf(path, prayer);
  if (target === path) return null;
  // Also by file name: a file deleted outside may still be open, with edits.
  for (const e of catalogEntries) {
    if (e.path === path) continue;
    if ((e.id !== null && prayerIdKey(e.id) === prayerIdKey(prayer.id)) || e.path.toLowerCase() === target.toLowerCase()) {
      return taken(prayer);
    }
  }
  return null;
}

/**
 * Write a prayer to the library, renaming the file (in its folder) when the
 * id changes. `expected` is the file text the draft came from (null: there was
 * no file): a file that holds something else is left alone and reported as
 * `disk`. A rename never overwrites: it is refused when another catalog entry
 * already has the id or a file appears at the target meanwhile.
 */
export async function persistPrayer(
  api: PrayerToolkitApi,
  libraryRoot: string,
  path: string,
  prayer: Prayer,
  expected: string | null,
  catalogEntries: Iterable<Pick<CatalogEntry, "path" | "id">> = [],
  result = validateForWrite(prayer),
): Promise<PersistResult> {
  const refused = writeRefusal(path, prayer, catalogEntries, result);
  if (refused) return { ok: false, message: refused };
  if (!result.ok) throw new Error("validated above");

  const targetName = prayerFilename(prayer.id);
  const currentBase = path.slice(path.lastIndexOf("/") + 1);
  const targetPath = targetOf(path, prayer);
  const text = prayerFileText(result.prayer);
  const name = `“${resolveDisplayTitle(prayer)}”`;
  const changed = async (): Promise<PersistResult> => {
    const disk = await textAt(api, libraryRoot, path);
    return {
      ok: false,
      message: `${name} was ${disk === null ? "deleted" : "changed"} outside the app.`,
      disk: { text: disk },
    };
  };
  const saved = async (): Promise<PersistResult> => {
    const warning = await moveLayoutFile(api, libraryRoot, path, targetPath);
    return { ok: true, path: targetPath, text, ...(warning ? { warning } : {}) };
  };

  try {
    if (currentBase === targetName) {
      return (await api.replaceText(libraryRoot, path, expected, text)) ? { ok: true, path, text } : await changed();
    }
    if (expected !== null && currentBase.toLowerCase() === targetName.toLowerCase()) {
      // Only the case changes: rename first, then compare and write in one.
      await move(api, libraryRoot, path, targetPath);
      let replaced = false;
      try {
        replaced = await api.replaceText(libraryRoot, targetPath, expected, text);
      } finally {
        if (!replaced) await move(api, libraryRoot, targetPath, path);
      }
      return replaced ? await saved() : await changed();
    }
    // The draft has no file (deleted outside): one that is back is not ours.
    if (expected === null && (await api.exists(libraryRoot, path))) return await changed();
    if (!(await api.createText(libraryRoot, targetPath, text))) return { ok: false, message: taken(prayer) };
    if (expected !== null) {
      // The old file goes only while it is still what the draft came from, and
      // the new one is taken back only while it is still what was just written.
      let gone = false;
      let bothStay = false;
      try {
        gone = await api.deleteText(libraryRoot, path, expected);
      } finally {
        if (!gone) bothStay = !(await api.deleteText(libraryRoot, targetPath, text).catch(() => false));
      }
      if (bothStay) {
        return {
          ok: false,
          message: `${name} was changed outside the app under its old and its new file name (“${fileStem(path)}”, “${fileStem(targetPath)}”). Both are kept: check which one to delete.`,
        };
      }
      if (!gone) return await changed();
    }
    return await saved();
  } catch (err) {
    return { ok: false, message: plainError(err) };
  }
}
