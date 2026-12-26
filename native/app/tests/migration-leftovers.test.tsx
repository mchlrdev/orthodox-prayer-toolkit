/** "Update N prayers" in Library settings says what it left, as the dialog does. */
import { expect, open, test } from "nsh/test";
import { openExamples, openPrayer, prayerOnDisk } from "./helpers";

/** The old format: a kind the Prayer does not declare. */
const old = (id: string, title: string) =>
  JSON.stringify({
    id,
    type: "prayer",
    variants: [{ lang: "de", variant: "standard", title, license: "unknown", source: "test" }],
    structure: [{ id: "b1", kind: "refrain", translations: [{ lang: "de", variant: "standard", text: "Amen." }] }],
  });

test("more than seven left out: Show more shows them all, in the dialog and in Library settings", async () => {
  const broken = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i + 1}.json`, "{"]));
  for (const where of ["dialog", "settings"] as const) {
    const { app } = await openExamples(open, {}, { "alt.json": old("alt", "Altes Gebet"), ...broken });
    await app.waitFor("id:migrate", { timeout: 10_000 });
    if (where === "dialog") await app.press("id:migrate");
    else {
      await app.press("role:button[Not now]");
      await app.press("role:button[Library menu]");
      await app.press("text:Library settings");
      await app.press("id:migrate-library");
    }
    await app.waitFor("id:migration-leftovers", { timeout: 10_000 });
    const listed = () => app.texts("id:migration-leftovers").join("\n");
    expect(listed()).toContain("k7: The file is damaged.");
    expect(listed()).not.toContain("k8: ");
    await app.press("role:button[Show more]");
    // The list scrolls: its last one is there to be reached.
    await app.scroll("id:left-failed", 1000);
    await app.wait(300);
    expect(listed()).toContain("k9: The file is damaged.");
    expect(app.shows("role:button[Show more]")).toBe(false);
  }
});

test("an unsaved Prayer and a file that failed are named with the reason", async () => {
  const { app, dir } = await openExamples(open, {}, {
    "alt.json": old("alt", "Altes Gebet"),
    "neu.json": old("neu", "Neues Gebet"),
    "kaputt.json": "{",
  });
  await app.waitFor("id:migrate", { timeout: 10_000 });
  await app.press("role:button[Not now]");
  await openPrayer(app, "alt");
  await app.press("role:button[Prayer settings]");
  await app.type("label:Book", "x");
  await app.wait(700);
  await app.press("role:button[Close]");
  await app.press("role:button[Library menu]");
  await app.press("text:Library settings");
  await app.press("id:migrate-library");
  await app.waitFor("id:migration-leftovers", { timeout: 10_000 });
  const said = app.texts().join("\n");
  expect(said).toContain("Some prayers were not updated");
  // By its title; a file that cannot be read, by its name.
  expect(said).toContain("Unsaved: saving updates them\nAltes Gebet");
  expect(said).toContain("Failed, file unchanged\nkaputt: The file is damaged.");
  expect((await prayerOnDisk(dir, "neu")).formatVersion).toBe(3);
});
