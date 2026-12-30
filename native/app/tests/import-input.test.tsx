/**
 * The import dialog's input against its slow steps: every step held open, every
 * action taken on the input meanwhile. What the user left stands, and nothing
 * that was begun before comes in after. Run with import-model.test.tsx
 * (`sh tests/model.sh`), which holds the reader and the pages.
 */
import { describe, expect, open, test, type App } from "nsh/test";
import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import { APP, ASSISTANT_ON, fill, openExamples as openPlain, scratchDir, chooseImport, submitImport } from "./helpers";

/** With the Assistant turned on. */
const openExamples: typeof openPlain = (open, options = {}, extra = {}) =>
  openPlain(open, { ...options, storage: { ...ASSISTANT_ON, ...(options.storage as object | undefined) } }, extra);

const run = process.env.PRAYER_TOOLKIT_REAL_INPUT === "fake-model" ? test : test.skip;
const GATE = `${APP}/target/fake-model/helpers/go`;
const PAGE = "http://127.0.0.1:48765";
const url = (path: string) => `file://${encodeURI(path)}`;
const LATER = `${GATE}-later`;
/** Holds the slow steps again. */
const hold = () => Promise.all([GATE, LATER].map((gate) => unlink(gate).catch(() => {})));

type Files = { html: string; pdf: string; scan: string; other: string; later: string; quick: string };

async function files(): Promise<Files> {
  const dir = scratchDir("files");
  await mkdir(dir, { recursive: true });
  const made = { html: `${dir}/held.html`, pdf: `${dir}/held.pdf`, scan: `${dir}/held.png`, other: `${dir}/other.png`, later: `${dir}/held-later.pdf`, quick: `${dir}/quick.txt` };
  await writeFile(made.html, "<!doctype html><title>x</title><p>Slow words from the file, held.</p>");
  await writeFile(made.pdf, await readFile(`${APP}/tests/fixtures/import/page.pdf`));
  await writeFile(made.scan, "STANDIN held\nSlow words from the scan.\n");
  await writeFile(made.other, "STANDIN\nWords of the other scan.\n");
  await writeFile(made.later, await readFile(`${APP}/tests/fixtures/import/page.pdf`));
  await writeFile(made.quick, "Quick words.");
  return made;
}

/** The dialog's input as the user sees it. */
const field = (app: App) => (app.shows("id:import-text") ? app.value("id:import-text") : null);

type Step = {
  name: string;
  start: (app: App, f: Files) => Promise<void>;
  /** Whether the step has ended in its own result. */
  done: (app: App) => boolean;
  /** What another language does to it: the file is read again; anything else stays unimported. */
  relanguaged: (app: App) => boolean;
  actions: readonly Action[];
};
type Action = "typed" | "pasted" | "dropped" | "scanDropped" | "slowDropped" | "picked" | "address" | "removed" | "language" | "closed";

const drop = (app: App, path: string) => app.dropFiles("id:import-drop", [url(path)]);
const submit = async (app: App) => {
  await submitImport(app);
};

const STEPS: Step[] = [
  {
    name: "a file being read",
    start: (app, f) => drop(app, f.html),
    done: (app) => (field(app) ?? "").includes("Slow words from the file"),
    relanguaged: (app) => (field(app) ?? "").includes("Slow words from the file"),
    actions: ["typed", "pasted", "dropped", "scanDropped", "slowDropped", "picked", "address", "language", "closed"],
  },
  {
    name: "a PDF being read",
    start: (app, f) => drop(app, f.pdf),
    done: (app) => app.shows("text:held.pdf"),
    relanguaged: (app) => app.shows("text:held.pdf"),
    actions: ["typed", "pasted", "dropped", "scanDropped", "slowDropped", "picked", "address", "language", "closed"],
  },
  {
    name: "an address being fetched",
    start: async (app) => {
      await app.type("id:import-text", `${PAGE}/held`);
      await submit(app);
    },
    done: (app) => !app.shows("id:import-text"),
    relanguaged: (app) => field(app) === `${PAGE}/held` && app.enabled("id:import-submit"),
    actions: ["typed", "pasted", "dropped", "scanDropped", "slowDropped", "address", "language", "closed"],
  },
  {
    name: "a scan being recognised",
    start: async (app, f) => {
      await drop(app, f.scan);
      await app.waitFor("id:scan-panel", { timeout: 20_000 });
      await submit(app);
      await app.wait(300);
    },
    done: (app) => !app.shows("id:scan-panel") && !app.shows("id:import-text"),
    relanguaged: (app) => app.shows("id:scan-panel"),
    actions: ["dropped", "scanDropped", "slowDropped", "removed", "language", "closed"],
  },
];

