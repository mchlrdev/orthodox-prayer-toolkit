/**
 * The caret or selection placed last in the text or on the pages, so that
 * switching between the two keeps it.
 */
export type PlacedCaret = { blockId: string; column: string; start: number; end: number };

let last: PlacedCaret | null = null;

export const caretPlaced = ({ blockId, column, start, end }: PlacedCaret): void => {
  last = { blockId, column, start, end };
};

/** The caret since the last call, or since the Prayer was opened. */
export function takeCaret(): PlacedCaret | null {
  const caret = last;
  last = null;
  return caret;
}
