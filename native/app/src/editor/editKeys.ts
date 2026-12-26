/**
 * The macOS menu bar enables Cut, Copy, Paste, Select All, Undo and Redo only
 * when their key is bound where the focus is; the keys the text surface takes
 * itself do not count. While the Prayer text has the focus they are therefore
 * bindings, and menu and key go the same way.
 */
import { cleanup, effect, keymap, signal } from "nsh";
import { modalCount } from "../ui/Modal";
import type { SurfaceMethods } from "./wiring";

export function editKeys(surface: () => SurfaceMethods | null): (focused: boolean) => void {
  const focused = signal(false);
  let unbind: (() => void) | null = null;
  const release = () => {
    unbind?.();
    unbind = null;
  };
  // A dialog over the text has the keys, whatever the surface last said: a
  // field of it selects, copies and pastes its own words.
  effect(() => {
    if (!focused() || modalCount() > 0) return release();
    unbind ??= keymap.bind(
      {
        "mod+x": () => surface()?.cut(),
        "mod+c": () => surface()?.copy(),
        "mod+v": () => surface()?.paste(),
        "mod+a": () => surface()?.selectAll(),
        "mod+z": () => surface()?.undo(),
        "mod+shift+z": () => surface()?.redo(),
      },
      { when: "always", repeat: true },
    );
  });
  cleanup(release);
  return (value) => focused.set(value);
}
