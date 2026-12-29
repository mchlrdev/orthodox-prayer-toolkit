import {
  validate,
  type Prayer,
  type ValidationError,
  type ValidationResult,
} from "@orthodox-prayer-toolkit/core";
import {
  reconcileVisibleVariants,
  sameVariant,
  type ActiveVariant,
} from "../variant";
import type { SessionDraft } from "./types";

/** Delay before re-validating after an editor edit (snappy typing). */
export const DRAFT_VALIDATE_DEBOUNCE_MS = 500;

/**
 * The columns after one Variant's language or name was changed: it stays where
 * it was. Any other change of the registry is left to the reconcile.
 */
export function renamedColumns(
  columns: ActiveVariant[],
  before: readonly ActiveVariant[],
  after: readonly ActiveVariant[],
): ActiveVariant[] {
  if (before.length !== after.length) return columns;
  const changed = before.flatMap((v, i) => (sameVariant(v, after[i]!) ? [] : [i]));
  if (changed.length !== 1) return columns;
  const from = before[changed[0]!]!;
  const to = after[changed[0]!]!;
  // A swap or a move is no rename.
  if (before.some((v) => sameVariant(v, to))) return columns;
  if (!columns.some((column) => sameVariant(column, from))) return columns;
  return columns.map((column) => (sameVariant(column, from) ? { lang: to.lang, variant: to.variant } : column));
}

/** Immediate edit: reconcile columns; keep prior errors until validate catches up. */
export function applyDraftEdit(
  next: Prayer,
  visibleVariants: ActiveVariant[],
  previousErrors: ValidationError[] = [],
  previousWarnings?: ValidationError[],
  previous?: Prayer,
): SessionDraft {
  const nextVariants = reconcileVisibleVariants(
    previous ? renamedColumns(visibleVariants, previous.variants, next.variants) : visibleVariants,
    next.variants,
    visibleVariants[0] ?? null,
  );
  return {
    prayer: next,
    errors: previousErrors,
    ...(previousWarnings ? { warnings: previousWarnings } : {}),
    visibleVariants: nextVariants,
    dirty: true,
  };
}

export function validationErrorsFor(prayer: Prayer): ValidationError[] {
  const result = validate(prayer);
  return result.ok ? [] : result.errors;
}

/** Errors (block saving) and warnings (informational) from one validate run. */
export function validationFor(prayer: Prayer): {
  errors: ValidationError[];
  warnings: ValidationError[];
} {
  const result = validateDraft(prayer);
  return { errors: result.ok ? [] : result.errors, warnings: result.warnings };
}

/** Keep other warnings visible even when a blank title stops the write. */
export function validateDraft(prayer: Prayer): ValidationResult {
  const result = validate(prayer);
  if (!result.ok) return result;
  const edited = asEdited(result.warnings);
  return edited.errors.length ? { ok: false, ...edited } : result;
}

/** A blank title only warns on reading a file; in the draft it is what stops Save, so it is listed as that. */
export function asEdited(warnings: readonly ValidationError[]): { errors: ValidationError[]; warnings: ValidationError[] } {
  return {
    errors: warnings.filter((w) => w.code === "title-blank"),
    warnings: warnings.filter((w) => w.code !== "title-blank"),
  };
}
