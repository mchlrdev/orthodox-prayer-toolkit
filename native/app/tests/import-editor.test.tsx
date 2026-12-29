/**
 * The Import preview's editor: menus, the bar and the keys, with the
 * platform's own input. Needs the reader helper (`cargo build --release` in
 * native/import):
 *   sh scripts/locked.sh nsh test tests/import-editor.test.tsx --target macos --headless
 */
import { describe, expect, open, test, type App } from "nsh/test";
import { APP, cells, copyLibrary, fill, frames, pressCell, prayerOnDisk, otherLanguage, still } from "./helpers";

/** A draft of the text file over a copy of the examples, opened as a recent Library. */
async function draft(extra: Record<string, string> = {}) {
  const dir = await copyLibrary(extra);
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
  await app.dropFiles("id:pick", [`file://${encodeURI(`${APP}/tests/fixtures/import/text.txt`)}`]);
  await app.waitFor("id:import-text");
  await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
  await app.press("id:import-submit");
  await app.waitFor("id:import-workspace", { timeout: 20_000 });
  await app.waitUntil(() => cells(app).length > 1, { timeout: 10_000 });
  await still(app);
  return { app, dir };
}

const shot = (app: App, name: string) => app.screenshot(`${APP}/.nsh/shots/import-${name}.png`);

async function keys(app: App, ...list: string[]) {
  for (const k of list) await app.keyboard.press(k);
}

/** The bar over the Block in row `n`. */
async function hoverRow(app: App, n: number) {
  await app.hover(`id:${cells(app)[n]!.id}`);
  await app.waitFor("id:block-chrome");
  await still(app);
}

async function contextMore(app: App, row: number, menu: "Kind" | "Speaker") {
  await app.rightClick(`id:${cells(app)[row]!.id}`);
  await app.waitFor(`text:${menu}`);
  await app.hover(`text:${menu}`);
  await app.press(menu === "Kind" ? "text:More kinds…" : "text:More speakers…");
}

/** By name; `id` is what is made of it. */
async function addSpeaker(app: App, id: string, name = id.charAt(0).toUpperCase() + id.slice(1)) {
  await app.press("role:button[Add speaker]");
  await app.type("label:New speaker", name);
  await app.press("role:button[Add speaker]");
  await app.waitFor(`id:speaker:${id}`);
}

async function addKind(app: App, id: string) {
  await app.press("role:button[Add kind]");
  await app.type("id:new-kind", id);
  await app.press("role:button[Add kind]");
}

const close = async (app: App) => {
  await app.press("role:button[Close]");
  await app.waitUntil(() => !app.shows("role:button[Close]"));
  await still(app);
};

/** What the bar over row `n` says: its speaker and Kind. */
async function chips(app: App, n: number): Promise<string> {
  await app.hover("id:import-title");
  // The bar over another row goes first, or its words would be read.
  await app.waitUntil(() => !app.shows("id:block-chrome"));
  await hoverRow(app, n);
  return app.texts("id:block-chrome").join(" ");
}

async function saved(app: App, dir: string) {
  await app.press("id:save-to-library");
  await app.waitFor("id:save-title");
  await fill(app, "id:save-title", "Import Probe");
  await app.press("id:save-details");
  await fill(app, "id:save-source", "Made up for a test");
  await fill(app, "id:save-license", "CC0");
  await app.press("id:import-save");
  await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
  return prayerOnDisk(dir, "import-probe");
}

