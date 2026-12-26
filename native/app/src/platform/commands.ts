/** Commands the menu bar and the shortcuts send; the shell listens once. */
type Listener = (command: string) => void;

const listeners = new Set<Listener>();

export function onCommand(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function sendCommand(command: string): void {
  for (const listener of [...listeners]) listener(command);
}
