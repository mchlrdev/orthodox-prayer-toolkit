/**
 * No dialog over a dialog: every dialog of the app against everything that can
 * open by itself (quit, closing the window, a library to update, a found
 * update, an agent's question). One dialog shows at every step, and the one
 * that was open comes back with what was typed.
 */
import { describe, expect, open, test, type App, type LayoutTreeNode } from "nsh/test";
import { readdir, readFile, unlink, writeFile } from "fs/promises";
import { APP, cells, openExamples, openPrayer } from "./helpers";
import { crashed, start } from "./recovery-helpers";

type Open = (entry: string, options: object) => Promise<App>;
const walking: Open = (_entry, options) => open("./dialogs-entry.tsx", options);

/** Something of it is drawn: a dialog out of sight keeps its node, not its frames. */
const drawn = (node: LayoutTreeNode): boolean => (!node.hidden && node.frame.width > 0) || node.children.some(drawn);

/** The titles of the dialogs on screen. */
function dialogs(app: App): string[] {
  const titles: string[] = [];
  const walk = (node: LayoutTreeNode) => {
    if (node.testID?.startsWith("dialog:") && node.children.some(drawn)) titles.push(node.testID.slice("dialog:".length));
    node.children.forEach(walk);
  };
  app.layoutTree().forEach(walk);
  return titles;
}

async function only(app: App, title: string): Promise<void> {
  await app.waitUntil(() => dialogs(app).join() === title, { timeout: 8000 }).catch(() => {});
  expect(dialogs(app)).toEqual([title]);
}

/** A file in the old format: a kind it does not declare. */
const OLD = JSON.stringify({
  id: "alt",
  type: "prayer",
  variants: [{ lang: "de", variant: "standard", title: "Alt", license: "unknown", source: "test" }],
  structure: [{ id: "b1", kind: "refrain", translations: [{ lang: "de", variant: "standard", text: "Amen." }] }],
});

async function menu(app: App, entry: string): Promise<void> {
  await app.press("role:button[Library menu]");
  await app.press(`text:${entry}`);
}

/** A change to lose, so that leaving asks. */
async function unsaved(app: App): Promise<void> {
  await openPrayer(app, "ostergebete");
  await app.press("id:add-block");
  await app.wait(200);
}

async function draft(app: App): Promise<void> {
  await menu(app, "Import…");
  await app.type("id:import-text", "TROPARION\n\nTon 4\n\nEin Lied.");
  await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
  await app.press("id:import-submit");
  await app.waitFor("id:import-workspace", { timeout: 20_000 });
  await app.wait(300);
}

type Dialog = {
  name: string;
  title: string;
  /** Opens it over an unsaved Prayer (and an Import draft when `draft`). */
  open: (app: App) => Promise<void>;
  draft?: boolean;
  /** It is the question about a recovery copy: needs the data folder of tests/recovery.sh. */
  left?: boolean;
  /** A field of it, and what is typed there. */
  typed?: [field: string, text: string];
};

const DIALOGS: Dialog[] = [
  { name: "restore", title: "Restore unsaved changes?", left: true, open: (app) => menu(app, "Restore unsaved changes…") },
  { name: "prayer settings", title: "Prayer settings", open: (app) => app.press("role:button[Prayer settings]"), typed: ["label:Book", "triodion"] },
  { name: "library settings", title: "Library settings", open: (app) => menu(app, "Library settings"), typed: ["id:library-description", "Typed"] },
  { name: "app settings", title: "App settings", open: (app) => app.keyboard.press("mod+,") },
  {
    name: "edit kind",
    title: "Edit kind “Verse”",
    open: async (app) => {
      // The new Block sits at the end, the view with it: a verse in sight.
      await app.wait(600);
      const verse = cells(app).filter((c) => !c.hidden && c.y > 140 && c.y < 640)[0]!;
      await app.hover(`id:${verse.id}`);
      await app.waitFor("id:block-chrome");
      await app.wait(200);
      await app.press("id:kind-trigger");
      await app.press("role:button[Edit kind Verse]");
    },
  },
  { name: "export", title: "Export", open: (app) => app.press("role:button[Export]") },
  { name: "new library", title: "New library", open: (app) => menu(app, "New library…"), typed: ["id:library-name", "Mein Buch"] },
  { name: "new prayer", title: "New prayer", open: (app) => app.press("role:button[New prayer]"), typed: ["id:new-title", "Ein Titel"] },
  {
    name: "new translation",
    title: "Add translation",
    open: async (app) => {
      await app.press("id:add-column");
      await app.press("text:New translation…").catch(() => {});
    },
    typed: ["id:new-translation-title", "Typed title"],
  },
  {
    name: "delete",
    title: "Delete prayer?",
    open: async (app) => {
      await app.press("id:row-menu");
      await app.press("text:Delete…");
    },
  },
  {
    name: "replace all",
    title: "Replace all?",
    open: async (app) => {
      await app.keyboard.press("mod+alt+f");
      await app.type("id:find-input", "Christus");
      await app.wait(300);
      await app.press("role:button[Replace all]");
    },
  },
  { name: "import", title: "Import", open: (app) => menu(app, "Import…"), typed: ["id:import-text", "Herr, erbarme dich."] },
  { name: "discard import", title: "Discard this import?", draft: true, open: (app) => app.press("id:discard") },
  { name: "save import", title: "Save to Library", draft: true, open: (app) => app.press("id:save-to-library"), typed: ["id:save-title", "Mein Tropar"] },
  {
    name: "change language",
    title: "Change language",
    draft: true,
    open: async (app) => {
      await app.press("id:shown-language");
      await app.press("text:Change language…");
    },
  },
  {
    name: "more kinds",
    title: "Kinds",
    draft: true,
    open: async (app) => {
      await app.hover("id:import-title");
      await app.wait(450);
      await app.hover(`id:${cells(app)[0]!.id}`);
      await app.waitFor("id:block-chrome");
      await app.wait(200);
      await app.press("id:kind-trigger");
      await app.press("role:button[More kinds…]");
    },
  },
  {
    name: "add to import",
    title: "Add translation",
    draft: true,
    open: (app) => app.press("id:add-language"),
    typed: ["id:import-text", "A song."],
  },
];

