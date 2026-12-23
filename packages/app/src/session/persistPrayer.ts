import {
  layoutPathFor,
  normalizeFormatVersion,
  normalizePrayerVariants,
  prayerFilename,
  prayerIdKey,
  validate,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";
import type { PrayerToolkitApi } from "../../electron/preload";
import type { PersistResult } from "./types";

/**
 * Canonical on-disk text for a prayer file. `formatVersion` is written (first
 * key) only when needed (3 with declared `kinds`, 2 with speakers); plain
 * files serialize exactly as before, so older apps can still open them.
 */
export function prayerFileText(prayer: Prayer): string {
  const normalized = normalizeFormatVersion(normalizePrayerVariants(prayer));
  const { formatVersion, ...rest } = normalized;
  const ordered = formatVersion === undefined ? rest : { formatVersion, ...rest };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/**
 * Move a Prayer's layout file (`{id}.layout.json`) along with the Prayer.
 * Never overwrites a layout already at the target; a failure only logs (the
 * Prayer itself is saved by then).
 */
export async function moveLayoutFile(
  api: PrayerToolkitApi,
  libraryRoot: string,
  fromPrayer: string,
  toPrayer: string,
): Promise<void> {
  const from = layoutPathFor(fromPrayer);
  const to = layoutPathFor(toPrayer);
  if (from === to) return;
  try {
    if (!(await api.exists(libraryRoot, from))) return;
    if (from.toLowerCase() === to.toLowerCase()) {
      // Case only: through a free name, as for the Prayer.
      const slash = from.lastIndexOf("/");
      const temp = `${from.slice(0, slash + 1)}.${Date.now()}-${from.slice(slash + 1)}`;
      await api.renameFile(libraryRoot, from, temp);
      await api.renameFile(libraryRoot, temp, to);
      return;
    }
    if (await api.exists(libraryRoot, to)) return;
    await api.renameFile(libraryRoot, from, to);
  } catch (err) {
    console.error("Cannot move the print layout", err);
  }
}

/** Delete a Prayer's layout file, if it has one. */
export async function deleteLayoutFile(api: PrayerToolkitApi, libraryRoot: string, prayerPath: string): Promise<void> {
  const path = layoutPathFor(prayerPath);
  try {
    if (await api.exists(libraryRoot, path)) await api.deleteFile(libraryRoot, path);
  } catch (err) {
    console.error("Cannot delete the print layout", err);
  }
}

/**
 * Write a prayer to the library, renaming the file (in its folder) when the
 * id changes. A rename never overwrites: it is refused when another catalog
 * entry already has the id or a file appears at the target meanwhile.
 */
export async function persistPrayer(
  api: PrayerToolkitApi,
  libraryRoot: string,
  path: string,
  prayer: Prayer,
  catalogEntries: readonly { path: string; id: string | null }[] = [],
): Promise<PersistResult> {
  const result = validate(prayer);
  if (!result.ok) {
    return {
      ok: false,
      message: `“${prayer.id}”: fix validation errors first.`,
    };
  }

  const targetName = prayerFilename(prayer.id);
  const slash = path.lastIndexOf("/");
  const folder = slash >= 0 ? path.slice(0, slash + 1) : "";
  const currentBase = path.slice(folder.length);
  const content = prayerFileText(result.prayer);
  try {
    if (currentBase === targetName) {
      await api.writeText(libraryRoot, path, content);
      return { ok: true, path };
    }
    const targetPath = folder + targetName;
    const clash = catalogEntries.find(
      (e) => e.id !== null && prayerIdKey(e.id) === prayerIdKey(prayer.id) && e.path !== path,
    );
    if (clash) {
      return {
        ok: false,
        message: `Id collision: “${prayer.id}” already exists as ${clash.path}.`,
      };
    }
    if (currentBase.toLowerCase() === targetName.toLowerCase()) {
      // Only the case changes: macOS and Windows see one file, so a create
      // would collide with itself. Rename through a free name, then write.
      const temp = `${folder}.${Date.now()}-${currentBase}`;
      await api.renameFile(libraryRoot, path, temp);
      await api.renameFile(libraryRoot, temp, targetPath);
      await api.writeText(libraryRoot, targetPath, content);
      await moveLayoutFile(api, libraryRoot, path, targetPath);
      return { ok: true, path: targetPath };
    }
    if (!(await api.createText(libraryRoot, targetPath, content))) {
      return {
        ok: false,
        message: `Id collision: ${targetPath} already exists.`,
      };
    }
    await api.deleteFile(libraryRoot, path);
    await moveLayoutFile(api, libraryRoot, path, targetPath);
    return { ok: true, path: targetPath };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