/** Each action, and what stands in the dialog after it, whatever comes late. */
const ACTIONS: Record<Action, { act: (app: App, f: Files) => Promise<void>; stands: (app: App, step: Step) => void }> = {
  typed: {
    act: (app) => fill(app, "id:import-text", "Typed meanwhile."),
    stands: (app) => expect(field(app)).toBe("Typed meanwhile."),
  },
  pasted: {
    act: async (app) => {
      await app.clear("id:import-text");
      await app.paste("id:import-text", { text: "Pasted meanwhile." });
    },
    stands: (app) => expect(field(app)).toBe("Pasted meanwhile."),
  },
  dropped: {
    act: (app, f) => drop(app, f.quick),
    stands: (app) => expect(field(app)).toBe("Quick words."),
  },
  // Another scan: the one before never opens under its name.
  scanDropped: {
    act: (app, f) => drop(app, f.other),
    stands: (app) => expect(app.shows("id:scan-panel") && app.shows("text:other.png")).toBe(true),
  },
  // Another file that is still being read when the step before ends: that one stays called off.
  slowDropped: {
    act: (app, f) => drop(app, f.later),
    stands: (app) => expect(app.shows("id:import-submit")).toBe(true),
  },
  picked: {
    act: (app) => app.press("id:choose-file"),
    stands: (app) => expect(field(app)).toBe("Quick words."),
  },
  address: {
    act: (app) => fill(app, "id:import-text", `${PAGE}/page.html`),
    stands: (app) => {
      expect(field(app)).toBe(`${PAGE}/page.html`);
      expect(app.enabled("id:import-submit")).toBe(true);
    },
  },
  removed: {
    // While it is recognised, Cancel stops it and the scan stays.
    act: (app) => app.press("role:button[Cancel]"),
    stands: (app) => expect(app.shows("id:scan-panel")).toBe(true),
  },
  language: {
    act: async (app) => {
      await app.press("id:import-language");
      await app.press("text:Other language…");
      await app.type("id:import-language-code", "fr");
    },
    stands: (app, step) => expect(step.relanguaged(app)).toBe(true),
  },
  closed: {
    act: (app) => app.press("role:button[Close]"),
    stands: (app) => expect(app.shows("id:import-submit")).toBe(false),
  },
};

/** What the app fills in itself goes with the input it came from; what the user typed stays. */
describe("name and Source after a fetched scan", () => {
  const address = `${PAGE}/scan.pdf`;
  const fixture = (name: string) => `${APP}/tests/fixtures/import/${name}`;

  run("go with it, whatever comes next; typed words stay", async () => {
    const f = await files();
    await writeFile(GATE, "");
    const prayer = `${scratchDir("prayer")}/gebet.json`;
    await mkdir(prayer.replace("/gebet.json", ""), { recursive: true });
    await writeFile(prayer, JSON.stringify({ id: "gebet", variants: [], structure: [] }));
    const { app } = await openExamples(open);
    await chooseImport(app);
    await app.waitFor("id:import-submit");

    const fetched = async () => {
      await fill(app, "id:import-text", address);
      await submit(app);
      await app.waitFor("id:scan-panel", { timeout: 20_000 });
      expect(app.shows("text:scan.pdf")).toBe(true);
    };
    const remove = () => app.press("role:button[Remove file]");
    /** Each next input, and the file name it shows. */
    const NEXT: Array<[string, () => Promise<void>, string | null]> = [
      ["removed", remove, null],
      // Plain text shows in the field, with no name beside it.
      ["a text file", () => drop(app, f.quick), null],
      ["a web page file", () => drop(app, f.html), null],
      ["a Word file", () => drop(app, fixture("word.docx")), "word.docx"],
      ["a PDF with text", () => drop(app, f.pdf), "held.pdf"],
      ["another scan", () => drop(app, f.other), "other.png"],
      ["typed text", async () => void (await remove(), await fill(app, "id:import-text", "Typed.")), null],
      ["another address", async () => void (await remove(), await fill(app, "id:import-text", `${PAGE}/page.html`)), null],
      ["a Prayer file, then a text file", async () => {
        await drop(app, prayer);
        await app.waitFor("text:gebet.json", { timeout: 10_000 });
        await drop(app, f.quick);
      }, null],
    ];
    const failed: string[] = [];
    for (const typed of ["", "My book"]) {
      for (const [what, next, name] of NEXT) {
        await fill(app, "id:import-origin", typed);
        await fetched();
        const source = app.value("id:import-origin");
        if (source !== (typed || address)) failed.push(`${what}: fetched shows "${source}"`);
        await next();
        await app.wait(800);
        const after = app.value("id:import-origin");
        if (after !== typed) failed.push(`${what} (typed "${typed}"): Source "${after}"`);
        if (app.shows("text:scan.pdf")) failed.push(`${what}: the scan's name stays`);
        if (name && !app.shows(`text:${name}`)) failed.push(`${what}: no name ${name}`);
        if (app.shows("role:button[Remove file]")) await remove();
        else await app.clear("id:import-text");
      }
    }
    expect(failed).toEqual([]);
  }, 150_000);
});

