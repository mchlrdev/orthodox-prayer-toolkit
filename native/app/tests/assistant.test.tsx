/** The Assistant is off until App settings turn it on: no entry, no download offer. */
import { describe, expect, open, test } from "nsh/test";
import { ASSISTANT_ON, openExamples } from "./helpers";
import type { App } from "nsh/test";

async function menu(app: App, item: string): Promise<void> {
  await app.press("role:button[Library menu]");
  await app.press(`text:${item}`);
}

describe("the Assistant setting", () => {
  test("off: nothing of it shows; on: the sidebar, the download and the memory; off again", async () => {
    const { app } = await openExamples(open);
    expect(app.shows("id:mode:assistant")).toBe(false);
    await menu(app, "Library settings");
    expect(app.shows("id:nav:memory")).toBe(false);
    await app.press("role:button[Close]");

    await menu(app, "App settings");
    await app.press("id:nav:assistant");
    expect(app.shows("id:download-model")).toBe(false);
    await app.press("id:assistant-on");
    await app.waitFor("id:download-model");
    expect((app.storage() as Record<string, string>)["orthodox-prayer-toolkit.assistant"]).toBe("true");
    await app.press("role:button[Close]");
    await app.press("id:mode:assistant");
    await app.waitFor("id:model-download");

    await menu(app, "App settings");
    await app.press("id:nav:assistant");
    await app.press("id:assistant-on");
    expect(app.shows("id:download-model")).toBe(false);
    await app.press("role:button[Close]");
    expect(app.shows("id:mode:assistant")).toBe(false);
    expect(app.shows("id:model-download")).toBe(false);
    expect(app.shows("id:prayer-list")).toBe(true);
  });
});

test("turned on before: it is there at the start", async () => {
  const { app } = await openExamples(open, { storage: ASSISTANT_ON });
  expect(app.shows("id:mode:assistant")).toBe(true);
});
