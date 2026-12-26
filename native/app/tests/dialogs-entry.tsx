/**
 * The app plus keys for what opens by itself (dialogs.test.tsx): a found update
 * (a fake updater) and an agent's question (the same host call the tools make).
 */
import "../App";
import { keymap } from "nsh";
import { createHost } from "../src/agent/host";
import { prayerSettings } from "../src/app/ui";
import { checkForUpdates, updaterPorts } from "../src/updates/app";

let offered = false;
Object.defineProperties(updaterPorts, { packaged: { value: true }, version: { value: "0.4.2" } });
updaterPorts.check = async () => (offered ? { version: "9.9.9", canInstall: true } : null);
updaterPorts.download = async () => {};
updaterPorts.stage = async () => {};
updaterPorts.restart = async () => {};

const host = createHost();

// A check of the app's own finds an update: the notice waits its turn.
keymap.bind("mod+shift+7", () => {
  offered = true;
  checkForUpdates("quiet");
});
// A dialog of the user's opening over a question that is already up.
keymap.bind("mod+shift+0", () => prayerSettings.set(true));
// The menu's "Check for Updates…".
keymap.bind("mod+shift+9", () => checkForUpdates("menu"));
keymap.bind("mod+shift+8", () => {
  // Refused after a while when a dialog stays open.
  void host
    .ask({ kind: "delete", title: "Delete this prayer?", message: "An agent asks.", confirmLabel: "Delete", allowAlways: false })
    .catch(() => {});
});
