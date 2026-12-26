import { normalizeFormatVersion, normalizePrayerVariants, type Prayer } from "@orthodox-prayer-toolkit/core";

/** Why a write of the whole Library skips a file it had read. */
export const CHANGED_OUTSIDE = "changed outside the app";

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
