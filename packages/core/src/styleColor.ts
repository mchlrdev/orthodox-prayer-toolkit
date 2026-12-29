/** Semantic kind text colors — resolved to CSS vars in the app. */
export type StyleColorToken = "base" | "accent";

/** Legacy Accent hex — used only for migrating old style configs. */
export const LEGACY_ACCENT_HEX = "#8b2942";

/**
 * Map a style color value to a token.
 * - `base` / `accent` pass through
 * - known Accent hex → `accent`
 * - any other safe hex → `base` (legacy migration)
 * - otherwise null (invalid)
 */
export function normalizeStyleColor(value: string): StyleColorToken | null {
  const t = value.trim().toLowerCase();
  if (t === "base" || t === "accent") return t;

  if (!/^#?([0-9a-f]{3}|[0-9a-f]{6})$/.test(t)) return null;
  return t.replace("#", "") === LEGACY_ACCENT_HEX.slice(1) ? "accent" : "base";
}