/** No draft yet, but the recognition is work that closing or quitting would throw away. */
describe("closing and quitting during text recognition", () => {
  const LOST = "Text recognition is still running. Its result will be lost.";
  const recognising = async (app: App, f: Files) => {
    await hold();
    await chooseImport(app);
    await STEPS.find((step) => step.name === "a scan being recognised")!.start(app, f);
  };
  const asksThenContinues = async (app: App, ask: () => Promise<unknown>) => {
    await ask();
    await app.waitFor(LOST);
    await app.press("role:button[Cancel]");
    expect(app.quit()).toBe(false);
    await writeFile(GATE, "");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
  };

  run("the Mac's close button asks; a finished draft alone does not", async () => {
    const f = await files();
    const { app } = await openExamples(open);
    await recognising(app, f);
    await asksThenContinues(app, () => app.window("main").pressClose());
    await app.window("main").pressClose();
    await app.wait(300);
    await app.reopen();
    await app.waitFor("id:import-workspace");
    expect(app.shows("text:Discard this import?")).toBe(false);
  }, 90_000);

  run("quitting asks, and Discard quits", async () => {
    const f = await files();
    const { app } = await openExamples(open);
    await recognising(app, f);
    await asksThenContinues(app, () => app.quitRequest());
    await app.press("id:discard");
    await app.press("id:confirm");
    await recognising(app, f);
    await app.quitRequest();
    await app.press("id:confirm");
    await app.waitUntil(() => app.quit());
  }, 90_000);
});

/** The sorting runs beside the dialogs: what they do is theirs, its answers are its draft's. */
describe("the input wins: beside the model", () => {
  const unsure = (app: App) => app.texts("id:import-workspace").join(" ").split("Verse?").length - 1;
  const begin = async (app: App, text: string) => {
    await chooseImport(app);
    if (app.shows("text:Discard")) await app.press("id:confirm");
    await app.type("id:import-text", text);
    await submit(app);
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
  };

  run("what the translation dialog holds stays, and another import takes no old answer", async () => {
    const f = await files();
    await hold();
    const { app } = await openExamples(open);
    await begin(app, "HELD eins.\n\nZwei.\n\nDrei.\n\nVier.");
    await app.waitFor("id:stop-sorting", { timeout: 20_000 });
    await app.press("id:add-language");
    await app.type("id:import-text", "Typed meanwhile.");
    await drop(app, f.quick);
    await app.wait(300);
    await writeFile(GATE, "");
    await app.waitUntil(() => !app.shows("id:stop-sorting"), { timeout: 30_000 });
    expect(field(app)).toBe("Quick words.");
    // The draft is sorted.
    expect(unsure(app)).toBeGreaterThan(0);
    await app.press("role:button[Close]");

    await hold();
    await begin(app, "HELD eins.\n\nZwei.\n\nDrei.\n\nVier.");
    await app.waitFor("id:stop-sorting", { timeout: 20_000 });
    await begin(app, "Words of the next import.");
    await writeFile(GATE, "");
    await app.wait(2000);
    expect(app.texts("id:import-workspace").join(" ")).toContain("Words of the next import.");
    expect(app.texts("id:import-workspace").join(" ")).not.toContain("HELD");
  }, 90_000);
});

for (const adding of [false, true]) {
  describe(adding ? "Add translation: the input wins" : "Import: the input wins", () => {
    for (const step of STEPS) {
      run(`over ${step.name}`, async () => {
        const f = await files();
        await hold();
        const { app } = await openExamples(open, { modules: { "nsh/desktop": { "FileDialog.openFile": () => f.quick } } });
        const dialog = async () => {
          if (adding) await app.press("id:add-language");
          else {
            await chooseImport(app);
          }
          await app.waitFor("id:import-submit");
        };
        if (adding) {
          await chooseImport(app);
          await app.type("id:import-text", "Eins.\n\nZwei.");
          await submit(app);
          await app.waitFor("id:add-language", { timeout: 20_000 });
        }
        const draft = () => (adding ? app.texts("id:shown-language").join("") : String(app.shows("id:import-workspace")));
        const failed: string[] = [];
        // Last: the step left alone, which takes the dialog with it.
        for (const action of [...step.actions, null]) {
          await hold();
          await dialog();
          const before = draft();
          await step.start(app, f);
          await app.wait(300);
          // Held, else the step proves nothing.
    expect(step.done(app)).toBe(false);
          if (action) await ACTIONS[action].act(app, f);
          await app.wait(200);
          await writeFile(GATE, "");
          await app.wait(1500);
          try {
            if (!action) expect(step.done(app)).toBe(true);
            else {
              ACTIONS[action].stands(app, step);
              // Nothing came in.
    expect(draft()).toBe(before);
            }
          } catch (error) {
            failed.push(`${action ?? "left alone"}: ${(error as Error).message}`);
          }
          if (app.shows("id:import-submit")) {
            await app.press("role:button[Close]");
            await app.waitUntil(() => !app.shows("id:import-submit"));
          }
        }
        expect(failed).toEqual([]);
      }, 150_000);
    }
  });
}