describe("no dialog over a dialog", () => {
  test("every dialog is a ui/Modal, so that it takes its turn", async () => {
    const own: string[] = [];
    const sources = async (dir: string): Promise<string[]> =>
      (await Promise.all((await readdir(`${APP}/src/${dir}`, { withFileTypes: true })).map((e) => (e.isDirectory() ? sources(`${dir}${e.name}/`) : [`${dir}${e.name}`])))).flat();
    for (const path of await sources("")) {
      if (!path.endsWith(".tsx") || path === "ui/Modal.tsx") continue;
      if (/<(Alert)?Dialog\b|<Sheet\b|AlertDialog\.show/.test(await readFile(`${APP}/src/${path}`, "utf8"))) own.push(path);
    }
    expect(own).toEqual([]);
  });

  test("a dialog's shortcuts come from ui/Modal, so that one out of sight hears no key", async () => {
    const bound: string[] = [];
    const sources = async (dir: string): Promise<string[]> =>
      (await Promise.all((await readdir(`${APP}/src/${dir}`, { withFileTypes: true })).map((e) => (e.isDirectory() ? sources(`${dir}${e.name}/`) : [`${dir}${e.name}`])))).flat();
    for (const path of await sources("")) {
      if (!path.endsWith(".tsx") || path === "ui/Modal.tsx") continue;
      const text = await readFile(`${APP}/src/${path}`, "utf8");
      if (/<(Modal|ConfirmDialog|SettingsHub)\b/.test(text) && /keymap\.bind/.test(text)) bound.push(path);
    }
    // These bind keys for what is not a dialog; each asks `modalCount` first.
    expect(bound.sort()).toEqual(["features/FindPanel.tsx", "import/ImportWorkspace.tsx"]);
  });

  for (const dialog of DIALOGS) {
    const run = !dialog.left || process.env.PRAYER_TOOLKIT_REAL_INPUT === "recovery" ? test : test.skip;
    run(`${dialog.name}: quit, close, migration, update and agent wait or take its place`, async () => {
      let app: App;
      let dir: string;
      if (dialog.left) {
        ({ dir } = await crashed());
        app = await start(dir, { entry: "./dialogs-entry.tsx" });
        // It asks by itself; closed, it stays in the menu.
        await only(app, dialog.title);
        await app.press("role:button[Close]");
      } else ({ app, dir } = await openExamples(walking));
      await unsaved(app);
      if (dialog.draft) await draft(app);
      await dialog.open(app);
      await only(app, dialog.title);
      if (dialog.typed) await app.type(...dialog.typed);
      const written = dialog.typed ? app.value(dialog.typed[0]) : null;
      if (dialog.typed) expect(written).toContain(dialog.typed[1]);
      const kept = async () => {
        await only(app, dialog.title);
        if (dialog.typed) expect(app.value(dialog.typed[0])).toBe(written);
      };

      // Quitting and closing the window ask in its place; Cancel brings it back.
      await app.quitRequest();
      await only(app, dialog.draft ? "Discard this import?" : "Unsaved changes");
      // A shortcut of the dialog beneath is not heard.
      await app.keyboard.press("mod+enter");
      await app.wait(200);
      await only(app, dialog.draft ? "Discard this import?" : "Unsaved changes");
      await app.press("role:button[Cancel]");
      await kept();
      await app.window("main").pressClose();
      await only(app, "Unsaved changes");
      await app.press("role:button[Cancel]");
      await kept();

      // What opens by itself waits.
      await writeFile(`${dir}/alt.json`, OLD);
      await app.wait(1500);
      await app.keyboard.press("mod+shift+7");
      await app.wait(200);
      await app.keyboard.press("mod+shift+8");
      await app.wait(200);
      await kept();

      // Then in turn, one at a time, in the order they came.
      await app.press("role:button[Close]");
      const dismiss: Record<string, string> = {
        "Update 1 prayer to the new file format?": "role:button[Not now]",
        "Update ready": "id:update-later",
        "Delete this prayer?": "id:agent-decline",
      };
      // The format update waits until the copies are decided.
      const due = Object.keys(dismiss).filter((t) => !dialog.left || !t.startsWith("Update 1 prayer"));
      const turns: string[] = [];
      while (turns.length < due.length) {
        await app.waitUntil(() => dialogs(app).some((t) => !turns.includes(t)), { timeout: 8000 });
        const now = dialogs(app);
        expect(now).toHaveLength(1);
        turns.push(now[0]!);
        await app.press(dismiss[now[0]!]!);
      }
      expect([...turns].sort()).toEqual(due.sort());
      await app.waitUntil(() => dialogs(app).length === 0);
      if (!dialog.left) return;
      // Also by hand the format update waits.
      await menu(app, "Library settings");
      await app.waitFor("id:migrate-library");
      expect(app.enabled("id:migrate-library")).toBe(false);
      expect(app.shows("Restore or discard the unsaved changes first.")).toBe(true);
      await app.press("role:button[Close]");
      await menu(app, "Restore unsaved changes…");
      await only(app, dialog.title);
      // Twice: the button asks again in place.
      await app.press("id:discard-recovery");
      await app.wait(400);
      await app.press("id:discard-recovery");
      await only(app, "Update 1 prayer to the new file format?");
    }, 60_000);
  }
});

