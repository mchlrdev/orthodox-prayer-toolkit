/**
 * The restore question: what was unsaved x what became of the file x what the
 * user does. Run by tests/recovery.sh. The copies are made by the app once, then
 * given to a fresh Library for each case.
 *
 * "Restore" meets every file state: what it shows and keeps depends on it.
 * "Discard" and "Close" act on the row whatever the file holds (Restore.tsx,
 * recovery/index.ts), so each kind of work has one state for each, and between
 * them they meet all five. "Crash again" (stopped during the restore) runs for
 * every state of text with layout, and once where a kind goes its own way.
 */
import { describe, expect, test, type App } from "nsh/test";
import { mkdir, unlink, writeFile } from "fs/promises";
import { copyLibrary, fill, onDisk, openPrayer, prayerOnDisk } from "./helpers";
import { book, bookShown, copies, FOLDER, ID, noCopy, oneCopy, orphan, start, until, type Copy } from "./recovery-helpers";

const run = process.env.PRAYER_TOOLKIT_REAL_INPUT === "recovery-matrix" ? test : test.skip;
const FILE = `${ID}.json`;
const LAYOUT = `${ID}.layout.json`;
const NEWER = "The file is newer than the restored changes";
const GONE = "Deleted outside the app";
const NO_LAYOUT = "Print layout not restored";
const DAMAGED = "The print layout file is damaged. Saving a change moves it to the Trash.";
const DAMAGED_TEXT = "The file is damaged. Saving moves it to the Trash";

type What = "text" | "layout" | "both";
type State = "same" | "app" | "outside" | "gone" | "unreadable";
type Action = "restore" | "discard" | "close" | "crash again";
type Sees = {
  /** The row says "saved again since". */
  since: boolean;
  /** The banner of the restored Prayer. */
  banner: string | null;
};

const EXPECT: Record<What, Record<State, Sees>> = {
  text: {
    same: { since: false, banner: null },
    app: { since: true, banner: NEWER },
    outside: { since: true, banner: NEWER },
    gone: { since: false, banner: GONE },
    unreadable: { since: true, banner: DAMAGED_TEXT },
  },
  layout: {
    same: { since: false, banner: null },
    app: { since: true, banner: NEWER },
    outside: { since: true, banner: NEWER },
    gone: { since: false, banner: GONE },
    unreadable: { since: true, banner: DAMAGED },
  },
  both: {
    same: { since: false, banner: null },
    app: { since: true, banner: NEWER },
    outside: { since: true, banner: NEWER },
    gone: { since: false, banner: GONE },
    unreadable: { since: true, banner: `${DAMAGED_TEXT}. ${DAMAGED}` },
  },
};

/** The states beside "Restore" (which has all of them). */
const ALSO: Record<What | "import", { discard: State; close: State; again: readonly State[] }> = {
  // "app": the question was put off and asked for again.
  text: { discard: "app", close: "outside", again: ["same"] },
  layout: { discard: "gone", close: "unreadable", again: ["unreadable"] },
  both: { discard: "outside", close: "app", again: ["same", "app", "outside", "gone", "unreadable"] },
  // "gone": the missing source has to be carried into the next copy.
  import: { discard: "outside", close: "gone", again: ["gone"] },
};
const actions = (what: What | "import", state: State): Action[] => [
  "restore",
  ...(ALSO[what].discard === state ? (["discard"] as const) : []),
  ...(ALSO[what].close === state ? (["close"] as const) : []),
  ...(ALSO[what].again.includes(state) ? (["crash again"] as const) : []),
];

const made: Partial<Record<What | "import", Copy>> = {};

async function pages(app: App): Promise<void> {
  await app.press("role:button[Pages]");
  await app.waitFor("id:page:1");
  if (!app.shows("id:print-pane")) await app.press("role:button[Expand content sidebar]");
  await app.waitFor("id:print-pane");
}

async function importText(app: App): Promise<void> {
  await app.press("role:button[Library menu]");
  await app.press("text:Import…");
  await app.waitFor("id:import-text");
  await app.type("id:import-text", "PROBE\n\nHerr, erbarme dich.\n\nAmen.");
  await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
  await app.press("id:import-submit");
  await app.waitFor("id:import-workspace", { timeout: 20_000 });
}

