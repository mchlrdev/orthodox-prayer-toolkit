/**
 * Versions are dates: YEAR.MMDD.BUILD (2026.1229.1, 5 January 2027: 2027.105.1),
 * three numbers without leading zeros, so updaters and package formats take them.
 */

/** The version of a release on `date`, one build after those of that day in `versions`. */
export function nextVersion(date, versions) {
  const day = `${date.getFullYear()}.${(date.getMonth() + 1) * 100 + date.getDate()}.`;
  const builds = versions.filter((v) => v.startsWith(day)).map((v) => Number(v.slice(day.length)) || 0);
  return `${day}${Math.max(0, ...builds) + 1}`;
}

/** The versions of releaseNotes.ts's rows, newest first. The notes themselves are not read. */
export function noteVersions(src) {
  const block = src.match(/export const RELEASE_NOTES[^=]*=\s*\[([\s\S]*?)\n\];/);
  return block ? [...block[1].matchAll(/\bversion:\s*"([^"]+)"/g)].map((m) => m[1]) : [];
}

/** releaseNotes.ts with its `next` row named `version`; without one, an empty row is added. */
export function stampNotes(src, version) {
  const next = /version:\s*"next"/;
  if (next.test(src)) return src.replace(next, `version: "${version}"`);
  return src.replace(
    /(export const RELEASE_NOTES[^=]*=\s*\[)/,
    `$1\n  {\n    version: "${version}",\n    items: [],\n  },`,
  );
}
