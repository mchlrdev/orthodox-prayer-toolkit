/**
 * Keyboard focus scrolls into view: a scrolling area says how to bring one of
 * its views into sight, and what takes the focus asks it (nsh does not itself).
 */
import { context, type ScrollRef, type ViewRef } from "nsh";

export const Reveal = context<((node: ViewRef) => void) | null>(null);

/** Room left between a revealed view and the edge it came from. */
const MARGIN = 8;

/** The reveal of one scroll view: give it the view and keep its offset current. */
export function revealIn(scroll: () => ScrollRef | null, offset: () => number) {
  return (node: ViewRef): void => {
    void Promise.all([scroll()?.measure(), node.measure()]).then(([area, at]) => {
      if (!area || !at) return;
      const above = area.pagePosition.y + MARGIN - at.pagePosition.y;
      const below = at.pagePosition.y + at.bounds.size.height - (area.pagePosition.y + area.bounds.size.height - MARGIN);
      if (above <= 0 && below <= 0) return;
      scroll()?.scrollTo({ y: Math.max(0, offset() + (above > 0 ? -above : below)), animated: false });
    });
  };
}