describe("the copies", () => {
  for (const what of ["text", "layout", "both", "import"] as const) {
    run(`made by the app: ${what}`, async () => {
      const dir = await copyLibrary();
      const app = await start(dir);
      if (what === "import") await importText(app);
      else {
        await openPrayer(app, ID);
        if (what !== "layout") await book(app, "x");
        if (what !== "text") {
          await pages(app);
          await fill(app, "label:Inside", "30");
        }
      }
      const [copy] = await oneCopy(
        dir,
        (c) =>
          what === "import" ||
          ((what === "layout" || String(c.json.data.prayer.book).endsWith("x")) && (what === "text" || c.json.data.layout !== null)),
      );
      made[what] = copy!;
      await orphan(dir);
    });
  }
});

/** The copy as left by an app that stopped, for the Library `dir`. */
let n = 0;
async function leave(dir: string, template: Copy, data: Record<string, unknown> = {}): Promise<string> {
  await mkdir(FOLDER, { recursive: true });
  const text = JSON.stringify({ ...template.json, root: dir, data: { ...template.json.data, ...data }, time: Date.now() - 60_000 });
  await writeFile(`${FOLDER}/gone-cell${++n}~${n}.json`, text);
  return text;
}

const files = async (dir: string): Promise<(string | null)[]> => [await onDisk(dir, FILE), await onDisk(dir, LAYOUT)];

async function asked(dir: string): Promise<App> {
  const app = await start(dir);
  await app.waitFor("id:restore", { timeout: 10_000 });
  return app;
}

/** What becomes of the files after the crash; the app then shows its question. */
async function become(dir: string, what: What, state: State): Promise<App> {
  const theirLayout = JSON.stringify({ formatVersion: 1, editions: [{ id: "main", name: "Main", page: { marginInside: 25 } }] });
  if (state === "outside") {
    if (what !== "layout") await writeFile(`${dir}/${FILE}`, JSON.stringify({ ...(await prayerOnDisk(dir, ID)), book: "theirs" }));
    if (what !== "text") await writeFile(`${dir}/${LAYOUT}`, theirLayout);
  }
  if (state === "gone") await unlink(`${dir}/${FILE}`);
  if (state === "unreadable") {
    if (what !== "layout") await writeFile(`${dir}/${FILE}`, "{ half");
    if (what !== "text") await writeFile(`${dir}/${LAYOUT}`, "{ half");
  }
  const app = await asked(dir);
  if (state !== "app") return app;
  // The question put off; the Prayer changed and saved here; then asked for again.
  await app.press("role:button[Close]");
  await openPrayer(app, ID);
  if (what !== "layout") await book(app, "theirs");
  if (what !== "text") {
    await pages(app);
    await fill(app, "label:Inside", "25");
  }
  await app.wait(300);
  await app.press("id:save");
  if (what !== "layout") await until(() => prayerOnDisk(dir, ID), (p) => String(p.book).endsWith("theirs"));
  if (what !== "text") await until(() => onDisk(dir, LAYOUT), (t) => String(t).includes("25"));
  // The pages fold the Library's sidebar away.
  if (app.shows("id:print-pane")) {
    await app.press("role:button[Pages] >> nth=0");
    await app.waitFor("id:prayer-text");
  }
  await app.press("role:button[Library menu]");
  await app.press("text:Restore unsaved changes…");
  await app.waitFor("id:restore");
  return app;
}

/** "Restore", and all the user then sees. */
async function restoreAndSee(app: App, dir: string, what: What, sees: Sees): Promise<void> {
  const before = await files(dir);
  await app.press("id:restore");
  await app.waitUntil(() => !app.shows("id:recovery-list"), { timeout: 10_000 });
  // A damaged layout file holds nothing back: the restored layout takes its place.
  expect(app.shows(NO_LAYOUT)).toBe(false);
  if (what !== "layout" || sees.banner === GONE) await app.waitFor("role:button[Prayer settings]", { timeout: 10_000 });
  // Nothing was open: the restored Prayer is opened.
  if (!app.shows("role:button[Prayer settings]") && !app.shows("id:print-pane")) await openPrayer(app, ID);
  await app.wait(300);
  if (sees.banner) {
    await app.waitFor(sees.banner);
    // Only the banner's buttons write over the file.
    expect(app.enabled("id:save")).toBe(false);
  } else expect(app.shows("id:disk-conflict")).toBe(false);
  if (app.shows("id:print-pane")) {
    await app.press("role:button[Pages] >> nth=0");
    await app.waitFor("id:prayer-text");
  }
  if (what !== "layout") expect(String(await bookShown(app)).endsWith("x")).toBe(true);
  if (what !== "text") {
    await pages(app);
    expect(app.value("label:Inside")).toBe("30 mm");
  }
  // Not a save.
  expect(await files(dir)).toEqual(before);
}

