/** New library with unsaved changes: asked first, then the folder; nothing is dropped before one is chosen. */
import { describe, expect, open, test, type App } from "nsh/test";
import { copyLibrary, fill, onDisk, openExamples, openPrayer, prayerOnDisk } from "./helpers";

const PRAYER = "ostergebete";
const booked = async (dir: string) => String((await prayerOnDisk(dir, PRAYER)).book).endsWith("x");

/** An unsaved Prayer, New library asked for. `parent` is what the folder dialog answers. */
async function asked(parent: (dir: string) => string | null): Promise<{ app: App; dir: string; picks: () => number }> {
  const library = await copyLibrary();
  let picks = 0;
  const { app } = await openExamples(open, {
    modules: { "nsh/desktop": { "FileDialog.openFolder": () => (picks++ === 0 ? library : parent(library)) } },
  });
  await openPrayer(app, PRAYER);
  await app.press("role:button[Prayer settings]");
  await app.type("label:Book", "x");
  await app.wait(700);
  await app.keyboard.press("escape");
  await app.press("role:button[Library menu]");
  await app.press("text:New library…");
  await fill(app, "id:library-name", "Mein Buch");
  await app.press("id:choose-location");
  await app.waitFor("id:save-all");
  // The question comes before the folder.
  expect(picks).toBe(1);
  return { app, dir: library, picks: () => picks };
}

describe("New library with unsaved changes", () => {
  test("Save all: saved, created, opened, the dialog gone", async () => {
    const { app, dir } = await asked((library) => library);
    await app.press("id:save-all");
    await app.waitFor("Library created");
    expect(await booked(dir)).toBe(true);
    expect(await onDisk(dir, "Mein Buch/manifest.json")).not.toBe(null);
    expect(app.shows("id:choose-location")).toBe(false);
    expect(app.shows("id:save-all")).toBe(false);
  });

  test("Discard all: created and opened, the file as it was", async () => {
    const { app, dir } = await asked((library) => library);
    await app.press("id:discard-all");
    await app.waitFor("Library created");
    expect(await booked(dir)).toBe(false);
    expect(app.shows("id:choose-location")).toBe(false);
  });

  test("Cancel: nothing created, the edit stays", async () => {
    const { app, dir, picks } = await asked((library) => library);
    await app.press("role:button[Cancel]");
    await app.wait(200);
    expect(picks()).toBe(1);
    expect(await onDisk(dir, "Mein Buch/manifest.json")).toBe(null);
    expect(await booked(dir)).toBe(false);
    await app.press("role:button[Cancel]");
    await app.keyboard.press("mod+s");
    for (let i = 0; i < 40 && !(await booked(dir)); i++) await new Promise((r) => setTimeout(r, 100));
    expect(await booked(dir)).toBe(true);
  });

  test("Discard all, then no folder chosen: nothing is dropped", async () => {
    const { app, dir, picks } = await asked(() => null);
    await app.press("id:discard-all");
    await app.wait(500);
    expect(picks()).toBe(2);
    expect(await booked(dir)).toBe(false);
    await app.press("role:button[Cancel]");
    await app.keyboard.press("mod+s");
    for (let i = 0; i < 40 && !(await booked(dir)); i++) await new Promise((r) => setTimeout(r, 100));
    expect(await booked(dir)).toBe(true);
  });
});
