/** A version by date (YEAR.MMDD.BUILD) as people read it; an older one as it is. */
export function versionLabel(version: string): string {
  const match = /^(20\d\d)\.([1-9]\d{2,3})\.([1-9]\d*)$/.exec(version);
  if (!match) return version;
  const [, year, monthDay, build] = match;
  const two = (n: number) => String(n).padStart(2, "0");
  const day = `${two(Number(monthDay) % 100)}.${two(Math.floor(Number(monthDay) / 100))}.${year}`;
  return build === "1" ? day : `${day} (${build})`;
}

/** The heading of a What's new entry: old versions keep their "v". */
export function notesHeading(version: string): string {
  const label = versionLabel(version);
  return label === version ? `v${version}` : label;
}
