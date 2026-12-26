/** Adding and removing whole Variants of a Prayer. */
import { normalizeVariantMeta, type Prayer, type VariantMeta } from "@orthodox-prayer-toolkit/core";
import { sameVariant, type ActiveVariant } from "../variant";
import { isBlockTranslationFilled } from "./translations";

/** What license and source hold while nobody has said them. Fields show it empty. */
const UNSAID = { license: "unknown", source: "draft" } as const;

export const shownMeta = (field: keyof typeof UNSAID, value = ""): string => (value === UNSAID[field] ? "" : value);

export const storedMeta = (field: keyof typeof UNSAID, value: string): string => (value.trim() ? value : UNSAID[field]);

/** A new Variant at the end; same Prayer when it exists already. */
export function addVariant(prayer: Prayer, meta: VariantMeta): Prayer {
  if (prayer.variants.some((v) => sameVariant(v, meta))) return prayer;
  return { ...prayer, variants: [...prayer.variants, normalizeVariantMeta(meta)] };
}

/** Remove a Variant and its text. The last Variant stays. */
export function removeVariant(prayer: Prayer, ref: ActiveVariant): Prayer {
  const variants = prayer.variants.filter((v) => !sameVariant(v, ref));
  if (variants.length === 0 || variants.length === prayer.variants.length) return prayer;
  const structure = prayer.structure.map((block) => {
    const translations = block.translations.filter((t) => !sameVariant(t, ref));
    return translations.length === block.translations.length ? block : { ...block, translations };
  });
  return { ...prayer, variants, structure };
}

/** A Variant as "Add translation" makes it. */
export function newVariant(ref: ActiveVariant, title: string): VariantMeta {
  return { lang: ref.lang, variant: ref.variant, title, ...UNSAID };
}

/**
 * Whether this Variant holds anything of its own: text in a Block, or a title,
 * license, source, direction or speaker name other than a new one's.
 */
export function variantTouched(prayer: Prayer, ref: ActiveVariant): boolean {
  const meta = prayer.variants.find((v) => sameVariant(v, ref));
  if (!meta) return false;
  const first = prayer.variants.find((v) => !sameVariant(v, ref));
  const asNew: Record<string, unknown> = newVariant(ref, first?.title.trim() ?? meta.title);
  const changed = Object.entries(meta).some(
    ([key, value]) => (typeof value === "object" ? Object.keys(value ?? {}).length > 0 : value !== asNew[key]),
  );
  return changed || variantHasText(prayer, ref);
}

/** Whether any Block holds text of this Variant. */
export function variantHasText(prayer: Prayer, ref: ActiveVariant): boolean {
  return prayer.structure.some((block) => isBlockTranslationFilled(block, ref));
}

/**
 * Put a removed Variant back into the Prayer as it is now: its entry where it
 * stood, and its text in the Blocks that are still there. A Variant added again
 * meanwhile gives way while it is as new; else it stays, unless `replace`.
 */
export function restoreVariant(
  prayer: Prayer,
  before: Prayer,
  ref: ActiveVariant,
  replace = !variantTouched(prayer, ref),
): Prayer {
  const meta = before.variants.find((v) => sameVariant(v, ref));
  const present = prayer.variants.some((v) => sameVariant(v, ref));
  if (!meta || (present && !replace)) return prayer;
  const without = <T extends ActiveVariant>(list: readonly T[]) => list.filter((v) => !sameVariant(v, ref));
  const variants = without(prayer.variants);
  variants.splice(before.variants.indexOf(meta), 0, meta);
  // Each text with the place it had among its Block's translations.
  const texts = new Map(
    before.structure.flatMap((b) =>
      b.translations.flatMap((t, at) => (sameVariant(t, ref) ? [[b.id, { text: t, at }] as const] : [])),
    ),
  );
  const structure = prayer.structure.map((block) => {
    const old = texts.get(block.id);
    const others = present ? without(block.translations) : block.translations;
    if (!old && others.length === block.translations.length) return block;
    const translations = [...others];
    if (old) translations.splice(old.at, 0, old.text);
    return { ...block, translations };
  });
  return { ...prayer, variants, structure };
}
