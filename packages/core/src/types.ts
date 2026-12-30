import type { InlineContent } from "./textRuns.js";

export type { InlineContent, TextRun } from "./textRuns.js";

/** Canonical prayer document (model A — shared structure, per-block translations). */
export type Prayer = {
  /**
   * Format revision; omitted = 1. Written as 3 when `kinds` is non-empty,
   * else 2 when speakers are used (see `normalizeFormatVersion`).
   */
  formatVersion?: number;
  id: string;
  type: string;
  book?: string;
  occasion?: string;
  tone?: number | null;
  /** Short summary of the prayer (not language-specific). */
  description?: string;
  variants: VariantMeta[];
  /** Custom kinds this prayer declares (presets are implicit). Omit when empty. */
  kinds?: KindDef[];
  structure: Block[];
  meta?: {
    custom?: Record<string, string | number | boolean | null>;
  };
};

/** Names one language and edition of a Prayer. */
export type VariantRef = Pick<VariantMeta, "lang" | "variant">;

export type VariantMeta = {
  lang: string;
  variant: string;
  title: string;
  license: string;
  source: string;
  /** When true, this edition is RTL. Omit when LTR. */
  rtl?: boolean;
  /** Printed labels per speaker id. */
  speakers?: Record<string, SpeakerLabel>;
};

/** Printed label of a speaker in one variant. Both fields non-empty when set. */
export type SpeakerLabel = {
  name?: string;
  short?: string;
};

/**
 * A custom kind declared by a prayer (or a kind template). Array order is
 * the kind picker order after the presets.
 */
export type KindDef = {
  id: string;
  /** Blocks of this kind may carry a speaker. Omitted when false. */
  speaker?: true;
};

/** Highest format revision this Core understands. */
export const CURRENT_FORMAT_VERSION = 3;

export type Block = {
  id: string;
  kind: string;
  /** Optional speaker id, shared by every variant. */
  speaker?: string;
  translations: Translation[];
};

/** Text payload: text-based kinds use `text`; verse uses `lines`. */
export type Translation = {
  lang: string;
  variant: string;
  /** Plain string or runs when inline notes are present. */
  text?: InlineContent;
  /** Each line is plain string or runs when inline notes are present. */
  lines?: InlineContent[];
};

/** Flat single-variant export for downstream consumers. */
export type FlatPrayer = {
  id: string;
  title: string;
  type: string;
  lang: string;
  variant: string;
  book?: string;
  occasion?: string;
  tone?: number | null;
  description?: string;
  license: string;
  source: string;
  /** Present only when the source variant is RTL. */
  rtl?: true;
  structure: FlatBlock[];
  /** Printed speaker labels of the exported variant (only when present). */
  speakers?: Record<string, SpeakerLabel>;
  meta?: Prayer["meta"];
};

export type FlatBlock = {
  id: string;
  kind: string;
  /** Speaker id, only when the block has one. */
  speaker?: string;
  text?: InlineContent;
  lines?: InlineContent[];
};

export type KindStyle = {
  fontSize: string;
  color: string;
  fontWeight: string;
  fontStyle: string;
  /** When `"true"`, the first letter uses Accent (liturgical initial). */
  initialCap?: string;
  /** When `"true"`, the editor marks blocks with `data-indicate`. */
  indicate?: string;
  /** Preferred HTML element for this kind when exporting HTML. */
  htmlTag?: string;
  /** CSS text-align: `left`, `center`, or `justify`. `left` is logical start. */
  textAlign?: string;
  /** Kind direction override: `rtl` or `ltr`. Omit to inherit the variant. */
  dir?: string;
  [extra: string]: string | undefined;
};

export type StyleMap = Record<string, KindStyle>;

export type ValidationError = {
  path: string;
  message: string;
  /** Stable machine-readable code for errors/warnings the app reacts to. */
  code?: string;
};

export type ValidationResult =
  | { ok: true; prayer: Prayer; warnings: ValidationError[] }
  | { ok: false; errors: ValidationError[]; warnings: ValidationError[] };

export type LibraryManifest = {
  description?: string;
  defaultVariant?: VariantRef;
  /**
   * Style-name prefix stem for Layout export (without trailing `_`).
   * Empty/absent → app constant `opt` at resolution time.
   */
  stylePrefixStem?: string;
};

export type IdCollision = {
  id: string;
  paths: string[];
};

/**
 * Built-in kinds for the editor (not a schema enum).
 * JSON ids stay lowercase; the app shows {@link KIND_PRESET_LABELS}.
 * Presets are not renameable or deletable in the UI — styles remain editable.
 */
export const KIND_PRESETS = [
  "heading",
  "subheading",
  "annotation",
  "verse",
] as const;

export type KindPreset = (typeof KIND_PRESETS)[number];

/** Human-facing labels for {@link KIND_PRESETS} (ids unchanged in JSON). */
export const KIND_PRESET_LABELS: Record<KindPreset, string> = {
  heading: "Heading",
  subheading: "Subheading",
  annotation: "Annotation",
  verse: "Verse",
};

export function isKindPreset(kind: string): kind is KindPreset {
  return (KIND_PRESETS as readonly string[]).includes(kind);
}

/** Display label for a kind id — presets are title-cased; custom ids as-is. */
export function kindDisplayLabel(kind: string): string {
  return isKindPreset(kind) ? KIND_PRESET_LABELS[kind] : kind;
}
