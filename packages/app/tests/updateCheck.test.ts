import { updateStatusMessage } from "@orthodox-prayer-toolkit/editor/updateStatus";
import { describe, expect, it } from "vitest";
import {
  resolveUpdateCheck,
} from "../electron/updateCheck";

const check = (input: Partial<Parameters<typeof resolveUpdateCheck>[0]>) =>
  resolveUpdateCheck({
    packaged: true,
    currentVersion: "0.1.8",
    pendingVersion: null,
    latestVersion: null,
    isUpdateAvailable: null,
    errorMessage: null,
    ...input,
  });

describe("update check", () => {
  it("resolves the status from the updater's state", () => {
    expect(check({ packaged: false, latestVersion: "0.2.0", isUpdateAvailable: true })).toEqual({
      status: "dev",
      version: "0.1.8",
    });
    expect(check({ pendingVersion: "0.1.9", latestVersion: "0.1.9", isUpdateAvailable: true })).toEqual({
      status: "ready",
      version: "0.1.8",
      latestVersion: "0.1.9",
    });
    expect(check({ errorMessage: "Could not check for updates." })).toEqual({
      status: "error",
      version: "0.1.8",
      message: "Could not check for updates.",
    });
    expect(check({ latestVersion: "0.1.9", isUpdateAvailable: true }).status).toBe("available");
    expect(check({ currentVersion: "0.1.9", latestVersion: "0.1.9", isUpdateAvailable: false }).status).toBe(
      "up-to-date",
    );
  });

  it("compares versions when the updater does not say", () => {
    expect(check({ latestVersion: "0.1.9" }).status).toBe("available");
    expect(check({ currentVersion: "0.1.9", latestVersion: "0.1.9" }).status).toBe("up-to-date");
  });

  it("words each status for the user", () => {
    expect(updateStatusMessage({ status: "dev", version: "0.1.9" })).toBe(
      "Update checks run only in the installed app.",
    );
    expect(updateStatusMessage({ status: "up-to-date", version: "0.1.9", latestVersion: "0.1.9" })).toBe(
      "You're up to date.",
    );
    expect(updateStatusMessage({ status: "available", version: "0.1.8", latestVersion: "0.1.9" })).toBe(
      "Version 0.1.9 is available.",
    );
    expect(updateStatusMessage({ status: "ready", version: "0.1.8", latestVersion: "0.1.9" })).toBe(
      "Version 0.1.9 is ready to install.",
    );
  });
});
