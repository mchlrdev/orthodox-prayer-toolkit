/**
 * "Give Priester to 3 more" in an Import draft, and "All N like it" for speakers, with
 * the platform's own input. Needs the reader helper (`cargo build --release` in
 * native/import):
 *   PRAYER_TOOLKIT_REAL_INPUT=1 sh scripts/locked.sh nsh test tests/import-offer.test.tsx --target macos --headless
 */
import { describe, expect, open, test, type App } from "nsh/test";
import { mkdir, writeFile } from "fs/promises";
import { APP, cells, copyLibrary, frames, prayerOnDisk, fill, scratchDir, still } from "./helpers";

/** Petitions under a label no rule knows, each answered by the same line. */
const LITANY = [
  "PROBE",
  ...["peace", "the city", "travellers", "the sick"].flatMap((what) => [`Zed: Let us pray for ${what}.`, "Lord, have mercy."]),
].join("\n\n");

async function draft() {
  const dir = await copyLibrary();
  const app = await open("../App.tsx", {
    width: 1280,
    height: 840,
    colorScheme: "light",
    storage: {
      "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }),
      "orthodox-prayer-toolkit.recent-libraries": JSON.stringify([{ path: dir, lastOpened: 1 }]),
      "orthodox-prayer-toolkit.trusted-libraries": JSON.stringify([dir]),
    },
  });
  await app.waitFor(`text:${dir.split("/").at(-1)}`, { timeout: 15_000 });
  await app.press(`text:${dir.split("/").at(-1)}`);
  await app.waitFor("text:Select a prayer.", { timeout: 15_000 });
  await still(app);
  const files = scratchDir("files");
  await mkdir(files, { recursive: true });
  await writeFile(`${files}/litany.txt`, LITANY);
  await app.dropFiles("id:pick", [`file://${encodeURI(`${files}/litany.txt`)}`]);
  await app.waitFor("id:import-text");
  await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
  await app.press("id:import-submit");
  await app.waitFor("id:import-workspace", { timeout: 20_000 });
  await app.waitUntil(() => cells(app).length > 6, { timeout: 10_000 });
  await still(app);
  return { app, dir };
}

const run = process.env.PRAYER_TOOLKIT_REAL_INPUT ? test : test.skip;
const shot = (app: App, name: string) => app.screenshot(`${APP}/.nsh/shots/offer-${name}.png`);

async function contextPick(app: App, row: number, menu: "Kind" | "Speaker", item: string) {
  await app.rightClick(`id:${cells(app)[row]!.id}`);
  await app.waitFor(`text:${menu}`);
  await app.hover(`text:${menu}`);
  await app.press(`text:${item}`);
  await app.wait(400);
}

const offerText = (app: App) => (app.shows("id:offer") ? app.texts("id:offer").join(" ") : "");
const textAt = (app: App) => JSON.stringify(cells(app).map((c) => [c.x, c.y, c.width, c.height]));

async function saved(app: App, dir: string) {
  await app.press("id:save-to-library");
  await app.waitFor("id:save-title");
  await fill(app, "id:save-title", "Offer Probe");
  await app.press("id:save-details");
  await fill(app, "id:save-source", "Made up for a test");
  await fill(app, "id:save-license", "CC0");
  await app.press("id:import-save");
  await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
  return prayerOnDisk(dir, "offer-probe");
}

const speakersOf = (prayer: { structure: Array<{ speaker?: string }> }) => prayer.structure.map((b) => b.speaker ?? "");

