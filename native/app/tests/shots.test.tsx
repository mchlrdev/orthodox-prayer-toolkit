/**
 * Pictures of every view in the state `.scratch/nsh-port/reference/capture.mjs`
 * takes them in, light and dark, into `.nsh/shots/`. Skipped in a plain run:
 *   sh tests/shots.sh            (makes the Libraries, then runs this file)
 * A picture is the window server's only while the display is awake; otherwise
 * nsh draws it itself (no backdrop blur) and says so in the log.
 */
import { open, test, type App } from "nsh/test";
import { readFile, rename, writeFile } from "fs/promises";
import { APP, copyLibrary, frames, recentStorage, ASSISTANT_ON } from "./helpers";

const OUT = `${APP}/.nsh/shots`;
const LIBS = `${APP}/target/shots-libs`;
const ID = "ostergebete";

type Theme = "light" | "dark";

async function start(theme: Theme, lib: "a" | "d" | `${"m" | "c" | "f" | "g" | "n" | "p"}-${Theme}` | null, size: { width?: number; seen?: string; more?: Record<string, string> } = {}) {
  const storage: Record<string, string> = {
    "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: size.seen ?? "9999.0.0" }),
    "orthodox-prayer-toolkit.appearance-prefs": JSON.stringify({ colorScheme: theme }),
    ...size.more,
  };
  if (lib) {
    const path = `${LIBS}/${lib}/examples`;
    storage["orthodox-prayer-toolkit.recent-libraries"] = JSON.stringify([{ path, lastOpened: 1 }]);
    storage["orthodox-prayer-toolkit.trusted-libraries"] = JSON.stringify([path]);
  }
  const app = await open("../App.tsx", { width: size.width ?? 1280, height: 840, colorScheme: theme, storage });
  await app.wait(400);
  return app;
}

/** The pointer rests on nothing that reacts, then the picture. */
async function shot(app: App, theme: Theme, name: string, rest: string | null = "id:title") {
  if (rest && app.shows(rest)) await app.hover(rest).catch(() => undefined);
  await app.wait(500);
  await app.screenshot(`${OUT}/${name}-${theme}.png`);
}

async function openLibrary(app: App) {
  await app.press("text:examples");
  await app.waitFor("text:Select a prayer.", { timeout: 10000 });
  await app.wait(400);
}

async function openPrayer(app: App, id = ID) {
  await app.press(`id:prayer:${id}`);
  await app.waitFor("role:button[Prayer settings]");
  await app.wait(600);
}

async function twoColumns(app: App) {
  await app.press("id:add-column");
  await app.press("text:en / standard");
  await app.wait(500);
}

/** The left cell of the n-th Block on screen (0 first). */
function cellOfRow(app: App, row: number) {
  const cells = frames(app).filter((f) => f.id.startsWith("cell:"));
  const tops = [...new Set(cells.map((c) => Math.round(c.y)))].sort((a, b) => a - b);
  return cells.filter((c) => Math.round(c.y) === tops[row]).sort((a, b) => a.x - b.x)[0]!;
}

async function inPrayer(theme: Theme, columns = 1, more?: Record<string, string>) {
  const app = await start(theme, "a", { more });
  await openLibrary(app);
  await openPrayer(app);
  if (columns === 2) await twoColumns(app);
  return app;
}

// Only for `tests/shots.sh`. Tests see only the variables nsh.json names; this
// value is no folder, so the app does not start on it.
const picture = process.env.PRAYER_TOOLKIT_LIBRARY === "shots" ? test : test.skip;

