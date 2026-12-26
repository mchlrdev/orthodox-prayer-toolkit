import type { AppUpdateCheckResult } from "@orthodox-prayer-toolkit/editor/host";

export function resolveUpdateCheck(input: {
  packaged: boolean;
  currentVersion: string;
  pendingVersion: string | null;
  latestVersion: string | null;
  isUpdateAvailable: boolean | null;
  errorMessage: string | null;
}): AppUpdateCheckResult {
  const version = input.currentVersion;
  if (!input.packaged) {
    return { status: "dev", version };
  }
  if (input.errorMessage) {
    return { status: "error", version, message: input.errorMessage };
  }
  if (input.pendingVersion) {
    return {
      status: "ready",
      version,
      latestVersion: input.pendingVersion,
    };
  }
  const latestVersion = input.latestVersion ?? version;
  const available =
    input.isUpdateAvailable ?? latestVersion !== version;
  if (available) {
    return { status: "available", version, latestVersion };
  }
  return { status: "up-to-date", version, latestVersion };
}
