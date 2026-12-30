import type { ErrorObject } from "ajv";
import { prayerIdProblem } from "./library.js";
import { validate as validateSchema } from "./generated/prayerSchemaValidator.js";
import {
  CURRENT_FORMAT_VERSION,
  isKindPreset,
  type InlineContent,
  type Prayer,
  type ValidationError,
  type ValidationResult,
} from "./types.js";
import { normalizeRuns, toRuns } from "./textRuns.js";
import { normalizePrayerVariants } from "./resolveDir.js";
import { presetSpeakerName, speakerDisplayLabel } from "./speakers.js";
import { kindAllowsSpeaker } from "./kinds.js";

function formatAjvError(error: ErrorObject): ValidationError {
  const path = error.instancePath || "/";
  const message = error.message ?? "Invalid value";
  if (error.keyword === "additionalProperties" && error.params.additionalProperty) {
    return {
      path,
      message: `Unexpected property "${String(error.params.additionalProperty)}"`,
    };
  }
  if (error.keyword === "required" && error.params.missingProperty) {
    return {
      path,
      message: `Missing required property "${String(error.params.missingProperty)}"`,
    };
  }
  return { path, message };
}

function checkInline(
  value: InlineContent,
  path: string,
  errors: ValidationError[],
): void {
  if (typeof value === "string") return;
  const normalized = normalizeRuns(toRuns(value));
  if (normalized.length === 0) {
    errors.push({ path, message: "Inline runs must not be empty" });
    return;
  }
  if (normalized.every((r) => r.t === "text")) {
    errors.push({
      path,
      message:
        "Run arrays must include at least one note (use a plain string otherwise)",
    });
  }
}

function semanticChecks(prayer: Prayer): ValidationError[] {
  const errors: ValidationError[] = [];

  // The schema pattern covers the characters; this adds Windows' reserved names.
  const problem = prayerIdProblem(prayer.id);
  if (problem) errors.push({ path: "/id", message: problem });

  const declared = new Set<string>();
  for (const [i, def] of (prayer.kinds ?? []).entries()) {
    if (isKindPreset(def.id)) {
      errors.push({
        path: `/kinds/${i}/id`,
        message: `Preset kind "${def.id}" must not be listed in kinds`,
        code: "kind-preset-declared",
      });
    } else if (declared.has(def.id)) {
      errors.push({
        path: `/kinds/${i}/id`,
        message: `Duplicate kind "${def.id}"`,
        code: "kind-duplicate",
      });
    }
    declared.add(def.id);
  }

  const blockIds = new Set<string>();
  for (const [i, block] of prayer.structure.entries()) {
    if (blockIds.has(block.id)) {
      errors.push({
        path: `/structure/${i}/id`,
        message: `Duplicate block id "${block.id}"`,
      });
    }
    blockIds.add(block.id);

    if (!isKindPreset(block.kind) && !declared.has(block.kind)) {
      errors.push({
        path: `/structure/${i}/kind`,
        message: `Kind "${block.kind}" is not declared in kinds`,
        code: "kind-undeclared",
      });
    } else if (
      block.speaker !== undefined &&
      !kindAllowsSpeaker(block.kind, prayer)
    ) {
      errors.push({
        path: `/structure/${i}/speaker`,
        message: `Kind "${block.kind}" does not take a speaker`,
        code: "speaker-kind-not-allowed",
      });
    }

    const seenKeys = new Set<string>();
    for (const [j, tr] of block.translations.entries()) {
      const key = `${tr.lang}::${tr.variant}`;
      if (seenKeys.has(key)) {
        errors.push({
          path: `/structure/${i}/translations/${j}`,
          message: `Duplicate translation for lang="${tr.lang}" variant="${tr.variant}"`,
        });
      }
      seenKeys.add(key);

      const hasText = tr.text !== undefined;
      const hasLines = Array.isArray(tr.lines);
      if (hasText && hasLines) {
        errors.push({
          path: `/structure/${i}/translations/${j}`,
          message: "Translation must have either text or lines, not both",
        });
      }
      if (hasText) {
        checkInline(tr.text!, `/structure/${i}/translations/${j}/text`, errors);
      }
      if (hasLines) {
        for (const [k, line] of tr.lines!.entries()) {
          checkInline(
            line,
            `/structure/${i}/translations/${j}/lines/${k}`,
            errors,
          );
        }
      }
    }
  }

  const variantKeys = new Set<string>();
  for (const [i, v] of prayer.variants.entries()) {
    const key = `${v.lang}::${v.variant}`;
    if (variantKeys.has(key)) {
      errors.push({
        path: `/variants/${i}`,
        message: `Duplicate variant lang="${v.lang}" variant="${v.variant}"`,
      });
    }
    variantKeys.add(key);
  }

  return errors;
}

