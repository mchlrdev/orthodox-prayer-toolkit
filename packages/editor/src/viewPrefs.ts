import { prayerStore } from "./prayerStore";
import type { ActiveVariant } from "./variant";

function isActiveVariant(value: unknown): value is ActiveVariant {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ActiveVariant).lang === "string" &&
    typeof (value as ActiveVariant).variant === "string" &&
    (value as ActiveVariant).lang.length > 0 &&
    (value as ActiveVariant).variant.length > 0
  );
}

const views = prayerStore<ActiveVariant[]>("orthodox-prayer-toolkit.prayer-views", (value) => {
  if (!Array.isArray(value)) return undefined;
  const cleaned = value.filter(isActiveVariant);
  return cleaned.length > 0 ? cleaned : undefined;
});

/** Saved column layout for a prayer (may be empty / stale). */
export function loadPrayerView(
  libraryRoot: string,
  path: string,
): ActiveVariant[] | null {
  const cols = views.load(libraryRoot, path);
  return cols ? cols.map((c) => ({ ...c })) : null;
}

export function savePrayerView(
  libraryRoot: string,
  path: string,
  columns: ActiveVariant[],
): void {
  if (columns.length === 0) return;
  views.write(libraryRoot, path, columns.map((c) => ({ lang: c.lang, variant: c.variant })));
}

export const removePrayerView = views.remove;
export const movePrayerView = views.move;
