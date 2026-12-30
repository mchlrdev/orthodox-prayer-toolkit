/**
 * The window's life, as main.ts has it on macOS: closing it keeps the app in
 * the Dock, the Dock opens a new window on the same Library, and quitting asks
 * about unsaved changes. The session lives outside the window, so it stays.
 */
import { effect, signal, untracked } from "nsh";
import { Application, Window } from "nsh/desktop";
import { hasDirtyLayouts } from "@orthodox-prayer-toolkit/editor/layoutDrafts";
import { pendingQuestion, questionComesForward } from "../agent/question";
import { closing } from "../platform/api";
import { isMac } from "../platform/shortcut";
import { dropPictures, guardImport, importing, scanRunning } from "../import/store";
import { find, pick, session, storesStarted } from "./store";
import { closeDialogs } from "./ui";
import { flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import { settleEdits } from "./flush";
import { recoveryGone } from "../recovery";

export const MAIN_WINDOW = "main";

export const windowOpen = signal(true);
/** The running close question came from ⌘Q or a logout, not from the window. */
let quitting = false;
let quit = false;

function show(): void {
  const window = Window.get(MAIN_WINDOW);
  window?.restore();
  window?.focus();
}

/** Electron's new window starts clean: no dialogs, discarded edits read anew. */
async function openFreshWindow(): Promise<void> {
  closeDialogs();
  const s = session();
  s.cancelCreatePrayer();
  s.setPendingDelete(null);
  find().closeFind();
  if (s.selectedPath && !s.draft) {
    const entry = s.sidebarEntries.find((e) => e.path === s.selectedPath);
    if (entry) await s.openEntry(entry);
  }
  windowOpen.set(true);
}

/** Show the window, opening a new one when it was closed. */
export async function bringForward(): Promise<void> {
  if (windowOpen()) show();
  else await openFreshWindow();
}

const asking = (): boolean => untracked(() => pendingQuestion()) !== null;

/** What a quit would lose. With the window closed, only an agent leaves such. */
const unsaved = (): boolean => Object.keys(session().unsaved).length > 0 || hasDirtyLayouts() || importing();

/** Gone only once what was typed is handed on and what writes at once has landed. */
const go = (): void =>
  void settleEdits().finally(() => {
    recoveryGone();
    Application.quit();
  });

async function quitRequest(): Promise<void> {
  if (!storesStarted()) {
    Application.quit();
    return;
  }
  // First: a field still holding a change is what makes the Prayer unsaved.
  flushPendingEdits();
  if (!windowOpen() && !unsaved() && !asking()) {
    go();
    return;
  }
  if (asking()) {
    // The agent's question comes first: it goes to the front, the quit is off.
    Application.cancelQuitRequest();
    await bringForward();
    questionComesForward();
    return;
  }
  quitting = true;
  // A closed window opens again: the question about unsaved changes needs one.
  await bringForward();
  // An open Import draft asks first; then the unsaved Prayers, as always.
  guardImport(
    () => closing.request(),
    () => {
      quitting = false;
      Application.cancelQuitRequest();
    },
  );
}

/** Call once, at app level: these outlive the window. */
export function watchLifecycle(): void {
  closing.pressClose = () => {
    quitting = false;
    // On macOS a closed window keeps the app, and the draft with it (a running
    // recognition it does not); elsewhere the app goes.
    if (isMac && !untracked(scanRunning)) closing.request();
    else guardImport(() => closing.request());
  };
  closing.close = () => {
    if (quitting) {
      quit = true;
      dropPictures();
      go();
    } else {
      // After the handler that asked (inside the window) has returned, and
      // after the writes.
      // Elsewhere than on macOS the app ends with the window.
      void settleEdits().finally(() => {
        if (!isMac) recoveryGone();
        windowOpen.set(false);
      });
    }
  };
  Application.on("reopen", () => {
    if (windowOpen()) show();
    else void openFreshWindow();
  });
  // A logout waits for the answer too.
  Application.setQuitRequestOptions({ system: true });
  Application.on("quitRequest", () => void quitRequest());
}

/** The question was answered without closing: the quit (or logout) is off. */
export function watchQuitAnswer(): void {
  const asking = pick((s) => s.pendingLeave !== null);
  let was = false;
  effect(() => {
    const now = asking();
    const answered = was && !now;
    was = now;
    if (!answered) return;
    // Discard and Save close first, in the same turn.
    queueMicrotask(() => {
      if (!quitting || quit) return;
      quitting = false;
      Application.cancelQuitRequest();
    });
  });
}