for (const theme of ["light", "dark"] as const) {
  picture(`${theme}: welcome, library, columns`, async () => {
    const welcome = await start(theme, null);
    await shot(welcome, theme, "01-welcome", "text:Open a library");
    const app = await start(theme, "a");
    await openLibrary(app);
    await shot(app, theme, "02-library-open", "text:Select a prayer.");
    await openPrayer(app);
    await shot(app, theme, "03-ostergebete-one-column");
    await twoColumns(app);
    await shot(app, theme, "04-ostergebete-two-columns");
  });

  picture(`${theme}: block states`, async () => {
    const app = await inPrayer(theme, 2);
    const block = cellOfRow(app, 3).id;
    await app.hover(`id:${block}`);
    await shot(app, theme, "05-block-hover", null);
    await app.press(`id:${block}`, { position: { x: 40, y: 30 } });
    await app.wait(100);
    await shot(app, theme, "06-block-cursor", null);
    await app.keyboard.press("mod+left");
    await app.keyboard.press("mod+shift+right");
    await shot(app, theme, "07-selection-note-bar", null);
    await app.hover(`id:${block}`);
    await app.waitFor("id:kind-trigger");
    await app.press("id:kind-trigger");
    await shot(app, theme, "08-kind-select-open", null);
  });

  picture(`${theme}: speaker and context menu`, async () => {
    const app = await inPrayer(theme, 2);
    // The cell itself is pressed: pressing the whole text scrolls it first.
    await app.press(`id:${cellOfRow(app, 0).id}`, { position: { x: 9, y: 12 } });
    await app.waitFor("text:No speaker");
    await shot(app, theme, "09-speaker-menu-open", null);
    await app.keyboard.press("escape");
    await app.rightClick(`id:${cellOfRow(app, 3).id}`);
    await app.wait(300);
    await shot(app, theme, "10-block-context-menu", null);
  });

  picture(`${theme}: find, outline, menus`, async () => {
    const app = await inPrayer(theme);
    await app.press("role:button[Find]");
    await app.wait(300);
    await app.type("id:find-input", "Herr");
    await shot(app, theme, "11-find");
    await app.press("role:button[Toggle replace]");
    await shot(app, theme, "12-find-and-replace");
    await app.press("role:button[Close find]");
    await app.press("role:button[Expand content sidebar]");
    await shot(app, theme, "13-content-outline");
    await app.press("role:button[Collapse content sidebar]");
    await app.press("role:button[Library menu]");
    await shot(app, theme, "14-library-menu", null);
    await app.keyboard.press("escape");
    await app.rightClick("id:prayer:tropar-prokopios");
    await shot(app, theme, "15-prayer-row-menu", null);
  });

  picture(`${theme}: new prayer, new library`, async () => {
    const app = await inPrayer(theme);
    await app.press("role:button[New prayer]");
    await shot(app, theme, "16-new-prayer", "text:New prayer >> nth=0");
    await app.press("role:button[Close]");
    await app.press("role:button[Library menu]");
    await app.press("text:New library…");
    await shot(app, theme, "16-new-library", null);
  });

  picture(`${theme}: prayer settings`, async () => {
    const app = await inPrayer(theme);
    await app.press("role:button[Prayer settings]");
    for (const pane of ["prayer", "languages", "speakers"]) {
      await app.press(`id:nav:${pane}`);
      await shot(app, theme, `16-prayer-settings-${pane}`, "text:Settings >> nth=0");
    }
  });

  picture(`${theme}: library settings`, async () => {
    // The Memory pane only shows with the Assistant on.
    const app = await inPrayer(theme, 1, ASSISTANT_ON);
    await app.press("role:button[Library menu]");
    await app.press("text:Library settings");
    for (const pane of ["library", "styles", "templates", "memory"]) {
      await app.press(`id:nav:${pane}`);
      await shot(app, theme, `16-library-settings-${pane}`, null);
    }
  });

  picture(`${theme}: app settings`, async () => {
    const app = await inPrayer(theme);
    await app.press("role:button[Library menu]");
    await app.press("text:App settings");
    for (const pane of ["appearance", "fonts", "assistant", "agent", "about"]) {
      await app.press(`id:nav:${pane}`);
      await shot(app, theme, `16-app-settings-${pane}`, null);
    }
    await app.press("id:licences");
    await app.waitFor("id:licences-back", { timeout: 20_000 });
    await app.wait(800);
    await shot(app, theme, "16-app-settings-licenses", null);
  });

  picture(`${theme}: export`, async () => {
    const app = await inPrayer(theme);
    await app.press("role:button[Export]");
    for (const [option, slug] of [
      ["Data (JSON)", "flat-json"],
      ["Web page (HTML)", "html"],
      ["Word", "layout"],
      ["Word with two columns", "word-table"],
    ]) {
      await app.press("id:export-format");
      await app.press(`role:option[${option}]`);
      await shot(app, theme, `16-export-${slug}`, "text:Export >> nth=0");
    }
    await app.press("id:export-format");
    await app.press("role:option[Web page (HTML)]");
    await app.press("id:export-advanced");
    await shot(app, theme, "16-export-advanced", "text:Export >> nth=0");
  });

  picture(`${theme}: edit kind, delete, unsaved`, async () => {
    const app = await inPrayer(theme);
    await app.hover(`id:${cellOfRow(app, 3).id}`);
    await app.waitFor("id:kind-trigger");
    await app.press("id:kind-trigger");
    await app.press("role:button[Edit kind Heading]");
    await shot(app, theme, "16-edit-kind", null);
    await app.press("role:button[Close]");
    await app.rightClick("id:prayer:tropar-prokopios");
    await app.press("text:Delete…");
    await shot(app, theme, "16-delete-confirm", null);
    await app.press("text:Cancel");
    await app.press(`id:${cellOfRow(app, 2).id}`, { position: { x: 40, y: 8 } });
    await app.keyboard.press("x");
    await app.wait(700);
    await app.press("role:button[Library menu]");
    await app.press("text:Refresh");
    await shot(app, theme, "16-unsaved-changes", null);
  });

  picture(`${theme}: what's new`, async () => {
    const app = await start(theme, null, { seen: "0.4.1" });
    await app.waitFor("id:whats-new");
    await shot(app, theme, "16-whats-new", null);
    await app.press("id:release:0.4.1");
    await app.wait(400);
    await shot(app, theme, "16b-whats-new-older", null);
  });

  picture(`${theme}: column menus, invalid, duplicate ids`, async () => {
    const app = await start(theme, "d");
    await openLibrary(app);
    await shot(app, theme, "18-toast-duplicate-ids", null);
    await openPrayer(app);
    await app.press("id:add-column");
    await shot(app, theme, "17-add-translation-menu", null);
    await app.press("text:en / standard");
    await app.press("id:chip:de::standard");
    await shot(app, theme, "17-switch-column-menu", null);
    await app.keyboard.press("escape");
    await app.press("id:prayer:invalid-demo");
    await app.waitFor("id:invalid-prayer");
    await shot(app, theme, "19-invalid-prayer", null);
  });

  picture(`${theme}: add translation, row menu`, async () => {
    const app = await inPrayer(theme);
    await app.press("role:button[Actions for Ostergebete]");
    await shot(app, theme, "15b-row-dots-menu", null);
    await app.keyboard.press("escape");
    await app.press("id:add-column");
    await app.press("text:New translation…");
    await app.waitFor("id:new-translation-add");
    await shot(app, theme, "17-new-translation", null);
  });

  picture(`${theme}: narrow window`, async () => {
    const app = await start(theme, "a", { width: 900 });
    await openLibrary(app);
    if (app.shows("role:button[Expand library sidebar]")) await app.press("role:button[Expand library sidebar]");
    await openPrayer(app);
    await shot(app, theme, "20-narrow-900");
    await app.press("role:button[Expand library sidebar]");
    await shot(app, theme, "20b-narrow-900-library-overlay", null);
  });

  picture(`${theme}: lorem, two columns`, async () => {
    const app = await start(theme, "a");
    await openLibrary(app);
    await openPrayer(app, "lorem-300");
    await twoColumns(app);
    await shot(app, theme, "21-lorem-300-two-columns-top");
  });
}

