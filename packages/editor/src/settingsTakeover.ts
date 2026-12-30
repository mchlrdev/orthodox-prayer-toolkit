/**
 * A first start on a computer that had the old Electron app: the Library
 * folders picked there become this app's recent ones.
 */

/** The old app's list of folders picked in a dialog, newest first, in its data folder. */
export const OLD_TRUSTED_FILE = "trusted-libraries.json";
export const TRUSTED_LIBRARIES_KEY = "orthodox-prayer-toolkit.trusted-libraries";

const RECENT_KEY = "orthodox-prayer-toolkit.recent-libraries";
/** As many as `recentLibraries.ts` keeps. */
const MAX_RECENT = 10;
/** Any of these means this app has been used: leave it alone. */
const OWN = [RECENT_KEY, "orthodox-prayer-toolkit.appearance-prefs", TRUSTED_LIBRARIES_KEY];

/** What to store; null when this app has settings already or there is nothing to take. */
export function planTakeover(
  get: (key: string) => string | null,
  oldTrustedText: string | null,
  now: number,
): [key: string, value: string][] | null {
  if (oldTrustedText === null || OWN.some((key) => get(key) !== null)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(oldTrustedText);
  } catch {
    return null;
  }
  const paths = Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string" && v !== "") : [];
  if (paths.length === 0) return null;
  const recent = paths.slice(0, MAX_RECENT).map((path, i) => ({ path, lastOpened: now - i }));
  return [
    [TRUSTED_LIBRARIES_KEY, JSON.stringify(paths)],
    [RECENT_KEY, JSON.stringify(recent)],
  ];
}
