/**
 * Typing that waits (a field that writes on idle, on Enter or when left) goes
 * out by every way: quit, close, save, another Prayer or Library, restart.
 * Each case types and takes the way at once, without leaving the field.
 */
import { describe, expect, open, test, type App } from "nsh/test";
import { ASSISTANT_ON, cells, copyLibrary, onDisk, openExamples, openPrayer, prayerOnDisk, chooseImport, submitImport } from "./helpers";

type Open = (entry: string, options: object) => Promise<App>;
const withUpdate: Open = (_entry, options) => open("./dialogs-entry.tsx", options);
const PRAYER = "ostergebete";
const json = async (dir: string, name: string) => JSON.parse((await onDisk(dir, name)) ?? "{}");

type Field = {
  name: string;
  /** Types into it and stays there. */
  type: (app: App) => Promise<void>;
  /** The typed text is on disk. */
  written: (dir: string) => Promise<boolean>;
};

async function settings(app: App, pane?: string): Promise<void> {
  await openPrayer(app, PRAYER);
  await app.press("role:button[Prayer settings]");
  if (pane) await app.press(`text:${pane}`);
}
async function library(app: App, pane?: string): Promise<void> {
  await app.press("role:button[Library menu]");
  await app.press("text:Library settings");
  if (pane) await app.press(`id:nav:${pane}`);
}
async function pages(app: App): Promise<void> {
  await openPrayer(app, PRAYER);
  await app.press("role:radio[Pages]");
  await app.waitFor("id:page:1");
  await app.press("role:button[Expand content sidebar]");
  await app.waitFor("id:print-pane");
  await app.wait(200);
}

const EDITION: Field = {
  name: "an edition's name",
  type: async (app) => {
    await pages(app);
    await app.press("role:button[Edition menu]");
    await app.press("text:Rename…");
    await app.wait(200);
    await app.type("label:Edition name", "Pocket");
  },
  written: async (dir) => (await json(dir, `${PRAYER}.layout.json`)).editions?.[0]?.name === "Pocket",
};

const FIELDS: Field[] = [
  {
    name: "a Prayer setting written on idle",
    type: async (app) => {
      await settings(app);
      await app.type("label:Book", "x");
    },
    written: async (dir) => String((await prayerOnDisk(dir, PRAYER)).book).endsWith("x"),
  },
  {
    name: "an extra field's name",
    type: async (app) => {
      await settings(app);
      await app.press("text:Add field");
      await app.type("label:Name", "x");
    },
    written: async (dir) => Object.keys((await prayerOnDisk(dir, PRAYER)).meta?.custom ?? {}).some((k) => k.endsWith("x")),
  },
  {
    name: "a Kind's new name",
    // A Kind is made in the Library, taken by a Block, and renamed from the bar's picker.
    type: async (app) => {
      await openPrayer(app, PRAYER);
      await library(app, "styles");
      await app.press("text:Add kind");
      await app.type("id:new-kind", "antwort");
      await app.submit("id:new-kind");
      await app.wait(500);
      await app.press("role:button[Close]");
      const pick = async (entry: string) => {
        await app.hover(`id:${cells(app)[0]!.id}`);
        await app.press("id:kind-trigger");
        await app.press(`role:button[${entry}]`);
      };
      await pick("antwort");
      await pick("Edit kind antwort");
      await app.type("id:kind-name", "x");
    },
    written: async (dir) => (await onDisk(dir, `${PRAYER}.json`))!.includes('"antwortx"'),
  },
  {
    name: "the Library's description",
    type: async (app) => {
      await library(app);
      await app.type("id:library-description", "x");
    },
    written: async (dir) => String((await json(dir, "manifest.json")).description).endsWith("x"),
  },
  {
    name: "a Kind template's name",
    type: async (app) => {
      await library(app, "templates");
      await app.type("id:new-template", "Hymns");
      await app.submit("id:new-template");
      await app.wait(500);
      await app.type("label:Name", "x");
    },
    written: async (dir) => ((await onDisk(dir, ".orthodox-prayer-toolkit/templates.json")) ?? "").includes('"Hymnsx"'),
  },
  {
    name: "a memory hint",
    type: async (app) => {
      await library(app, "memory");
      await app.press("id:add-hint");
      await app.type("id:hint-input", "Amen is a verse.");
    },
    written: async (dir) => ((await onDisk(dir, ".orthodox-prayer-toolkit/memory.json")) ?? "").includes("Amen is a verse."),
  },
  {
    name: "a number outside its range",
    type: async (app) => {
      await pages(app);
      await app.clear("label:Inside");
      await app.type("label:Inside", "999");
    },
    // Clamped to what the field allows, not the digits taken on the way.
    written: async (dir) => ((await json(dir, `${PRAYER}.layout.json`)).editions?.[0]?.page?.marginInside ?? 0) > 30,
  },
  EDITION,
];

