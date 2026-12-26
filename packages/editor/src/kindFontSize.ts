/**
 * Kind styles store rem (M = 1rem). The editor paints them as em against
 * the App settings base font size; HTML export keeps the stored rem.
 */
export function kindFontSizeToEditor(cssSize: string): string {
  const m = /^([\d.]+)\s*rem$/i.exec(cssSize.trim());
  if (!m?.[1]) return cssSize;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return cssSize;
  return `${n}em`;
}

/** T-shirt sizes → CSS font-size values stored on KindStyle. */
export const FONT_SIZE_OPTIONS = [
  { value: "0.875rem", label: "S" },
  { value: "1rem", label: "M" },
  { value: "1.125rem", label: "L" },
  { value: "1.35rem", label: "XL" },
] as const;

const SIZE_VALUES = FONT_SIZE_OPTIONS.map((o) => o.value);

function parseRem(value: string): number | null {
  const m = /^([\d.]+)\s*rem$/i.exec(value.trim());
  if (!m?.[1]) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

/** Map an arbitrary CSS size to the nearest t-shirt option. */
export function nearestFontSize(value: string): string {
  if (SIZE_VALUES.includes(value as (typeof SIZE_VALUES)[number])) {
    return value;
  }
  const rem = parseRem(value);
  if (rem === null) return "1rem";

  let best = SIZE_VALUES[1]!; // M
  let bestDist = Infinity;
  for (const option of SIZE_VALUES) {
    const optionRem = parseRem(option);
    if (optionRem === null) continue;
    const dist = Math.abs(optionRem - rem);
    if (dist < bestDist) {
      bestDist = dist;
      best = option;
    }
  }
  return best;
}

export function isBoldWeight(weight: string): boolean {
  const n = Number(weight);
  if (Number.isFinite(n)) return n >= 600;
  return weight === "bold" || weight === "bolder";
}