/** The schema asks for a title; spaces alone are none. */
function titleWarnings(prayer: Prayer): ValidationError[] {
  return prayer.variants.flatMap((v, i) =>
    v.title.trim() ? [] : [{ path: `/variants/${i}/title`, message: "The title is empty.", code: "title-blank" as const }],
  );
}

/** Columns, print and export start from `variants`: other text is in the file and nowhere to be seen. */
function unlistedWarnings(prayer: Prayer): ValidationError[] {
  const seen = new Set(prayer.variants.map((v) => `${v.lang}::${v.variant}`));
  return prayer.structure.flatMap((block, i) =>
    block.translations.flatMap((tr, j) => {
      const key = `${tr.lang}::${tr.variant}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return [{
        path: `/structure/${i}/translations/${j}`,
        message: `Text in "${tr.lang} / ${tr.variant}" has no entry in variants`,
        code: "translation-unlisted" as const,
      }];
    }),
  );
}

function speakerWarnings(prayer: Prayer): ValidationError[] {
  const warnings: ValidationError[] = [];
  const used = new Set<string>();
  for (const block of prayer.structure) {
    if (block.speaker === undefined) continue;
    used.add(block.speaker);
  }
  if (used.size === 0) return warnings;
  for (const [i, v] of prayer.variants.entries()) {
    for (const id of used) {
      const hasTranslation = prayer.structure.some(
        (b) =>
          b.speaker === id &&
          b.translations.some(
            (tr) => tr.lang === v.lang && tr.variant === v.variant,
          ),
      );
      // A built-in speaker has its name in the languages that have a list.
      if (!hasTranslation || v.speakers?.[id]?.name || presetSpeakerName(id, v.lang)) continue;
      warnings.push({
        path: `/variants/${i}/speakers/${id}`,
        message: `Speaker “${speakerDisplayLabel(id)}” has no name in ${v.lang} / ${v.variant}`,
        code: "speaker-name-missing",
      });
    }
  }
  return warnings;
}

/**
 * Drop legacy fields so older prayer JSON still validates.
 */
function stripLegacyFields(data: unknown): unknown {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return data;
  }
  const obj = data as Record<string, unknown>;
  if (
    typeof obj.meta !== "object" ||
    obj.meta === null ||
    Array.isArray(obj.meta)
  ) {
    return data;
  }
  const meta = obj.meta as Record<string, unknown>;
  if (!("revised_at" in meta)) return data;

  const nextMeta = { ...meta };
  delete nextMeta.revised_at;
  const next = { ...obj };
  if (Object.keys(nextMeta).length === 0) {
    delete next.meta;
  } else {
    next.meta = nextMeta;
  }
  return next;
}

/**
 * Validate unknown JSON as a prayer document.
 * Missing translations are allowed (omit the entry — never empty keys).
 */
export function validate(data: unknown): ValidationResult {
  if (
    typeof data === "object" &&
    data !== null &&
    !Array.isArray(data) &&
    typeof (data as { formatVersion?: unknown }).formatVersion === "number" &&
    (data as { formatVersion: number }).formatVersion > CURRENT_FORMAT_VERSION
  ) {
    return {
      ok: false,
      errors: [
        {
          path: "/formatVersion",
          message: `This prayer requires a newer app version (format version ${
            (data as { formatVersion: number }).formatVersion
          }; this app supports up to ${CURRENT_FORMAT_VERSION})`,
          code: "format-version-newer",
        },
      ],
      warnings: [],
    };
  }

  const prepared = stripLegacyFields(data);
  if (!validateSchema(prepared)) {
    const errors = (validateSchema.errors ?? []).map(formatAjvError);
    return { ok: false, errors, warnings: [] };
  }

  const prayer = normalizePrayerVariants(prepared as Prayer);
  const semantic = semanticChecks(prayer);
  if (semantic.length > 0) {
    return { ok: false, errors: semantic, warnings: [] };
  }

  return { ok: true, prayer, warnings: [...titleWarnings(prayer), ...unlistedWarnings(prayer), ...speakerWarnings(prayer)] };
}

/**
 * `validate` for whatever writes a Prayer (Save, create, import, agent tools):
 * a title of spaces is refused there. Reading only warns, so that a file with
 * one still opens and can be put right.
 */
export function validateForWrite(data: unknown): ValidationResult {
  const result = validate(data);
  if (!result.ok) return result;
  const blank = result.warnings.filter((w) => w.code === "title-blank");
  return blank.length === 0 ? result : { ok: false, errors: blank, warnings: [] };
}