describe("a new speaker in the Import preview", () => {
  test("from the context menu: made, given to the Block, named; one Undo step; saved", async () => {
    const { app, dir } = await draft();
    await contextMore(app, 0, "Speaker");
    await addSpeaker(app, "starez");
    await shot(app, "speakers");
    await close(app);
    expect(await chips(app, 0)).toContain("Starez");

    await app.press("role:button[Undo]");
    await app.wait(400);
    expect(await chips(app, 0)).not.toContain("Starez");
    await app.press("role:button[Redo]");
    await app.wait(400);
    expect(await chips(app, 0)).toContain("Starez");

    const prayer = await saved(app, dir);
    expect(prayer.structure[0].speaker).toBe("starez");
    expect(prayer.variants[0].speakers.starez.name).toBe("Starez");
  }, 60_000);

  test("from the bar and from the keys; rename and remove work in the pane", async () => {
    const { app, dir } = await draft();
    await hoverRow(app, 0);
    await app.press("id:speaker-trigger");
    await app.press("text:More speakers…");
    await addSpeaker(app, "erster");
    await close(app);
    // The label drawn before the text opens the same list.
    await app.hover("id:import-title");
    await app.wait(400);
    await pressCell(app, cells(app)[0]!.id, 4, 10);
    await app.waitFor("text:More speakers…");
    await keys(app, "escape");
    await app.wait(300);

    await pressCell(app, cells(app)[1]!.id, 40, 12);
    await app.wait(300);
    await keys(app, "mod+shift+p");
    await app.press("text:More speakers…");
    await addSpeaker(app, "zweiter");

    // Rename the first, remove the second: both reach their Blocks.
    await app.press("id:speaker:erster");
    await fill(app, "label:Name (German)", "Lehrer ");
    await app.waitFor("text:Lehrer");
    expect(app.value("label:Name (German)")).toBe("Lehrer ");
    await app.press("id:speaker:zweiter");
    await app.press("id:remove-speaker:zweiter");
    await app.waitFor("text:Remove from 1 block");
    expect(app.shows("Remove speaker?")).toBe(false);
    await app.press("id:remove-speaker:zweiter");
    await app.waitUntil(() => !app.shows("id:speaker:zweiter"));
    expect(app.shows("id:speaker:erster")).toBe(true);
    await close(app);

    const prayer = await saved(app, dir);
    expect(prayer.structure[0].speaker).toBe("erster");
    expect(prayer.structure[1].speaker).toBeUndefined();
    expect(prayer.variants[0].speakers).toEqual({ erster: { name: "Lehrer" } });
  }, 60_000);
});

describe("names per language", () => {
  test("every language of the draft takes its own name, and the saved Prayer holds them", async () => {
    const { app, dir } = await draft();
    await app.press("id:add-language");
    await app.waitFor("Add translation");
    await app.type("id:import-text", "TROPARION IN ENGLISH\n\nTone 4\n\nYour witness sang.\n\nShe did not fear.\n\nSave our souls.");
    await app.press("id:import-language");
    await otherLanguage(app);
    await app.type("label:Language code", "en");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitUntil(() => !app.shows("id:import-text"), { timeout: 10_000 });
    await app.wait(600);

    await contextMore(app, 2, "Speaker");
    await addSpeaker(app, "starez");
    await fill(app, "label:Name (English)", "Elder");
    await fill(app, "label:Short (German)", "St");
    await close(app);

    await app.press("id:save-to-library");
    await app.waitFor("id:save-title");
    await app.press("id:save-details");
    for (const key of ["", ":v2"]) {
      await app.waitFor(`id:save-title${key}`);
      await fill(app, `id:save-title${key}`, key ? "Two languages" : "Import Probe");
      await fill(app, `id:save-source${key}`, "Made up for a test");
      await fill(app, `id:save-license${key}`, "CC0");
    }
    await app.press("id:import-save");
    await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
    const prayer = await prayerOnDisk(dir, "import-probe");
    expect(prayer.variants.map((v: { speakers: unknown }) => v.speakers)).toEqual([
      { starez: { name: "Starez", short: "St" } },
      { starez: { name: "Elder" } },
    ]);
    expect(prayer.structure[2].speaker).toBe("starez");
  }, 60_000);
});

describe("a new Kind in the Import preview", () => {
  test("from the chip and the context menu; rename and delete in Edit kind", async () => {
    const { app, dir } = await draft();
    await hoverRow(app, 0);
    await app.press("id:kind-trigger");
    await app.press("role:button[More kinds…]");
    await addKind(app, "kehrvers");
    await shot(app, "kinds");
    await close(app);
    expect(await chips(app, 0)).toContain("kehrvers");

    await contextMore(app, 1, "Kind");
    await addKind(app, "zweite");
    await close(app);
    expect(await chips(app, 1)).toContain("zweite");

    // Rename the first, delete the second.
    await chips(app, 0);
    await app.press("id:kind-trigger");
    await app.press("role:button[Edit kind kehrvers]");
    await fill(app, "id:kind-name", "ektenie");
    await app.press("role:button[Done]");
    await app.wait(400);
    expect(await chips(app, 0)).toContain("ektenie");

    await app.press("id:kind-trigger");
    await app.press("role:button[Edit kind zweite]");
    await app.press("id:delete-kind");
    // Used by one Block: the button says so, no second dialog.
    await app.waitFor("text:Delete from 1 block");
    expect(app.shows("Delete kind?")).toBe(false);
    await app.press("id:delete-kind");
    await app.wait(400);

    const prayer = await saved(app, dir);
    expect(prayer.structure.slice(0, 2).map((b: { kind: string }) => b.kind)).toEqual(["ektenie", "verse"]);
    expect(prayer.kinds).toEqual([{ id: "ektenie" }]);
  }, 60_000);
});

