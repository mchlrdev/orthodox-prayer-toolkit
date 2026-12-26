/**
 * One change over several Prayers (an agent's, the chat's), taken back as a
 * whole: each that is still as the change left it steps back, the others are
 * left out and returned.
 */
export async function undoChange<Step>(steps: readonly Step[], back: (step: Step) => Promise<boolean>): Promise<Step[]> {
  const left: Step[] = [];
  for (const step of steps) if (!(await back(step).catch(() => false))) left.push(step);
  return left;
}

export const leftOutOfUndo = (names: readonly string[]): string => `Could not undo ${names.join(", ")}: it was changed since`;
