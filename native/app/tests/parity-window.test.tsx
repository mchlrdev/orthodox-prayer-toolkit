/** The window's life as main.ts on macOS: close, Dock reopen, quit with unsaved changes. */
import { expect, open, test, type App } from "nsh/test";
import { onDisk, openExamples } from "./helpers";

test("closing keeps the app running; the Dock opens a fresh window on the same Library", async () => {
  const { app } = await openExamples(open);
  await app.press("id:prayer:ostergebete");
  await app.waitFor("role:button[Prayer settings]");
  await app.press("role:button[Prayer settings]");
  await app.waitFor("role:button[Close]");
  await app.window("main").pressClose();
  await app.wait(200);
  expect(app.windowIds()).not.toContain("main");
  await app.reopen();
  await app.waitFor("id:prayer:ostergebete", { timeout: 10000 });
  await app.waitFor("role:button[Prayer settings]");
  // Dialogs do not come back with the new window.
  expect(app.count("role:button[Close]")).toBe(0);
  const window = app.window("main").state()!;
  expect(window.contentBounds.size).toEqual({ width: 1280, height: 840 });
});

/** A Prayer with one Block more than on disk. */
async function dirtyPrayer(app: App): Promise<void> {
  await app.press("id:prayer:ostergebete");
  await app.waitFor("id:add-block");
  await app.press("id:add-block");
  await app.waitFor("text:Unsaved");
}

test("closing with unsaved changes asks; discarded ones are gone in the new window", async () => {
  const { app } = await openExamples(open);
  await dirtyPrayer(app);
  await app.window("main").pressClose();
  await app.waitFor("id:discard-all");
  await app.press("role:button[Cancel]");
  await app.wait(400);
  expect(app.windowIds()).toContain("main");
  expect(app.shows("text:Unsaved")).toBe(true);
  await app.window("main").pressClose();
  await app.waitFor("id:discard-all");
  await app.press("id:discard-all");
  await app.wait(300);
  expect(app.windowIds()).not.toContain("main");
  await app.reopen();
  await app.waitFor("id:add-block", { timeout: 10000 });
  expect(app.shows("text:Unsaved")).toBe(false);
});

test("⌘Q asks about unsaved changes and saves before quitting", async () => {
  const { app, dir } = await openExamples(open);
  const before = await onDisk(dir, "ostergebete.json");
  await dirtyPrayer(app);
  await app.quitRequest();
  await app.waitFor("id:save-all");
  await app.press("role:button[Cancel]");
  await app.wait(300);
  expect(app.shows("text:Unsaved")).toBe(true);
  await app.quitRequest();
  await app.waitFor("id:save-all");
  await app.press("id:save-all");
  await app.wait(600);
  expect(await onDisk(dir, "ostergebete.json")).not.toBe(before);
});
