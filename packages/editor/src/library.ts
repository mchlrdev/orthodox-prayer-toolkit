import { prayerFilename, type Prayer } from "@orthodox-prayer-toolkit/core";
import type { PrayerToolkitApi } from "./host";
import {
  collectCatalog,
  scanLibraryCatalog,
  type CatalogEntry,
  type LibraryCatalog,
} from "./catalog";

export type LibraryEntry = CatalogEntry;
export type OpenedLibrary = LibraryCatalog;

export async function loadLibrary(
  root: string,
  api: PrayerToolkitApi,
): Promise<OpenedLibrary> {
  return collectCatalog(scanLibraryCatalog(root, api));
}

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

export { prayerFilename };