describe("a speaker given by hand", () => {
  run("is offered for the lines with the same label, without moving the text; one Undo step", async () => {
    const { app, dir } = await draft();
    expect(app.shows("id:offer")).toBe(false);
    // Row 1 is the first petition, under the title.
    await contextPick(app, 1, "Speaker", "Priester");
    await app.waitFor("id:offer");
    expect(offerText(app)).toContain("Give Priester to 3 more");
    await app.wait(500);
    await shot(app, "speaker");

    // It stands in the source column, left of the text.
    const offer = frames(app).find((f) => f.id === "offer")!;
    expect(offer.x + offer.width).toBeLessThanOrEqual(cells(app)[1]!.x + 1);
    // Pointing at it marks what it means.
    expect(app.count("id:offered-row")).toBe(0);
    await app.hover("id:offer");
    await app.waitUntil(() => app.count("id:offered-row") === 3);
    await shot(app, "pointed");

    const before = textAt(app);
    await app.press("id:offer-accept");
    await app.wait(600);
    expect(app.shows("id:offer")).toBe(false);
    await app.press("role:button[Undo]");
    await app.wait(600);
    // One step: the three are back as they were, and the offer does not return.
    expect(app.shows("id:offer")).toBe(false);
    expect(textAt(app)).toBe(before);
    await app.press("role:button[Redo]");
    await app.wait(400);
    expect(speakersOf(await saved(app, dir))).toEqual(["", "priest", "", "priest", "", "priest", "", "priest", ""]);
  });

  run("dismissing holds for this context, moves no text, and ends offers after three", async () => {
    const { app } = await draft();
    await contextPick(app, 1, "Speaker", "Priester");
    await app.waitFor("id:offer");
    await app.wait(500);
    const before = textAt(app);
    await app.press("id:offer-dismiss");
    await app.wait(500);
    expect(app.shows("id:offer")).toBe(false);
    expect(textAt(app)).toBe(before);
    // The same context, the same kind of change: not offered again.
    await contextPick(app, 3, "Speaker", "Diakon");
    expect(app.shows("id:offer")).toBe(false);
    // Another context (the answers) is offered; turned down too.
    await contextPick(app, 2, "Speaker", "Chor");
    await app.waitFor("id:offer");
    await app.press("id:offer-dismiss");
    // Another kind of change for the petitions.
    await contextPick(app, 1, "Kind", "Annotation");
    await app.waitFor("id:offer");
    await app.press("id:offer-dismiss");
    await app.wait(300);
    await contextPick(app, 2, "Kind", "Heading");
    expect(app.shows("id:offer")).toBe(false);
  });

  run("goes quietly with the next change or a jump elsewhere, and the keyboard reaches it", async () => {
    const { app, dir } = await draft();
    await contextPick(app, 1, "Speaker", "Priester");
    await app.waitFor("id:offer");
    // A jump to a Block that has nothing to do with it.
    await app.wait(500);
    await app.press(`id:${cells(app)[6]!.id}`);
    await app.waitUntil(() => !app.shows("id:offer"));
    // Typing is a change of its own.
    await contextPick(app, 2, "Speaker", "Chor");
    await app.waitFor("id:offer");
    await app.press(`id:${cells(app)[2]!.id}`);
    await app.keyboard.press("x");
    await app.waitUntil(() => !app.shows("id:offer"), { timeout: 5_000 });
    // ⌥⌘J goes to the button, Enter takes it, and the text has the keys again.
    await contextPick(app, 4, "Speaker", "Chor");
    await app.waitFor("id:offer");
    await app.wait(500);
    await app.keyboard.press("Meta+Alt+J");
    await app.wait(200);
    await app.keyboard.press("Enter");
    await app.waitUntil(() => !app.shows("id:offer"), { timeout: 5_000 });
    const speakers = speakersOf(await saved(app, dir));
    expect([speakers[6], speakers[8]]).toEqual(["choir", "choir"]);
  });
});

describe("All N like it, for speakers", () => {
  run("from the context menu and from the list the shortcut opens", async () => {
    const { app, dir } = await draft();
    await app.rightClick(`id:${cells(app)[2]!.id}`);
    await app.waitFor("text:Speaker");
    await app.hover("text:Speaker");
    await app.waitFor("text:All 4 like it");
    await app.hover("text:All 4 like it");
    await app.press("text:Chor >> nth=1");
    await app.wait(500);
    // A change of several Blocks offers nothing.
    expect(app.shows("id:offer")).toBe(false);

    await app.press(`id:${cells(app)[1]!.id}`);
    await app.wait(300);
    await app.keyboard.press("Meta+Shift+P");
    await app.waitFor("text:All 4 like it");
    await app.press("id:scope:group");
    await app.wait(200);
    await shot(app, "speaker-list");
    await app.press("role:button[Priester]");
    await app.wait(500);
    expect(speakersOf(await saved(app, dir))).toEqual(["", "priest", "choir", "priest", "choir", "priest", "choir", "priest", "choir"]);
  });
});

describe("find and replace in the draft", () => {
  run("⌘F searches the shown text; Replace all is one Undo step and is saved", async () => {
    const { app, dir } = await draft();
    await app.press(`id:${cells(app)[2]!.id}`);
    await app.keyboard.press("Meta+F");
    await app.waitFor("id:find-input");
    await app.type("id:find-input", "mercy");
    // The press left the caret at the end of the first hit's Block: the next one is shown.
    await app.waitUntil(() => app.texts("id:find-counter").join("") === "2 / 4");
    // With the bar open the same key keeps it, back in its field.
    await app.keyboard.press("Meta+F");
    await app.wait(200);
    expect(app.value("id:find-input")).toBe("mercy");
    // Escape closes it; the search stays with this draft.
    await app.keyboard.press("Escape");
    await app.waitUntil(() => !app.shows("id:find-input"));
    await app.keyboard.press("Meta+Alt+F");
    await app.waitFor("id:replace-input");
    // The keys were in the bar: no caret to start from, so the first hit.
    expect(app.texts("id:find-counter").join("")).toBe("1 / 4");
    await fill(app, "id:replace-input", "pity");
    await app.wait(200);
    await shot(app, "find");
    await app.press("role:button[Replace all]");
    await app.waitFor("Replace 4 occurrences in 4 blocks?");
    await app.press("id:confirm");
    await app.waitUntil(() => app.texts("id:find-counter").join("") === "0 / 0");
    await app.press("role:button[Undo]");
    await app.waitUntil(() => app.texts("id:find-counter").join("") === "1 / 4");
    // Only one Blocks' text changes, and that offers nothing.
    await app.press("role:button[Replace]");
    await app.waitUntil(() => app.texts("id:find-counter").join("") === "1 / 3");
    expect(app.shows("id:offer")).toBe(false);
    await app.keyboard.press("Escape");
    await app.waitUntil(() => !app.shows("id:find-input"));
    const prayer = await saved(app, dir);
    const written = JSON.stringify(prayer);
    expect(written.split("Lord, have pity.").length - 1).toBe(1);
    expect(written.split("Lord, have mercy.").length - 1).toBe(3);
  });
});