// What only happens: an update to offer, a file changed outside, files that collide or are damaged.
for (const theme of ["light", "dark"] as const) {
  picture(`${theme}: migration`, async () => {
    const app = await start(theme, `m-${theme}`);
    await app.press("text:examples");
    await app.waitFor("id:migrate", { timeout: 10_000 });
    await shot(app, theme, "22-migration-dialog", null);
    await app.press("role:button[Not now]");
    await app.press("role:button[Library menu]");
    await app.press("text:Library settings");
    await shot(app, theme, "22-old-format-in-settings", null);
  });

  picture(`${theme}: what the format update left out`, async () => {
    const app = await start(theme, `f-${theme}`);
    await app.press("text:examples");
    await app.waitFor("id:migrate", { timeout: 10_000 });
    await app.press("id:migrate");
    await app.waitFor("id:migration-leftovers", { timeout: 10_000 });
    await shot(app, theme, "31-left-out", null);
    await app.press("role:button[Show more]");
    await shot(app, theme, "31-left-out-all", null);
    const again = await start(theme, `g-${theme}`);
    await again.press("text:examples");
    await again.waitFor("id:migrate", { timeout: 10_000 });
    await again.press("role:button[Not now]");
    await again.press("role:button[Library menu]");
    await again.press("text:Library settings");
    await again.press("id:migrate-library");
    await again.waitFor("id:migration-leftovers", { timeout: 10_000 });
    await shot(again, theme, "31-left-out-settings", null);
  });

  picture(`${theme}: conflict, and unsaved changes over Prayer settings`, async () => {
    const app = await start(theme, `c-${theme}`);
    await openLibrary(app);
    await openPrayer(app);
    await app.press("id:add-block");
    await app.wait(500);
    const file = `${LIBS}/c-${theme}/examples/${ID}.json`;
    await writeFile(file, (await readFile(file, "utf8")).replace("Amen.", "Amen!"));
    await app.waitFor("id:disk-conflict", { timeout: 10_000 });
    await shot(app, theme, "23-conflict-banner");
    await app.press("role:button[Prayer settings]");
    await app.window("main").pressClose();
    await app.waitFor("id:save-all");
    await shot(app, theme, "25-unsaved-over-settings", null);
  });

  picture(`${theme}: collision, damaged file, emptied title`, async () => {
    const app = await start(theme, "d");
    await openLibrary(app);
    await app.wait(6000);
    await openPrayer(app);
    await shot(app, theme, "24-collision-banner");
    await app.press("role:button[Prayer settings]");
    await app.press("text:Languages");
    await app.press("id:language:0");
    await app.clear("label:Title");
    await app.type("label:Source", "");
    await shot(app, theme, "27-prayer-settings-empty-title", null);
    await app.press("role:button[Close]");
    await app.press("id:prayer:damaged.json");
    await app.waitFor("id:invalid-prayer");
    await shot(app, theme, "26-damaged-file", null);
  });
}

