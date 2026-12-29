import type { Prayer } from "@orthodox-prayer-toolkit/core";
import type { CatalogEntry } from "./catalog";

export type LibraryEntry = CatalogEntry;

export function emptyPrayer(id: string, column: { lang: string; variant: string } = { lang: "de", variant: "standard" }): Prayer {
  return {
    id,
    type: "prayer",
    tone: null,
    variants: [
      {
        lang: column.lang,
        variant: column.variant,
        title: "Unbenannt",
        license: "unknown",
        source: "draft",
      },
    ],
    structure: [
      {
        id: "b1",
        kind: "verse",
        translations: [],
      },
    ],
  };
}