describe("a Kind's name typed in Edit kind", () => {
  test("is taken by ⌘S without Done", async () => {
    const { app } = await draft();
    await hoverRow(app, 0);
    await app.press("id:kind-trigger");
    await app.press("role:button[More kinds…]");
    await addKind(app, "kehrvers");
    await close(app);
    await chips(app, 0);
    await app.press("id:kind-trigger");
    await app.press("role:button[Edit kind kehrvers]");
    await fill(app, "id:kind-name", "ektenie");
    await app.keyboard.press("mod+s");
    await app.wait(400);
    await close(app);
    expect(await chips(app, 0)).toContain("ektenie");
  }, 60_000);
});

describe("a Kind the Library already has", () => {
  test("can be added and deleted in the draft, but not renamed there", async () => {
    const other = {
      id: "andere",
      type: "prayer",
      formatVersion: 3,
      variants: [{ lang: "de", variant: "standard", title: "Andere", source: "Test", license: "CC0" }],
      kinds: [{ id: "rubrik" }],
      structure: [{ id: "a", kind: "rubrik", translations: [{ lang: "de", variant: "standard", text: "Leise." }] }],
    };
    const { app } = await draft({ "andere.json": JSON.stringify(other) });
    await contextMore(app, 0, "Kind");
    await addKind(app, "rubrik");
    await app.press("id:kind:rubrik");
    await app.waitUntil(() => !app.shows("label:Kind"));
    await close(app);
    await chips(app, 0);
    await app.press("id:kind-trigger");
    await app.press("role:button[Edit kind rubrik]");
    await app.waitFor("id:delete-kind");
    expect(app.shows("id:kind-name")).toBe(false);
  }, 60_000);
});