// The print view, two languages: the pages, the settings (Book) and a picked Block (Selection).
for (const theme of ["light", "dark"] as const) {
  picture(`print view ${theme}`, async () => {
    const app = await inPrayer(theme, 2);
    await app.press("role:radio[Pages]");
    await app.waitFor("id:page:1");
    await app.wait(800);
    await shot(app, theme, "18-print-view");
    await app.press("role:button[Expand content sidebar]");
    await app.waitFor("id:print-pane");
    await app.wait(800);
    await shot(app, theme, "19-print-book-pane");
    // The rubric under the first Block.
    const block = frames(app).filter((f) => f.id.startsWith("block:") && !f.id.includes("@title"))[2]!;
    await app.press(`id:${block.id}`);
    await app.wait(500);
    await shot(app, theme, "20-print-selection", null);
    // Selected text, then scrolled out of view: the note button goes with it.
    const second = frames(app).filter((f) => f.id.startsWith("block:") && !f.id.includes("@title"))[1]!;
    await app.press(`id:${second.id}`);
    await app.keyboard.press("mod+a");
    await app.waitFor("id:note-toolbar");
    await shot(app, theme, "32-pages-note", null);
    await app.scroll("id:print-drop", 2000);
    await shot(app, theme, "32-pages-note-scrolled", null);
  });
}

