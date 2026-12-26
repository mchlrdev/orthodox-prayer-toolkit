/** What the pane and the pages' menu call a Kind: one name for both. */
import { isKindPreset, kindDisplayLabel, PRINT_PSEUDO_KINDS } from "@orthodox-prayer-toolkit/core";

export const kindLabel = (id: string): string =>
  id in PRINT_PSEUDO_KINDS ? PRINT_PSEUDO_KINDS[id as keyof typeof PRINT_PSEUDO_KINDS] : kindDisplayLabel(id);

/** What a Kind's settings change: "All annotations". */
export const allOfKind = (id: string): string =>
  id in PRINT_PSEUDO_KINDS ? kindLabel(id) : isKindPreset(id) ? `All ${kindLabel(id).toLowerCase()}s` : `All “${kindLabel(id)}” blocks`;