describe("a dialog about a Prayer ends with it", () => {
  for (const [name, opener, title] of [
    ["Prayer settings", "role:button[Prayer settings]", "Prayer settings"],
    ["Export", "role:button[Export]", "Export"],
  ] as const) {
    test(`the file deleted outside while ${name} is open: it closes, shortcuts work, and it does not come back`, async () => {
      const { app, dir } = await openExamples(walking);
      await openPrayer(app, "ostergebete");
      await app.press(opener);
      await only(app, title);
      await unlink(`${dir}/ostergebete.json`);
      await app.waitUntil(() => dialogs(app).length === 0, { timeout: 8000 });
      await app.keyboard.press("mod+,");
      await only(app, "App settings");
      await app.press("role:button[Close]");
      await openPrayer(app, "tropar-prokopios");
      await app.wait(300);
      expect(dialogs(app)).toEqual([]);
    }, 60_000);
  }
});

describe("keys in a dialog", () => {
  test("Select all in a field takes the field's words, also after a Block was just added to the text", async () => {
    const { app } = await openExamples(walking);
    await openPrayer(app, "ostergebete");
    // The new Block is focused in the text behind the dialog.
    await app.press("id:add-block");
    await app.wait(300);
    await app.press("role:button[Prayer settings]");
    await app.wait(300);
    await app.type("label:Book", "x");
    await app.keyboard.press("mod+a");
    await app.keyboard.press("backspace");
    expect(app.value("label:Book")).toBe("");
  });
});

describe("what may not wait comes to the front", () => {
  test("an agent's question met by a quit: it shows over Prayer settings, which return", async () => {
    const { app } = await openExamples(walking);
    await openPrayer(app, "ostergebete");
    await app.keyboard.press("mod+shift+8");
    await only(app, "Delete this prayer?");
    await app.keyboard.press("mod+shift+0");
    await only(app, "Prayer settings");
    await app.quitRequest();
    await only(app, "Delete this prayer?");
    expect(app.quit()).toBe(false);
    await app.press("id:agent-decline");
    await only(app, "Prayer settings");
  });

  test("Check for Updates… from the menu answers at once, over an open dialog", async () => {
    const { app } = await openExamples(walking);
    await openPrayer(app, "ostergebete");
    await app.press("role:button[Prayer settings]");
    await app.keyboard.press("mod+shift+9");
    await only(app, "Updates");
  });
});
