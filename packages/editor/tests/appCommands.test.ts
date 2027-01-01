import { describe, expect, it } from "vitest";
import { shortcutLabel } from "../src/appCommands";

describe("shortcut labels on a Mac", () => {
  it("put Alt before Command, as the system writes them", () => {
    expect([shortcutLabel("Mod+Alt+J", true), shortcutLabel("Mod+Alt+F", true), shortcutLabel("Mod+Alt+J", false)]).toEqual(["⌥⌘J", "⌥⌘F", "Ctrl+Alt+J"]);
  });
});
