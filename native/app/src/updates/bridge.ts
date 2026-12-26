/**
 * The two calls the shared session hook knows for an update (`onInstallRequested`,
 * `confirmInstall`), as preload.ts has them. No imports: api.ts loads before the app.
 */
const requested = new Set<() => void>();
let confirmed: (() => void) | null = null;

export const installBridge = {
  onRequested(listener: () => void): () => void {
    requested.add(listener);
    return () => requested.delete(listener);
  },
  /** The session has nothing unsaved (any more): go on. */
  confirm(): void {
    confirmed?.();
  },
  /** Asks the session, which answers at once or after "Unsaved changes". */
  request(onConfirm: () => void): boolean {
    confirmed = onConfirm;
    for (const listener of [...requested]) listener();
    return requested.size > 0;
  },
  end(): void {
    confirmed = null;
  },
};
