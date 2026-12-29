import type { Prayer } from "@orthodox-prayer-toolkit/core";
import {
  entryFromPrayer,
  entryFromText,
  recomputeCatalogIndex,
  upsertEntry,
} from "./build";
import type { CatalogEntry, LibraryCatalog } from "./types";

/**
 * Patch one entry from an in-memory prayer. `needsMigration`: the file on
 * disk is still in the old format (default false — e.g. just written).
 */
export function patchCatalogPrayer(
  catalog: LibraryCatalog,
  path: string,
  prayer: Prayer,
  options?: { needsMigration?: boolean },
): LibraryCatalog {
  const preferred = catalog.manifest?.defaultVariant ?? null;
  const entry = entryFromPrayer(
    path,
    prayer,
    preferred,
    options?.needsMigration ?? false,
  );
  return recomputeCatalogIndex({
    ...catalog,
    entries: upsertEntry(catalog.entries, entry),
  });
}

export function patchCatalogPrayers(catalog: LibraryCatalog, written: { path: string; prayer: Prayer }[]): LibraryCatalog {
  if (!written.length) return catalog;
  const entries = new Map(catalog.entries.map(entry => [entry.path, entry]));
  for (const { path, prayer } of written) {
    entries.set(path, entryFromPrayer(path, prayer, catalog.manifest?.defaultVariant ?? null));
  }
  return recomputeCatalogIndex({ ...catalog, entries: [...entries.values()] });
}

export function removeCatalogPath(
  catalog: LibraryCatalog,
  path: string,
): LibraryCatalog {
  return recomputeCatalogIndex({
    ...catalog,
    entries: catalog.entries.filter((e) => e.path !== path),
  });
}

/** Scanned entries whose prayer uses or declares `kind`. */
export function entriesUsingKind(
  catalog: LibraryCatalog,
  kind: string,
): CatalogEntry[] {
  return catalog.entries.filter((e) => e.scanned && e.kinds.includes(kind));
}

/** Patch one catalog entry from file text (valid or invalid). */
export function patchCatalogText(
  catalog: LibraryCatalog,
  path: string,
  text: string,
): LibraryCatalog {
  const preferred = catalog.manifest?.defaultVariant ?? null;
  const entry = entryFromText(path, text, preferred, catalog.libraryStylesRaw);
  return recomputeCatalogIndex({
    ...catalog,
    entries: upsertEntry(catalog.entries, entry),
  });
}

/** Only stubs from the initial listing still belong to an in-flight scan. */
export function mergeCatalogs(chunk: LibraryCatalog, current: LibraryCatalog | null): LibraryCatalog {
  if (!current || current.root !== chunk.root) return chunk;
  const read = new Map(chunk.entries.map(entry => [entry.path, entry]));
  return recomputeCatalogIndex({
    ...current,
    entries: current.entries.map(entry => entry.scanned ? entry : read.get(entry.path) ?? entry),
    scanComplete: chunk.scanComplete,
  });
}
