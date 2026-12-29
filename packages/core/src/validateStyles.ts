import type { KindStyle, StyleMap, ValidationError } from "./types.js";
import { isAllowedHtmlTag } from "./htmlTags.js";
import { normalizeStyleColor } from "./styleColor.js";

export type StyleValidationResult =
  | { ok: true; styles: StyleMap }
  | { ok: false; errors: ValidationError[] };

export const KIND_ID_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
export const KIND_ID_MAX_LENGTH = 64;

export function isValidKindId(kind: string): boolean {
  return KIND_ID_PATTERN.test(kind);
}

/** Strip characters that cannot appear in a kind id; used while typing. */
export function sanitizeKindIdInput(raw: string): string {
  return raw
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .replace(/^[^a-zA-Z]+/, "")
    .slice(0, KIND_ID_MAX_LENGTH);
}

/**
 * Retired style tokens: `sanitizeStyles` drops them silently so an old
 * `styles.json` still parses. `speaker` moved to the prayer's `kinds` entry;
 * library migration reads it from the raw file before stripping it.
 */
export const LEGACY_STYLE_FIELDS: ReadonlySet<string> = new Set(["speaker"]);

/** The value to store, or null when it is refused. */
type ReadField = (value: string) => string | null;
const word = (pattern: RegExp, lower = false): ReadField => (value) => {
  const t = value.trim();
  if (!pattern.test(t)) return null;
  return lower ? t.toLowerCase() : t;
};
const onOff: ReadField = (value) => (value === "true" || value === "false" ? value : null);

const FIELDS = new Map<string, { read: ReadField; expected: string }>([
  ["fontSize", { read: word(/^(0|-?\d+(\.\d+)?(px|rem|em|%))$/i), expected: "expected a length like 1rem or 16px" }],
  ["color", { read: normalizeStyleColor, expected: 'expected "base", "accent", or a legacy hex' }],
  ["fontWeight", { read: word(/^(normal|bold|bolder|lighter|[1-9]00)$/i), expected: "expected normal, bold, or 100–900" }],
  ["fontStyle", { read: word(/^(normal|italic|oblique)$/i), expected: "expected normal, italic, or oblique" }],
  ["initialCap", { read: onOff, expected: 'expected "true" or "false"' }],
  ["indicate", { read: onOff, expected: 'expected "true" or "false"' }],
  ["htmlTag", {
    read: (value) => (isAllowedHtmlTag(value.trim()) ? value.trim() : null),
    expected: "expected an allowlisted HTML tag (h1–h6, p, div, aside, section, blockquote, span)",
  }],
  ["textAlign", { read: word(/^(left|center|justify)$/i, true), expected: "expected left, center, or justify" }],
  ["dir", { read: word(/^(rtl|ltr)$/i, true), expected: "expected rtl or ltr" }],
]);

function validateField(kind: string, field: string, value: unknown, errors: ValidationError[]): string | null {
  const { read, expected } = FIELDS.get(field)!;
  let message = expected;
  if (typeof value !== "string") message = "must be a string";
  else if (value.length > 64) message = "value too long";
  else {
    const safe = read(value);
    if (safe !== null) return safe;
  }
  errors.push({ path: `/${kind}/${field}`, message });
  return null;
}

/**
 * Best-effort parse: keep valid kind entries, collect errors for the rest.
 * Partial kind objects only include fields that passed (so resolveStyles
 * merge does not overwrite defaults with empty strings).
 */
export function sanitizeStyles(data: unknown): {
  styles: StyleMap;
  errors: ValidationError[];
} {
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return {
      styles: {},
      errors: [{ path: "/", message: "styles must be a JSON object" }],
    };
  }

  const errors: ValidationError[] = [];
  const styles: StyleMap = {};

  for (const [kind, rawStyle] of Object.entries(
    data as Record<string, unknown>,
  )) {
    if (!KIND_ID_PATTERN.test(kind)) {
      errors.push({ path: `/${kind}`, message: "invalid kind name" });
      continue;
    }
    if (
      rawStyle === null ||
      typeof rawStyle !== "object" ||
      Array.isArray(rawStyle)
    ) {
      errors.push({
        path: `/${kind}`,
        message: "kind style must be an object",
      });
      continue;
    }

    const entry: Record<string, string> = {};
    const fields = Object.entries(rawStyle as Record<string, unknown>).filter(
      ([field]) => !LEGACY_STYLE_FIELDS.has(field),
    );
    // Legacy-only entry: nothing left to style, not an error.
    if (fields.length === 0 && Object.keys(rawStyle).length > 0) continue;

    for (const [field, value] of fields) {
      if (!FIELDS.has(field)) {
        errors.push({
          path: `/${kind}/${field}`,
          message: "unknown style field",
        });
        continue;
      }
      const safe = validateField(kind, field, value, errors);
      if (safe === null) continue;
      entry[field] = safe;
    }

    if (Object.keys(entry).length === 0) {
      errors.push({
        path: `/${kind}`,
        message: "kind style has no valid fields",
      });
      continue;
    }

    styles[kind] = entry as KindStyle;
  }

  return { styles, errors };
}

/**
 * Strict style-map validation (same shape as prayer `validate`).
 * Fails if any kind/field is invalid — use before persisting styles.
 */
export function validateStyles(data: unknown): StyleValidationResult {
  const { styles, errors } = sanitizeStyles(data);
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, styles };
}
