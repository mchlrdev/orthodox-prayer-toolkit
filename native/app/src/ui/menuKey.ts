/**
 * Shift+F10: the menu of the closest right-click area around the keyboard
 * focus. macOS asks for no context menu from the keyboard itself.
 */
import { context, keymap } from "nsh";

/** Set by the right-click area; a `Pressable` inside claims the key while focused. */
export const MenuKey = context<(() => void) | null>(null);

let keyed: (() => void) | null = null;
let bound = false;

export function claimMenuKey(open: (() => void) | null): void {
  if (!bound) {
    bound = true;
    keymap.bind("shift+f10", () => keyed?.(), { when: "always", passThrough: true });
  }
  keyed = open;
}

export function releaseMenuKey(open: (() => void) | null): void {
  if (keyed === open) keyed = null;
}