// A damaged print layout file, said on the pages and over unsaved margins; and the toast of an Undo from outside.
for (const theme of ["light", "dark"] as const) {
  picture(`damaged print layout ${theme}`, async () => {
    const lib = `${LIBS}/n-${theme}/examples`;
    await writeFile(`${lib}/${ID}.layout.json`, "{ broken");
    const app = await start(theme, `n-${theme}`);
    await openLibrary(app);
    await openPrayer(app);
    await app.press("role:radio[Pages]");
    await app.waitFor("id:page:1");
    if (!app.shows("id:print-pane")) await app.press("role:button[Expand content sidebar]");
    await app.waitFor("id:print-pane");
    await app.wait(800);
    await shot(app, theme, "damaged-layout-pages");
    await app.clear("label:Inside");
    await app.type("label:Inside", "30");
    await app.wait(700);
    await writeFile(`${lib}/${ID}.layout.json`, "{ broken again");
    await app.waitFor("id:save-mine", { timeout: 10_000 });
    await app.wait(800);
    await shot(app, theme, "damaged-layout-conflict");
    await app.press("id:save-mine");
    await app.press("role:radio[Text]");
    await app.waitFor("id:prayer-text");
    // An edit of one's own: without a history a change from outside is no step.
    await app.press("role:button[Prayer settings]");
    await app.type("label:Book", "x");
    await app.wait(700);
    await app.press("role:button[Close]");
    await app.press("id:save");
    const file = `${lib}/${ID}.json`;
    const prayer = JSON.parse(await readFile(file, "utf8"));
    prayer.variants[0].title = "Ostergebete, von außen";
    await app.wait(5000);
    await writeFile(file, JSON.stringify(prayer));
    await app.wait(2500);
    await app.keyboard.press("mod+z");
    await app.waitFor("Change from outside undone");
    await shot(app, theme, "outside-undone-toast");
  });
}

// Round 11: what the conflict banner offers in each state, what "Discard all" says, the chat's example.
const BROKEN = "{ half a file";
const NEWER_LAYOUT = JSON.stringify({ formatVersion: 99, editions: [] });

/** A fresh copy of the examples, opened on the Prayer. */
async function onCopy(theme: Theme, extra: Record<string, string> = {}, settings: Record<string, string> = {}) {
  const dir = await copyLibrary(extra);
  const app = await open("../App.tsx", {
    width: 1280,
    height: 840,
    colorScheme: theme,
    storage: { ...recentStorage(dir, theme), ...settings },
  });
  await app.wait(400);
  await openLibrary(app);
  return { app, dir };
}

async function toPages(app: App) {
  await app.press("role:radio[Pages]");
  await app.waitFor("id:page:1");
  if (!app.shows("id:print-pane")) await app.press("role:button[Expand content sidebar]");
  await app.waitFor("id:print-pane");
  await app.wait(600);
}

async function ownBook(app: App) {
  await app.press("role:button[Prayer settings]");
  await app.type("label:Book", "x");
  await app.wait(700);
  await app.press("role:button[Close]");
}

for (const theme of ["light", "dark"] as const) {
  picture(`round 11: the text's file ${theme}`, async () => {
    for (const [name, content] of [["prayer-damaged", () => BROKEN], ["prayer-newer", (prayer: object) => JSON.stringify({ ...prayer, formatVersion: 99 })]] as const) {
      const { app, dir } = await onCopy(theme);
      await openPrayer(app);
      await ownBook(app);
      const file = `${dir}/${ID}.json`;
      await writeFile(file, content(JSON.parse(await readFile(file, "utf8"))));
      await app.waitFor("id:disk-conflict", { timeout: 10_000 });
      await app.wait(600);
      await shot(app, theme, name, null);
      if (name === "prayer-damaged") {
        await app.press("role:button[Library menu]");
        await app.press("text:Refresh");
        await app.waitFor("id:discard-loses");
        await app.wait(600);
        await shot(app, theme, "leave-loses", null);
      }
    }
  });

  for (const [name, layout, text] of [
    ["layout-newer", NEWER_LAYOUT, false],
    ["layout-damaged-text-changed", BROKEN, true],
    ["layout-newer-text-changed", NEWER_LAYOUT, true],
  ] as const) {
    picture(
      `round 11: ${name} ${theme}`,
      async () => {
        const { app, dir } = await onCopy(theme);
        await openPrayer(app);
        await toPages(app);
        await app.clear("label:Inside");
        await app.type("label:Inside", "30");
        await app.wait(700);
        await writeFile(`${dir}/${ID}.layout.json`, layout);
        if (text) {
          await app.press("role:radio[Text]");
          await app.waitFor("id:prayer-text");
          await ownBook(app);
          const file = `${dir}/${ID}.json`;
          await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, "utf8")), book: "theirs" }));
          await app.wait(1500);
          await toPages(app);
        }
        await app.waitFor("id:disk-conflict", { timeout: 10_000 });
        await app.wait(1500);
        // Off the Pages button: its tooltip is no part of the picture.
        await shot(app, theme, name);
      },
      90_000,
    );
  }

  picture(`round 11: a banner without a button, the chat's example ${theme}`, async () => {
    const { app, dir } = await onCopy(theme, {}, ASSISTANT_ON);
    await app.press("id:mode:assistant");
    await app.wait(800);
    await shot(app, theme, "chat-library-example", null);
    await app.press("id:mode:library");
    await writeFile(`${dir}/${ID}.layout.json`, BROKEN);
    await openPrayer(app);
    await toPages(app);
    await shot(app, theme, "layout-damaged-no-button", null);
  });
}

