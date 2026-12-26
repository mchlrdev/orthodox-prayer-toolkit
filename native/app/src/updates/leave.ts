/**
 * May the app restart now? The same question as before closing (Save all /
 * Discard all / Cancel), and never in the middle of a save or an agent's call.
 */
import { installBridge } from "./bridge";

export interface LeaveState {
  /** A save or another write of the app or an agent is under way, or a question is open. */
  busy(): boolean;
  /** The session still shows the "Unsaved changes" question for this restart. */
  asking(): boolean;
  unsaved(): boolean;
}

const POLL_MS = 100;
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, POLL_MS));

async function idle(state: LeaveState): Promise<void> {
  while (state.busy()) await pause();
}

/** True: the session let go. False: the user cancelled. */
function ask(state: LeaveState): Promise<boolean> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const done = (ok: boolean) => {
      if (timer) clearInterval(timer);
      installBridge.end();
      resolve(ok);
    };
    let answered = false;
    const listening = installBridge.request(() => {
      answered = true;
      done(true);
    });
    if (answered) return;
    if (!listening) return done(false);
    // A cancel says nothing: the question is just gone.
    timer = setInterval(() => {
      if (!state.asking()) done(false);
    }, POLL_MS);
  });
}

export async function canLeave(state: LeaveState): Promise<boolean> {
  for (;;) {
    await idle(state);
    if (!(await ask(state))) return false;
    // An agent may have written, or asked, while the question was open.
    await idle(state);
    if (!state.unsaved()) return true;
  }
}