describe("keys and commands of the editor in the Import preview", () => {
  test("⌘Enter moves the text after the caret into the next Block", async () => {
    const { app, dir } = await draft();
    const first = cells(app)[0]!;
    await pressCell(app, first.id, first.width - 6, 10);
    await app.wait(300);
    await keys(app, "mod+left", "right", "right", "right", "mod+enter");
    await app.wait(600);
    await shot(app, "spill");
    const prayer = await saved(app, dir);
    const text = (b: { translations: { text?: unknown; lines?: unknown }[] }) => JSON.stringify(b.translations[0]!.lines ?? b.translations[0]!.text);
    expect(text(prayer.structure[0]).length).toBeLessThan(10);
    expect(text(prayer.structure[1]).length).toBeGreaterThan(20);
  }, 60_000);

  test("Leave out on one half of a split Block takes that half only, and Restore gives it back", async () => {
    const { app } = await draft();
    const rows = cells(app).length;
    await pressCell(app, cells(app)[rows - 1]!.id, 4, 10);
    await app.wait(300);
    await keys(app, "mod+left", "right", "right", "right", "enter");
    await app.wait(500);
    expect(cells(app).length).toBe(rows + 1);
    await app.rightClick(`id:${cells(app)[rows - 1]!.id}`);
    await app.waitFor("text:Leave out");
    await app.press("text:Leave out");
    await app.waitFor("id:left-out");
    expect(cells(app).length).toBe(rows);
    await still(app);
    await shot(app, "left-out-half");
    // The source column: the three characters left out, the rest of the paragraph still in.
    expect(app.texts("id:left-out").join(" ")).toContain("Auf");
    expect(app.texts("id:left-out").join(" ")).not.toContain("ihre");
    await app.press("id:restore");
    await app.waitUntil(() => cells(app).length === rows + 1);
    expect(app.shows("id:left-out")).toBe(false);
  }, 90_000);

  test("context menu, bar and keys change the draft as in a Prayer", async () => {
    const { app, dir } = await draft();
    const menu = async (row: number) => {
      await app.rightClick(`id:${cells(app)[row]!.id}`);
      await app.waitFor("text:Move up");
    };
    // Kind and speaker from the submenus.
    await menu(0);
    await app.hover("text:Kind");
    await app.press("text:Heading");
    await app.wait(300);
    await menu(3);
    await app.hover("text:Speaker");
    await app.press("text:Priester");
    await app.wait(300);
    // No Block is added to a draft.
    await menu(2);
    expect(app.shows("text:Delete block")).toBe(false);
    expect(app.shows("text:Add Verse below")).toBe(false);
    await app.press("text:Leave out");
    await app.wait(400);
    // ⌘Z in the text brings it back; ⇧⌘Z leaves it out again.
    await pressCell(app, cells(app)[1]!.id, 4, 10);
    await app.wait(300);
    const rows = cells(app).length;
    await keys(app, "mod+z");
    await app.wait(500);
    expect(cells(app).length).toBe(rows + 1);
    await keys(app, "mod+shift+z");
    await app.wait(500);
    expect(cells(app).length).toBe(rows);
    // Move down from the bar.
    await hoverRow(app, 1);
    await app.press("id:bar-down");
    await app.wait(500);
    // Copy a line to its own end, then mark it as a note.
    const last = cells(app).length - 1;
    await pressCell(app, cells(app)[last]!.id, 4, 10);
    await app.wait(300);
    await keys(app, "mod+left", "shift+mod+right", "mod+c");
    await app.wait(300);
    expect(app.clipboard()).toContain("Auf ihre");
    await keys(app, "mod+shift+m");
    await app.wait(500);
    // Enter splits, Backspace joins again.
    await pressCell(app, cells(app)[last]!.id, 4, 10);
    await app.wait(300);
    await keys(app, "mod+left", "right", "right", "right", "enter");
    await app.wait(500);
    expect(cells(app).length).toBe(last + 2);
    await keys(app, "backspace");
    await app.wait(500);
    expect(cells(app).length).toBe(last + 1);

    const prayer = await saved(app, dir);
    expect(prayer.structure[0].kind).toBe("heading");
    // "Sie fürchtete …" moved up past "Ton 4", with its speaker; the left-out line is not saved.
    expect(prayer.structure[1].speaker).toBe("priest");
    expect(JSON.stringify(prayer.structure[1])).toContain("Sie fürchtete");
    expect(JSON.stringify(prayer.structure[2])).toContain("Ton 4");
    expect(JSON.stringify(prayer.structure)).not.toContain("Deine Zeugin");
    expect(JSON.stringify(prayer.structure)).toContain('"t":"note"');
  }, 90_000);

  test("⌘N asks before it drops the draft", async () => {
    const { app } = await draft();
    await keys(app, "mod+n");
    await app.waitFor("A new prayer drops the open import and your changes to it.");
    await app.press("role:button[Cancel]");
    expect(app.shows("id:import-workspace")).toBe(true);
    await keys(app, "mod+n");
    await app.press("id:confirm");
    await app.waitUntil(() => !app.shows("id:import-workspace"));
  }, 60_000);
});

describe("the page picture beside the preview", () => {
  // Headless runs report a zoomed view's places unzoomed: only here does it show.
  test("stays in sight at 300 %, drawn that fine", async () => {
    const { app } = await draft();
    await app.press("role:button[Discard]");
    await app.press("id:confirm");
    await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
    await still(app);
    await app.dropFiles("id:pick", [`file://${encodeURI(`${APP}/tests/fixtures/import/page.pdf`)}`]);
    await app.waitFor("id:import-text");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    const picture = () => frames(app).find((f) => f.id.startsWith("pdf-picture:"));
    await app.waitUntil(() => picture() !== undefined, { timeout: 20_000 });
    const width = () => Number(/-(\d+)\.jpg$/.exec(picture()!.id)?.[1] ?? 0);
    const first = width();
    await pressCell(app, cells(app)[0]!.id, 30, 6);
    for (let i = 0; i < 3; i++) await app.press("role:button[Zoom in]");
    await app.waitUntil(() => width() === first * 3, { timeout: 20_000 });
    await still(app);
    // Zoomed twice over, the page was thrown out of sight; the paragraph in hand must be in the pane.
    const held = app.layout(`id:${frames(app).find((f) => f.id.startsWith("pdf-segment:"))!.id}`)!;
    const pane = app.layout("id:pdf-pane")!;
    expect(held.x + held.width).toBeGreaterThan(pane.x);
    expect(held.x).toBeLessThan(pane.x + pane.width);
    expect(held.y).toBeGreaterThan(pane.y);
    expect(held.y).toBeLessThan(pane.y + pane.height);
    await app.screenshot(`${APP}/.nsh/shots/import-zoom.png`);
  }, 90_000);
});
