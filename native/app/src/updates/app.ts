/** The running app's updater: nsh's `nsh/updater` behind the state machine. */
import { appInfo, openUrl, signal, untracked } from "nsh";
import { Application } from "nsh/desktop";
import { checkForUpdate, downloadUpdate, installOnQuit } from "nsh/updater";
import { flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import { agentCalls } from "../agent/access";
import { pendingQuestion, questionComesForward } from "../agent/question";
import { session, storesStarted } from "../app/store";
import { canLeave } from "./leave";
import { guardImport } from "../import/store";
import { createUpdater, scheduleChecks, type CheckSource, type Snapshot, type Updater, type UpdaterPorts } from "./machine";
import { DOWNLOAD_PAGE, type Action } from "./texts";
import { settleEdits } from "../app/flush";
import { recoveryGone } from "../recovery";

/** Set across a "Restart now", so that a swap that failed does not go unnoticed. */
const EXPECTED_KEY = "orthodox-prayer-toolkit.update-expected";

const busy = () => {
  const s = session();
  // A restart that waits for an agent's question shows it: nothing waits unseen.
  questionComesForward();
  return (
    s.busy ||
    s.createBusy ||
    s.deleteBusy ||
    s.leaveBusy ||
    s.kindRenameBusy ||
    agentCalls() > 0 ||
    untracked(() => pendingQuestion()) !== null
  );
};

/** Tests swap members before the first use. */
export const updaterPorts: UpdaterPorts = {
  get version() {
    return appInfo().version ?? "0.0.0";
  },
  get packaged() {
    return !appInfo().development;
  },
  check: () => checkForUpdate(),
  download: (progress) => downloadUpdate(({ received, total }) => progress(received, total ?? undefined)),
  stage: () => installOnQuit(),
  restart: async () => {
    await settleEdits();
    recoveryGone();
    // Quits without asking again; the staged version replaces the app on the way out.
    Application.restart();
  },
  canLeave: () => {
    if (!storesStarted()) return Promise.resolve(true);
    flushPendingEdits();
    // An open Import draft asks first.
    return new Promise<boolean>((resolve) => guardImport(() => resolve(true), () => resolve(false))).then((go) =>
      go
        ? canLeave({
            busy,
            asking: () => session().pendingLeave?.type === "install-update",
            unsaved: () => session().unsavedCount > 0,
          })
        : false,
    );
  },
  expected: () => localStorage.getItem(EXPECTED_KEY),
  expect: (version) =>
    version === null ? localStorage.removeItem(EXPECTED_KEY) : localStorage.setItem(EXPECTED_KEY, version),
};

let updater: Updater | null = null;
const current = signal<Snapshot | null>(null);

function instance(): Updater {
  return (updater ??= createUpdater(updaterPorts, (snapshot) => current.set(snapshot)));
}

/** For bindings. */
export const updateSnapshot = (): Snapshot => current() ?? untracked(() => instance().snapshot());
export const updateVersion = (): string => updaterPorts.version;
export const checkForUpdates = (source: CheckSource) => void instance().check(source);

export function updateAction(action: Action): void {
  const u = instance();
  const failed = u.snapshot().failed !== null;
  switch (action) {
    case "restart":
      void u.restart();
      return;
    case "retry":
      void u.check("menu");
      return;
    case "download-page":
      void openUrl(DOWNLOAD_PAGE);
  }
  if (failed) u.dismissFailed();
  else u.dismiss();
}

let started = false;

/** Once, after the settings are loaded: nothing here touches the network for some seconds. */
export function startUpdates(): void {
  if (started) return;
  started = true;
  const u = instance();
  u.started();
  if (updaterPorts.packaged) scheduleChecks(u);
}
