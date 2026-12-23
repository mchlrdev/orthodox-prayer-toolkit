/**
 * The fonts in a Library's `fonts/` folder print too, so a layout that names
 * them sets the same on every computer the Library goes to. The engine is
 * told about the folder once per Library (it keeps it across restarts).
 */
import { getToolkitApi } from "./api";

const ready = new Map<string, Promise<void>>();

/** Resolves once the engine knows the Library's fonts (never rejects). */
export function libraryFontsReady(libraryRoot: string | null): Promise<void> {
  if (!libraryRoot) return Promise.resolve();
  let known = ready.get(libraryRoot);
  if (!known) {
    known = getToolkitApi()
      .typesetLibraryFonts(libraryRoot)
      .then(
        () => undefined,
        // Try again next time (the engine may have been restarting).
        () => void ready.delete(libraryRoot),
      );
    ready.set(libraryRoot, known);
  }
  return known;
}