for (const theme of ["light", "dark"] as const) {
  picture(`round 12: speakers off, the pane ${theme}`, async () => {
    const prayer = JSON.parse(await readFile(`${APP}/../../examples/${ID}.json`, "utf8"));
    prayer.formatVersion = 3;
    prayer.kinds = [{ id: "refrain", speaker: true }];
    for (const block of prayer.structure) if (block.speaker === "people") block.kind = "refrain";
    const { app } = await onCopy(theme, { [`${ID}.json`]: JSON.stringify(prayer) });
    await openPrayer(app);
    const block = frames(app).filter((f) => f.id.startsWith("cell:"));
    await app.hover(`id:${block[0]!.id}`);
    await app.press("id:kind-trigger");
    await app.press("role:button[Edit kind refrain]");
    await app.wait(300);
    await app.press("role:switch[Speakers]");
    await app.wait(600);
    await shot(app, theme, "r12-speakers-removed", null);
    await app.press("role:button[Close]");
    await toPages(app);
    await app.press("id:print-tab:book");
    await app.wait(300);
    await app.press("id:cover-mode:separate");
    await app.wait(1200);
    await shot(app, theme, "r12-pane-book", null);
  });

  picture(`round 12: export without speakers, an emptied file name ${theme}`, async () => {
    const { app } = await onCopy(theme);
    await openPrayer(app);
    await app.press("role:button[Export]");
    await app.wait(500);
    await app.press("text:Off");
    await app.wait(500);
    await shot(app, theme, "r12-export-speakers-off", null);
    await app.press("role:button[Close]");
    await app.press("role:button[New prayer]");
    await app.type("id:new-title", "Neu");
    await app.press("id:new-details");
    await app.clear("label:File name");
    await app.press("id:new-details");
    await app.press("id:create-prayer");
    await app.waitFor("text:Enter a file name.");
    await shot(app, theme, "r12-file-name", null);
  });

  // shots.sh makes the folder and takes its permissions away.
  picture(`round 12: a folder that cannot be read ${theme}`, async () => {
    const app = await start(theme, `p-${theme}`);
    await openLibrary(app);
    await app.wait(800);
    await shot(app, theme, "r12-library-incomplete", null);
  });
}