/** Answers "Unsaved changes" with "Save all", where the way asks it. */
async function saveAll(app: App): Promise<void> {
  await app.wait(200);
  if (app.shows("id:save-all")) await app.press("id:save-all");
}

const WAYS: { name: string; take: (app: App) => Promise<void> }[] = [
  {
    name: "quit",
    take: async (app) => {
      await app.quitRequest();
      await saveAll(app);
      await app.waitUntil(() => app.quit(), { timeout: 8000 });
    },
  },
  {
    name: "close the window",
    take: async (app) => {
      await app.window("main").pressClose();
      await saveAll(app);
    },
  },
  { name: "save", take: (app) => app.keyboard.press("mod+s") },
];

async function arrives(app: App, field: Field, dir: string): Promise<void> {
  for (let i = 0; i < 40 && !(await field.written(dir).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 100));
  expect(await field.written(dir)).toBe(true);
}

describe("what was just typed is written", () => {
  for (const way of WAYS) {
    // Closing flushes as quitting does: one Prayer field and one of the layout, saved by itself.
    for (const field of way.name === "close the window" ? [FIELDS[0]!, EDITION] : FIELDS) {
      test(`${way.name}: ${field.name}`, async () => {
        // The memory pane shows only with the Assistant on.
        const { app, dir } = await openExamples(open, { storage: ASSISTANT_ON });
        await field.type(app);
        await way.take(app);
        await arrives(app, field, dir);
      });
    }
  }

  // The print pane is no dialog: the other ways are open while typing in it.
  test("another Prayer: an edition's name", async () => {
    const { app, dir } = await openExamples(open);
    await EDITION.type(app);
    await app.press("role:button[Expand library sidebar]");
    await app.press("id:prayer:tropar-prokopios");
    await app.wait(400);
    await app.keyboard.press("mod+shift+s");
    await arrives(app, EDITION, dir);
  });

  test("another Library: an edition's name", async () => {
    const libraries = [await copyLibrary(), await copyLibrary()];
    let picks = 0;
    const { app } = await openExamples(open, { modules: { "nsh/desktop": { "FileDialog.openFolder": () => libraries[picks++] } } });
    const dir = libraries[0]!;
    await EDITION.type(app);
    await app.keyboard.press("mod+o");
    await app.waitFor("id:save-all");
    await app.press("id:save-all");
    await arrives(app, EDITION, dir);
    expect(picks).toBe(2);
  });

  test("restart to update: an edition's name", async () => {
    const { app, dir } = await openExamples(withUpdate);
    await EDITION.type(app);
    await app.keyboard.press("mod+shift+7");
    await app.waitFor("id:update-restart");
    await app.press("id:update-restart");
    await saveAll(app);
    await arrives(app, EDITION, dir);
  });

  test("save: the Import draft's title", async () => {
    const { app } = await openExamples(open);
    await chooseImport(app);
    await app.type("id:import-text", "Herr, erbarme dich.");
    await submitImport(app);
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    await app.press("id:import-title");
    await app.type("id:title-input", "Mein Tropar");
    await app.keyboard.press("mod+s");
    await app.waitFor("id:save-title");
    expect(app.value("id:save-title")).toContain("Mein Tropar");
  });
});
