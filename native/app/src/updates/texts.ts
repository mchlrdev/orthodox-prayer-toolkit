/** Every text of the update UI, from the machine's state (main.ts and AppSettingsModal.tsx). */
import { updateStatusMessage } from "@orthodox-prayer-toolkit/editor/updateStatus";
import type { Snapshot, UpdateState } from "./machine";

export const DOWNLOAD_PAGE = "https://github.com/mchlrdev/orthodox-prayer-toolkit/releases/latest";

const CANNOT_REPLACE =
  "The app cannot replace itself where it is installed. Move it to Applications, or download the new version from the release page.";

export function progressOf(state: UpdateState): { fraction: number | null; label: string } | null {
  if (state.status !== "downloading") return null;
  const mb = (bytes: number) => (bytes / 1_048_576).toFixed(1);
  if (!state.total) return { fraction: null, label: `${mb(state.received)} MB` };
  const fraction = Math.min(1, state.received / state.total);
  return { fraction, label: `${Math.floor(fraction * 100)} % of ${mb(state.total)} MB` };
}

/** The bar in the dialog. A failed install is about the last start, not a download under way. */
export const noticeProgress = ({ state, failed }: Snapshot) => (failed ? null : progressOf(state));

/** The status line of App settings. Null before the first check. */
export function statusText(state: UpdateState, version: string): string | null {
  switch (state.status) {
    case "idle":
      return null;
    case "checking":
      return "Checking for updates…";
    case "dev":
      return updateStatusMessage({ status: "dev", version });
    case "up-to-date":
      return updateStatusMessage({ status: "up-to-date", version, latestVersion: state.latest });
    case "downloading":
    case "manual":
      return updateStatusMessage({ status: "available", version, latestVersion: state.latest });
    case "ready":
      return updateStatusMessage({ status: "ready", version, latestVersion: state.latest });
    case "error":
      return updateStatusMessage({ status: "error", version, message: state.message });
  }
}

/** The second line of App settings, when there is one. */
export function statusDetail(state: UpdateState): string | null {
  if (state.status === "downloading") return "The update is downloading. You'll be asked to install it when it's ready.";
  if (state.status === "manual") return CANNOT_REPLACE;
  return null;
}

export type Action = "close" | "later" | "restart" | "download-page" | "retry";
export type Notice = {
  title: string;
  message: string;
  detail: string | null;
  buttons: { action: Action; label: string }[];
};

const CLOSE = { action: "close" as const, label: "Close" };

/** The dialog to show, or null. */
export function noticeFor({ state, prompt, failed }: Snapshot, version: string): Notice | null {
  if (failed) {
    return {
      title: "Update install failed",
      message: "Could not install the update.",
      detail: `The app is still on version ${version}. Download version ${failed} from the release page.`,
      buttons: [CLOSE, { action: "download-page", label: "Open download page" }],
    };
  }
  if (!prompt) return null;
  switch (state.status) {
    case "dev":
      return { title: "Updates", message: "Update checks run only in packaged builds.", detail: null, buttons: [CLOSE] };
    case "idle":
    case "checking":
      return { title: "Updates", message: "Checking for updates…", detail: null, buttons: [CLOSE] };
    case "up-to-date":
      return {
        title: "Updates",
        message: "You're up to date.",
        detail: `Version ${version} is the latest release.`,
        buttons: [CLOSE],
      };
    case "downloading":
      return {
        title: "Update available",
        message: `Version ${state.latest} is available and is downloading.`,
        detail: "You'll be asked to install it when the download finishes.",
        buttons: [CLOSE],
      };
    case "manual":
      return {
        title: "Update available",
        message: `Version ${state.latest} is available.`,
        detail: CANNOT_REPLACE,
        buttons: [{ action: "later", label: "Later" }, { action: "download-page", label: "Open download page" }],
      };
    case "ready":
      return {
        title: "Update ready",
        message: `Version ${state.latest} has been downloaded.`,
        detail: "Restart now to install it, or continue working. If you choose Later, it is installed when you quit the app.",
        buttons: [{ action: "later", label: "Later" }, { action: "restart", label: "Restart now" }],
      };
    case "error":
      return {
        title: state.during === "check" ? "Update check failed" : "Update download failed",
        message: state.during === "check" ? "Could not check for updates." : "Could not download the update.",
        detail: state.message,
        buttons: [CLOSE, { action: "retry", label: "Try again" }],
      };
  }
}
