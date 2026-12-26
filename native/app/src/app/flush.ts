/**
 * Typing that waits somewhere (a field that writes on idle, on Enter or when
 * left) is handed on through here before anything saves, leaves or replaces:
 * the shared code asks with `flushPendingEdits`, every such place listens.
 */
import { cleanup } from "nsh";
import { FLUSH_EDITS_EVENT, flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import { windowShim } from "../platform/globals";
import { settingsSaved } from "../platform/localStorage";
import { imports } from "../import/store";
import { session, storesStarted } from "./store";

/** `commit` writes what waits here, and does nothing when nothing does. */
export function onFlushEdits(commit: () => void): void {
  // A commit may ask everyone to flush again (a rename does): once is enough.
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    // What another place just handed on is read, not the state before it.
    if (storesStarted()) session();
    commit();
    running = false;
  };
  windowShim.addEventListener(FLUSH_EDITS_EVENT, run);
  cleanup(() => windowShim.removeEventListener(FLUSH_EDITS_EVENT, run));
}

/** Before the app goes: everything typed is handed on, and what writes at once has been written. */
export async function settleEdits(): Promise<void> {
  if (!storesStarted()) return;
  flushPendingEdits();
  await Promise.all([session().librarySettled(), imports().memory.settled(), settingsSaved()]);
}
