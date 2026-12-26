import type { LibraryCatalog } from "./types";

/** "The folder “x” cannot be read", or null: the Library is whole. */
export function unreadFolders(catalog: LibraryCatalog): string | null {
  // The root itself is listed as ".": it goes by its own name.
  const name = catalog.root.split(/[/\\]/).filter(Boolean).pop() ?? catalog.root;
  const folders = (catalog.unreadableFolders ?? []).map((f) => (f === "." ? name : f));
  if (folders.length === 0) return null;
  return `The ${folders.length === 1 ? "folder" : "folders"} ${folders.map((f) => `“${f}”`).join(", ")} cannot be read`;
}
