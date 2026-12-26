/** A new language for the open Prayer, shown as a column at once. */
import { addVariant, newVariant } from "@orthodox-prayer-toolkit/editor/prayerEdit/variants";
import { sameVariant, type ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { session } from "../../app/store";

export function addTranslation(ref: ActiveVariant, title: string): void {
  const prayer = session().draft;
  if (!prayer) return;
  const next = addVariant(prayer, newVariant(ref, title.trim()));
  if (next !== prayer) session().updateDraft(next);
  showColumn(ref);
}

/** The column of a language joins the ones shown. */
export function showColumn(ref: ActiveVariant): void {
  const shown = session().visibleVariants;
  if (!shown.some((c) => sameVariant(c, ref))) session().setVisibleVariants([...shown, ref]);
}
