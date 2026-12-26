/**
 * The update process without UI or nsh: what is known about a newer version,
 * what is running, and which notice the user should see. `app.ts` gives it the
 * real updater; tests give it a fake one.
 *
 * A downloaded update is unpacked at once (`stage`), so it replaces the app
 * when the app quits ("Later"), and "Restart now" only has to restart.
 */
import { compareSemver } from "@orthodox-prayer-toolkit/editor/releaseNotes";
import { plainError } from "@orthodox-prayer-toolkit/editor/session/plainError";

export type UpdateState =
  | { status: "dev" }
  | { status: "idle" }
  | { status: "checking" }
  | { status: "up-to-date"; latest: string }
  | { status: "downloading"; latest: string; received: number; total?: number }
  /** Newer, but the app sits where it cannot be replaced. */
  | { status: "manual"; latest: string }
  | { status: "ready"; latest: string }
  | { status: "error"; during: "check" | "download"; message: string };

export type Snapshot = {
  state: UpdateState;
  /** `result`: what a check found, for a user who asked. `ready`: restart now or later. */
  prompt: "result" | "ready" | null;
  /** The user asked from the menu: the notice answers at once, over an open dialog. */
  asked: boolean;
  /** The last start should have been this version and is not. */
  failed: string | null;
};

export interface UpdaterPorts {
  version: string;
  packaged: boolean;
  check(): Promise<{ version: string; canInstall: boolean } | null>;
  download(progress: (received: number, total?: number) => void): Promise<void>;
  /** Unpack and check the download; it replaces the app when the app quits. */
  stage(): Promise<void>;
  restart(): Promise<void>;
  /** Unsaved changes, a running save, an agent's question: false keeps the app open. */
  canLeave(): Promise<boolean>;
  /** The version a "Restart now" should lead to, kept across the restart. */
  expected(): string | null;
  expect(version: string | null): void;
}

/** Who asked: the menu gets a notice, App settings shows the state itself, the timer nothing. */
export type CheckSource = "menu" | "settings" | "quiet";

export function plainUpdateError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/signature/i.test(message)) return "The update is not signed correctly, so it was not installed.";
  if (/sha-?256|digest|hash|does not match|the manifest says|size mismatch|not a \.tar|unexpected end|corrupt|invalid gzip|deflate/i.test(message)) {
    return "The downloaded file is damaged. Try again later.";
  }
  if (/\b404\b|not found/i.test(message)) return "The update information is missing on the server.";
  if (/dns|resolve|connect|network|offline|unreachable|timed? ?out|sending request|connection/i.test(message)) {
    return "Could not reach the update server. Check your internet connection.";
  }
  return plainError(message, "No permission to install the update.");
}

export function createUpdater(ports: UpdaterPorts, onChange: (snapshot: Snapshot) => void = () => {}) {
  let snapshot: Snapshot = {
    state: ports.packaged ? { status: "idle" } : { status: "dev" },
    prompt: null,
    asked: false,
    failed: null,
  };
  /** The check or download under way. */
  let running: Promise<void> | null = null;
  let wanted = { report: false, notice: false };
  /** "Later" or a closed notice: that version is not announced again by itself. */
  let dismissed: string | null = null;
  let restarting = false;

  const set = (patch: Partial<Snapshot>) => {
    snapshot = { ...snapshot, ...patch };
    onChange(snapshot);
  };
  const show = (state: UpdateState, prompt = snapshot.prompt) => set({ state, prompt });

  async function run(): Promise<void> {
    const previous = snapshot.state;
    show({ status: "checking" });
    let found: Awaited<ReturnType<UpdaterPorts["check"]>>;
    try {
      found = await ports.check();
    } catch (error) {
      console.error("Update check failed", error);
      // Offline at a quiet check is not an error: nothing changes.
      if (!wanted.report) show(previous);
      else show({ status: "error", during: "check", message: plainUpdateError(error) });
      return;
    }
    if (!found) {
      show({ status: "up-to-date", latest: ports.version });
      return;
    }
    const latest = found.version;
    const announce = () => wanted.notice || dismissed !== latest;
    if (!found.canInstall) {
      show({ status: "manual", latest }, announce() ? "result" : snapshot.prompt);
      return;
    }
    show({ status: "downloading", latest, received: 0 });
    try {
      let shown = -1;
      await ports.download((received, total) => {
        // One step per percent (or per 512 KB when the size is unknown).
        const step = total ? Math.floor((received / total) * 100) : Math.floor(received / 524_288);
        if (step === shown) return;
        shown = step;
        show({ status: "downloading", latest, received, ...(total ? { total } : {}) });
      });
      await ports.stage();
    } catch (error) {
      console.error("Update download failed", error);
      show({ status: "error", during: "download", message: plainUpdateError(error) });
      return;
    }
    show({ status: "ready", latest }, announce() ? "ready" : null);
  }

  function check(source: CheckSource): Promise<void> {
    const report = source !== "quiet";
    const notice = source === "menu";
    if (!ports.packaged) {
      if (notice) set({ prompt: "result", asked: true });
      return Promise.resolve();
    }
    // Staged already: nothing to look up, as in the Electron app.
    if (snapshot.state.status === "ready") {
      if (notice) {
        dismissed = null;
        set({ prompt: "ready", asked: true });
      }
      return Promise.resolve();
    }
    if (notice) set({ prompt: "result", asked: true });
    if (running) {
      wanted = { report: wanted.report || report, notice: wanted.notice || notice };
      return running;
    }
    wanted = { report, notice };
    running = run().finally(() => {
      running = null;
    });
    return running;
  }

  /** Close the notice: an update that is ready installs when the app quits. */
  function dismiss(): void {
    const { state } = snapshot;
    if (state.status === "ready" || state.status === "manual") dismissed = state.latest;
    set({ prompt: null, asked: false });
  }

  async function restart(): Promise<void> {
    const { state } = snapshot;
    if (state.status !== "ready" || restarting) return;
    restarting = true;
    set({ prompt: null, asked: false });
    try {
      if (!(await ports.canLeave())) return;
      ports.expect(state.latest);
      await ports.restart();
    } catch (error) {
      console.error("Restart for the update failed", error);
      ports.expect(null);
      set({ failed: state.latest });
    } finally {
      restarting = false;
    }
  }

  /** At app start: did the last "Restart now" lead to the new version? */
  function started(): void {
    const expected = ports.expected();
    if (!expected) return;
    ports.expect(null);
    const order = compareSemver(ports.version, expected);
    if (order !== null && order < 0) set({ failed: expected });
  }

  return {
    snapshot: () => snapshot,
    check,
    dismiss,
    restart,
    started,
    dismissFailed: () => set({ failed: null }),
  };
}

export type Updater = ReturnType<typeof createUpdater>;

export const FIRST_CHECK_MS = 5_000;
export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

/** Quiet checks: a few seconds after the start, then every few hours. */
export function scheduleChecks(
  updater: Pick<Updater, "check">,
  timers: { setTimeout: (f: () => void, ms: number) => unknown; setInterval: (f: () => void, ms: number) => unknown } = {
    setTimeout,
    setInterval,
  },
): void {
  const look = () => void updater.check("quiet");
  timers.setTimeout(look, FIRST_CHECK_MS);
  timers.setInterval(look, CHECK_EVERY_MS);
}