for (const what of ["text", "layout", "both"] as const) {
  for (const state of ["same", "app", "outside", "gone", "unreadable"] as const) {
    describe(`${what}, file ${state}`, () => {
      const sees = EXPECT[what][state];
      for (const action of actions(what, state)) {
        run(action, async () => {
          const dir = await copyLibrary();
          const template = made[what]!;
          const left = await leave(dir, template);
          const app = await become(dir, what, state);
          expect(app.texts("id:recovery-list").join(" ").includes("saved again since")).toBe(sees.since);
          const before = await files(dir);
          if (action === "discard") {
            await app.press("id:discard-recovery");
            // Once only asks: the copy is still there.
            expect((await copies(dir)).length).toBe(1);
            await app.wait(400);
            await app.press("id:discard-recovery");
            await until(() => copies(dir), (list) => list.length === 0);
            expect(app.shows("id:recovery-list")).toBe(false);
            expect(await files(dir)).toEqual(before);
          } else if (action === "close") {
            await app.press("role:button[Close]");
            await app.wait(2600);
            expect((await copies(dir)).map((c) => c.text)).toEqual([left]);
            expect(await files(dir)).toEqual(before);
            await app.press("role:button[Library menu]");
            expect(app.shows("Restore unsaved changes…")).toBe(true);
          } else if (action === "restore") {
            await restoreAndSee(app, dir, what, sees);
          } else {
            await restoreAndSee(app, dir, what, sees);
            // It stopped while the old copy was still there beside the new one.
            await until(() => copies(dir), (list) => list.some((c) => c.text !== left), 8000);
            await orphan(dir);
            await writeFile(`${FOLDER}/gone-old${++n}~${n}.json`, left);
            const next = await asked(dir);
            expect(next.shows(`id:restore-row:${FILE}`)).toBe(false);
            await restoreAndSee(next, dir, what, sees);
            if (what === "both" && state === "same") {
              // One copy is left, and one Undo takes the restore back: the older
              // of the two was no conflict and no step of its own.
              await until(() => copies(dir), (list) => list.length === 1);
              await next.keyboard.press("mod+z");
              await noCopy(dir);
            }
          }
        });
      }
    });
  }
}

// The files of an Import draft are its sources, drawn in the preview; the app
// never writes one, so "changed in the app" does not apply.
for (const state of ["same", "outside", "gone", "unreadable"] as const) {
  describe(`import, source file ${state}`, () => {
    for (const action of actions("import", state)) {
      run(action, async () => {
        const dir = await copyLibrary();
        const source = `${dir}/source.txt`;
        await writeFile(source, "PROBE");
        const template = made.import!;
        const id = (template.json.data.draft.sources[0] as { id: string }).id;
        const left = await leave(dir, template, { files: { [id]: { path: source } } });
        if (state === "outside") await writeFile(source, "changed");
        if (state === "gone") await unlink(source);
        if (state === "unreadable") {
          await unlink(source);
          await mkdir(source);
        }
        const app = await asked(dir);
        expect(app.texts("id:recovery-list").join(" ")).toContain("Import");
        const restoreAndSee = async (here: App): Promise<void> => {
          await here.press("id:restore");
          await here.waitFor("id:import-workspace", { timeout: 10_000 });
          await here.wait(500);
          expect(here.texts("id:import-workspace").join(" ")).toContain("Herr, erbarme dich.");
          expect(here.shows("The text stays.")).toBe(state === "gone");
        };
        if (action === "discard") {
          await app.press("id:discard-recovery");
          await app.wait(400);
          await app.press("id:discard-recovery");
          await until(() => copies(dir), (list) => list.length === 0);
          expect(app.shows("id:import-workspace")).toBe(false);
        } else if (action === "close") {
          await app.press("role:button[Close]");
          await app.wait(2600);
          expect((await copies(dir)).map((c) => c.text)).toEqual([left]);
        } else if (action === "restore") await restoreAndSee(app);
        else {
          await restoreAndSee(app);
          await until(() => copies(dir), (list) => list.some((c) => c.text !== left), 8000);
          await orphan(dir);
          await writeFile(`${FOLDER}/gone-old${++n}~${n}.json`, left);
          const next = await asked(dir);
          expect(next.shows("id:restore-row:import")).toBe(false);
          await restoreAndSee(next);
        }
      });
    }
  });
}