for (const theme of ["light", "dark"] as const) {
  picture(`round 13: a Library folder that is not there ${theme}`, async () => {
    const { app, dir } = await onCopy(theme);
    await openPrayer(app);
    await rename(dir, `${dir}-away`);
    // Refresh looks for the folder.
    await app.press("role:button[Library menu]");
    await app.press("text:Refresh");
    await app.waitFor("id:library-gone");
    await shot(app, theme, "r13-library-gone", null);
    await rename(`${dir}-away`, dir);
  });

  picture(`round 13: a taken File name, a refused Kind rename ${theme}`, async () => {
    const small = JSON.parse(await readFile(`${APP}/../../examples/tropar-prokopios.json`, "utf8"));
    for (const block of small.structure) block.kind = "refrain";
    const own = JSON.stringify({ ...small, id: "eigene-art", formatVersion: 3, kinds: [{ id: "refrain" }] });
    const { app } = await onCopy(theme, { "eigene-art.json": own, "cut.json": "{" });
    await openPrayer(app, "eigene-art");
    await app.press("role:button[Prayer settings]");
    await app.clear("label:File name");
    await app.type("label:File name", ID);
    await app.waitFor(`“${ID}” is already in the Library.`);
    await shot(app, theme, "r13-file-name-taken", null);
    await app.clear("label:File name");
    await app.type("label:File name", "eigene-art");
    await app.press("role:button[Close]");
    await app.hover(`id:${cellOfRow(app, 0).id}`);
    await app.press("id:kind-trigger");
    await app.press("role:button[Edit kind refrain]");
    await app.clear("id:kind-name");
    await app.type("id:kind-name", "chant");
    await app.press("role:button[Done]");
    await app.waitFor("Cannot rename kind");
    await shot(app, theme, "r13-kind-rename-refused", null);
  });

  picture(`round 13: unsaved work after a crash of the screen ${theme}`, async () => {
    const dir = await copyLibrary();
    const app = await open("./crashed-entry.tsx", {
      width: 1280,
      height: 840,
      colorScheme: theme,
      storage: recentStorage(dir, theme),
    });
    await app.wait(400);
    await openLibrary(app);
    await openPrayer(app);
    await app.keyboard.press("mod+shift+7");
    await app.keyboard.press("mod+shift+8");
    await app.waitFor("id:crash");
    // Closing asks what quitting asks; a quit cannot be sent to a real window.
    await app.window("main").pressClose();
    await app.waitFor("id:save-all");
    await shot(app, theme, "r13-crash-unsaved", null);
  });
}

for (const theme of ["light", "dark"] as const) {
  picture(`round 14: a focused field beside a refused one, a reserved File name ${theme}`, async () => {
    const { app } = await onCopy(theme);
    await openPrayer(app);
    await app.press("role:button[Prayer settings]");
    await app.clear("label:File name");
    await app.type("label:File name", "manifest");
    await app.waitFor("“manifest” is a name the app uses for its own files.");
    await app.type("label:Book", "triodion");
    await shot(app, theme, "r14-focus-and-error", null);
  });

  picture(`round 14: a colour at 100 in the Book pane ${theme}`, async () => {
    const { app } = await onCopy(theme);
    await openPrayer(app);
    await toPages(app);
    await app.press("id:print-tab:book");
    await app.wait(300);
    await app.scroll("id:print-pane", 5000);
    await app.wait(300);
    await app.press("role:button[Add color]");
    await app.wait(300);
    await app.clear("label:Color M");
    await app.type("label:Color M", "100");
    await app.scroll("id:print-pane", 5000);
    await app.wait(600);
    await shot(app, theme, "r14-colour-100", null);
  });

  picture(`round 14: the crash page ${theme}`, async () => {
    const app = await open("./crashed-entry.tsx", {
      width: 1280,
      height: 840,
      colorScheme: theme,
      storage: { "orthodox-prayer-toolkit.appearance-prefs": JSON.stringify({ colorScheme: theme }) },
    });
    await app.wait(400);
    await app.keyboard.press("mod+shift+8");
    await app.waitFor("id:crash");
    await shot(app, theme, "r14-crash-page", null);
  });
}

for (const theme of ["light", "dark"] as const) {
  picture(`translations and the Assistant setting ${theme}`, async () => {
    const { app } = await onCopy(theme);
    await openPrayer(app);
    await app.press("id:add-column");
    await shot(app, theme, "editions-add-menu", null);
    // The picture may have closed the menu.
    if (!app.shows("text:New translation…")) await app.press("id:add-column");
    await app.press("text:en / standard");
    await shot(app, theme, "editions-column-heads");
    await app.press("id:add-column");
    if (app.shows("text:New translation…")) await app.press("text:New translation…");
    await app.waitFor("id:new-translation-add");
    await shot(app, theme, "editions-new-translation", null);
    await app.press("role:button[Close]");
    await app.press("role:button[Library menu]");
    await app.press("text:App settings");
    await app.press("id:nav:assistant");
    await shot(app, theme, "editions-assistant-off", null);
    await app.press("id:assistant-on");
    await app.waitFor("id:download-model");
    await shot(app, theme, "editions-assistant-on", null);
    await app.press("id:nav:fonts");
    await shot(app, theme, "editions-fonts", null);
  });
}
