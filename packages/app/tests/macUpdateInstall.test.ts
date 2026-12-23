import { describe, expect, it } from "vitest";
import { resolveMacAppBundle } from "../electron/macUpdateInstall";

describe("resolveMacAppBundle", () => {
  it("walks from Contents/MacOS/executable up to the .app bundle", () => {
    expect(
      resolveMacAppBundle(
        "/Applications/Orthodox Prayer Toolkit.app/Contents/MacOS/OrthodoxPrayerToolkit",
      ),
    ).toBe("/Applications/Orthodox Prayer Toolkit.app");
  });
});
