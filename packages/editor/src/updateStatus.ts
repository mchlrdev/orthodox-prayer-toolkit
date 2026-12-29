import type { AppUpdateCheckResult } from "./host";
import { versionLabel } from "./versionLabel";

/** What App settings → About says about an update check. */
export function updateStatusMessage(result: AppUpdateCheckResult): string {
  switch (result.status) {
    case "dev":
      return "Update checks run only in the installed app.";
    case "up-to-date":
      return "You're up to date.";
    case "available":
      return `Version ${versionLabel(result.latestVersion)} is available.`;
    case "ready":
      return `Version ${versionLabel(result.latestVersion)} is ready to install.`;
    case "error":
      return result.message;
  }
}
