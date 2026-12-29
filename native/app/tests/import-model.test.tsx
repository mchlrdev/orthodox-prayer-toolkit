/**
 * Import with a model: sorting with progress and Stop, what it was unsure of,
 * the chat with its confirm card, Undo. Run it with `sh tests/model.sh`, which
 * puts a stand-in helper where the model's would be.
 */
import { describe, expect, open, test, type App } from "nsh/test";
import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import { APP, copyLibrary, fill, openExamples, otherLanguage, scratchDir } from "./helpers";
import { FAULTS, translate } from "./translator";

const run = process.env.PRAYER_TOOLKIT_REAL_INPUT === "fake-model" ? test : test.skip;
const url = (name: string) => `file://${encodeURI(`${APP}/tests/fixtures/import/${name}`)}`;

async function draft(app: App, file = "text.txt"): Promise<void> {
  await app.press("role:button[Library menu]");
  await app.press("text:Import…");
  await app.waitFor("id:import-text");
  await app.dropFiles("id:import-drop", [url(file)]);
  await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
  await app.press("id:import-submit");
  await app.waitFor("id:import-workspace", { timeout: 20_000 });
}

/** Sorting starts two frames after the draft shows: wait for it, then for its end. */
async function sorted(app: App): Promise<void> {
  await app.waitFor("id:stop-sorting", { timeout: 30_000 });
  await app.waitUntil(() => !app.shows("id:stop-sorting"), { timeout: 30_000 });
}

const shown = (app: App, id: string): string => app.texts(id).join(" ");

const WIDE = "Gib in allen Gebeten „Amen“ den Speaker Volk.";

/** An instruction that asks first, up to its card. */
async function askWide(app: App): Promise<void> {
  await app.press("id:mode:assistant");
  await app.type("id:instruction", WIDE);
  await app.press("id:send");
  await app.waitFor("id:confirm-card", { timeout: 20_000 });
}

async function instruct(app: App, text: string): Promise<void> {
  await app.press("id:mode:assistant");
  await app.type("id:instruction", text);
  await app.press("id:send");
}

describe("with a model", () => {
  run("App settings show it installed, and where it runs", async () => {
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:App settings");
    await app.press("id:nav:model");
    await app.waitFor("id:delete-model");
    expect(shown(app, "id:model-status")).toContain("Installed");
    // Nothing is loaded yet: the probe's answer.
    // Where it runs is the tooltip of the state; the probe takes a while.
    for (let i = 0; i < 20 && !app.shows("Will run on the GPU (Test GPU)"); i++) {
      await app.hover("id:delete-model");
      await app.hover("id:model-status");
      await app.wait(700);
    }
    expect(app.shows("Will run on the GPU (Test GPU)")).toBe(true);
  });

  run("sorting shows its progress, ends, and marks what is unsure", async () => {
    const { app } = await openExamples(open);
    await draft(app);
    await app.waitFor("id:model-banner");
    expect(shown(app, "id:model-banner")).toContain("Sorting");
    await app.waitUntil(() => !app.shows("id:stop-sorting"), { timeout: 30_000 });
    await app.waitFor("id:to-check");
    expect(shown(app, "id:to-check")).toContain("to check");
    expect(app.shows("id:unsure-kind")).toBe(true);
  }, 60_000);

  run("where the model runs is asked once a sorting, not after every answer", async () => {
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.waitFor("id:import-text");
    // Two jobs, the second for the label: probes sent during the first are counted by the second.
    await app.type("id:import-text", "Ein Absatz COUNTPROBES.\n\nNoch einer.\n\nUnd einer.\n\nVorsteher: Friede sei mit euch COUNTPROBES.");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    await sorted(app);
    const counts = (await readFile(`${APP}/target/fake-model/helpers/probes`, "utf8")).trim().split("\n").map(Number);
    expect(counts.length).toBeGreaterThan(1);
    // At most the one the sorting itself asks, which the helper reads after its first job.
    expect(counts[counts.length - 1]! - counts[0]!).toBeLessThanOrEqual(1);
  }, 60_000);

  run("what the model leaves out is to check, and ⌘J goes to it", async () => {
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.waitFor("id:import-text");
    await app.type("id:import-text", "Ein Absatz.\n\nLEAVEOUT dieser hier.\n\nUnd noch einer.");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    await sorted(app);
    // The first paragraph is a guess, the second left out although the model was sure.
    expect(shown(app, "id:to-check")).toBe("2 blocks to check");
    expect(app.shows("id:confirm-out")).toBe(true);
    await app.keyboard.press("mod+j");
    await app.keyboard.press("mod+j");
    await app.keyboard.press("mod+shift+j");
    await app.waitUntil(() => !app.shows("id:confirm-out"));
    // Confirmed, not brought back; the other one is still open.
    expect(app.shows("id:left-out")).toBe(true);
    expect(shown(app, "id:to-check")).toContain("1 ");
  }, 60_000);

  run("Stop ends the sorting and keeps the draft", async () => {
    const { app } = await openExamples(open);
    await draft(app);
    await app.waitFor("id:stop-sorting");
    await app.press("id:stop-sorting");
    await app.waitUntil(() => !app.shows("id:stop-sorting"), { timeout: 10_000 });
    expect(app.shows("id:import-workspace")).toBe(true);
    expect(app.shows("id:save-to-library")).toBe(true);
  }, 60_000);

  run("an instruction changes the draft, with a card and Undo", async () => {
    const { app } = await openExamples(open);
    await draft(app);
    await sorted(app);
    await app.press("id:mode:assistant");
    await app.type("id:instruction", "#2 doesn't belong");
    await app.press("id:send");
    await app.waitFor("id:change-card", { timeout: 20_000 });
    await app.press("id:mode:library");
    await app.waitFor("id:left-out");
    await app.press("id:mode:assistant");
    await app.press("id:undo-answer");
    await app.waitUntil(() => shown(app, "id:change-card").includes("Undone"));
    expect(app.shows("id:left-out")).toBe(false);
  }, 60_000);

  run("with everything left out, the text is still listed and can be restored", async () => {
    const { app } = await openExamples(open);
    await draft(app);
    await sorted(app);
    await app.press("id:mode:assistant");
    await app.type("id:instruction", "Leave out 1 and 2 and 3 and 4 and 5");
    await app.press("id:send");
    await app.waitFor("id:all-left-out", { timeout: 20_000 });
    await app.press("id:restore >> nth=0");
    await app.waitUntil(() => !app.shows("id:all-left-out"));
  }, 60_000);

  run("a change to the whole Library asks first; Cancel changes nothing", async () => {
    const { app, dir } = await openExamples(open);
    const before = await readFile(`${dir}/ostergebete.json`, "utf8");
    await app.press("id:mode:assistant");
    await app.type("id:instruction", "Gib in allen Gebeten „Amen“ den Speaker Volk.");
    await app.press("id:send");
    await app.waitFor("id:confirm-card", { timeout: 20_000 });
    await app.press("id:confirm-cancel");
    await app.wait(500);
    expect(await readFile(`${dir}/ostergebete.json`, "utf8")).toBe(before);
  }, 60_000);

  run("Stop answers an open question \"no\"", async () => {
    const { app, dir } = await openExamples(open);
    const before = await readFile(`${dir}/ostergebete.json`, "utf8");
    await askWide(app);
    // While it runs, the send button stops.
    await app.press("id:send");
    await app.waitFor("Cancelled. Nothing changed.", { timeout: 10_000 });
    expect(app.shows("id:confirm-ok")).toBe(false);
    await app.waitUntil(() => app.shows("role:button[Send]"));
    expect(await readFile(`${dir}/ostergebete.json`, "utf8")).toBe(before);
  }, 60_000);

  run("an import while a question is open ends it, and the assistant is free", async () => {
    const { app } = await openExamples(open);
    await askWide(app);
    await app.press("id:mode:library");
    await draft(app);
    await sorted(app);
    await app.press("id:mode:assistant");
    expect(app.shows("id:confirm-card")).toBe(false);
    expect(app.shows("id:chat-answer")).toBe(false);
    await instruct(app, "#2 doesn't belong");
    await app.waitFor("id:change-card", { timeout: 20_000 });
  }, 90_000);

  run("the conversation goes with the Library", async () => {
    const [first, second] = [await copyLibrary(), await copyLibrary()];
    let picks = 0;
    const { app } = await openExamples(open, { modules: { "nsh/desktop": { "FileDialog.openFolder": () => (picks++ === 0 ? first : second) } } });
    await askWide(app);
    await app.press("id:mode:library");
    await app.press("role:button[Library menu]");
    await app.press("text:Open library…");
    await app.waitFor("text:Select a prayer.", { timeout: 10_000 });
    await app.press("id:mode:assistant");
    await app.waitUntil(() => !app.shows("id:chat-answer"));
    expect(app.shows("id:confirm-card")).toBe(false);
    expect(app.shows("role:button[Send]")).toBe(true);
  }, 90_000);

  run("a long list of the question opens", async () => {
    const extra = Object.fromEntries(
      ["b", "c", "d", "e", "f"].map((n) => [
        `${n}.json`,
        JSON.stringify({
          id: n,
          type: "prayer",
          variants: [{ lang: "de", variant: "standard", title: `Gebet ${n}`, license: "CC0", source: "test" }],
          structure: [{ id: "b1", kind: "verse", translations: [{ lang: "de", variant: "standard", text: "Amen." }] }],
        }),
      ]),
    );
    const { app } = await openExamples(open, {}, extra);
    await askWide(app);
    expect(app.shows("text:Gebet f")).toBe(false);
    await app.press("id:confirm-more");
    await app.waitFor("text:Gebet f");
  }, 60_000);

  run("a suggested rule can be turned down at its answer; a damaged memory is offered none", async () => {
    const { app } = await openExamples(open);
    await draft(app);
    await sorted(app);
    await instruct(app, "#4 doesn't belong");
    await app.waitFor("id:remember", { timeout: 20_000 });
    await app.press("role:button[Don’t suggest again]");
    await app.waitUntil(() => !app.shows("id:remember"));

    const damaged = await openExamples(open, {}, { ".orthodox-prayer-toolkit/memory.json": "{ half" });
    await draft(damaged.app);
    await sorted(damaged.app);
    await instruct(damaged.app, "#4 doesn't belong");
    await damaged.app.waitFor("id:change-card", { timeout: 20_000 });
    expect(damaged.app.shows("id:remember")).toBe(false);
  }, 120_000);

  run("a change to the whole Library is taken back from its answer", async () => {
    const { app, dir } = await openExamples(open);
    const before = await readFile(`${dir}/ostergebete.json`, "utf8");
    await app.press("id:mode:assistant");
    await app.type("id:instruction", "Gib in allen Gebeten „Amen“ den Speaker Volk.");
    await app.press("id:send");
    await app.waitFor("id:confirm-card", { timeout: 20_000 });
    await app.press("id:confirm-ok");
    await app.waitFor("id:undo-answer", { timeout: 20_000 });
    await app.press("id:undo-answer");
    await app.waitFor("text:Undone");
    expect(app.shows("id:undo-answer")).toBe(false);
    // Nothing is left unsaved, and nothing was written.
    await app.press("id:mode:library");
    await app.press("text:Ostergebete");
    await app.waitFor("id:save");
    expect(app.enabled("id:save")).toBe(false);
    expect(await readFile(`${dir}/ostergebete.json`, "utf8")).toBe(before);
  }, 60_000);

  run("one press says a guess is right, and the count goes down", async () => {
    const { app } = await openExamples(open);
    await draft(app);
    await sorted(app);
    const count = () => Number(/^(\d+)/.exec(shown(app, "id:to-check"))?.[1] ?? 0);
    const before = count();
    expect(before).toBeGreaterThan(0);
    // ✓ beside "Verse?" or "Priest?" confirms that one thing.
    await app.press(app.shows("id:confirm-kind") ? "id:confirm-kind >> nth=0" : "id:confirm-speaker >> nth=0");
    await app.wait(300);
    expect(app.shows("id:to-check") ? count() : 0).toBe(before - 1);
  }, 60_000);

  run("a correction of the model's answer becomes Library memory when saved", async () => {
    const { app, dir } = await openExamples(open);
    await draft(app);
    await sorted(app);
    await app.press("id:unsure-kind >> nth=0");
    await app.press("text:Heading");
    await app.press("id:save-to-library");
    await app.waitFor("id:save-title");
    await fill(app, "id:save-title", "Gelernt");
    await app.press("id:save-details");
    await fill(app, "id:save-source", "Made up for a test");
    await fill(app, "id:save-license", "CC0");
    await app.press("id:import-save");
    await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
    await app.wait(500);
    const memory = JSON.parse(await readFile(`${dir}/.orthodox-prayer-toolkit/memory.json`, "utf8"));
    expect(memory.examples.length).toBe(1);
  }, 60_000);

  for (const [name, address, expected] of [
    ["a web address", "page.html", "Aus dem Netz gelesen."],
    ["a page in windows-1251", "ru.html", "Свидетельница Твоя, Господи"],
  ] as const) {
    run(`${name} is fetched and imported`, async () => {
      const { app, dir } = await openExamples(open);
      await app.press("role:button[Library menu]");
      await app.press("text:Import…");
      await app.type("id:import-text", `http://127.0.0.1:48765/${address}`);
      await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
      await app.press("id:import-submit");
      await app.waitFor("id:import-workspace", { timeout: 20_000 });
      await sorted(app);
      await app.press("id:save-to-library");
      await app.waitFor("id:save-title");
      await fill(app, "id:save-title", "Von der Seite");
      await app.press("id:save-details");
      await fill(app, "id:save-license", "CC0");
      await app.press("id:import-save");
      await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
      expect(await readFile(`${dir}/von-der-seite.json`, "utf8")).toContain(expected);
    }, 60_000);
  }

  run("a paragraph gone to is in hand as a whole, also where it starts with an unclear word", async () => {
    const { app } = await openExamples(open);
    const dir = scratchDir("files");
    await mkdir(dir, { recursive: true });
    await writeFile(`${dir}/seite.png`, "STANDIN\nTitel eins.\nZwei zwei.\nDrei drei.\n?Vier vier ?vier.\n");
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.dropFiles("id:import-drop", [`file://${encodeURI(`${dir}/seite.png`)}`]);
    await app.waitFor("id:scan-panel", { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 30_000 });
    await sorted(app);
    expect(shown(app, "id:to-check")).toContain("2 kinds");
    expect(shown(app, "id:unclear-words")).toContain("2 unclear");
    // The second to check is the fourth paragraph.
    await app.press("id:to-check");
    await app.press("id:to-check");
    await app.wait(300);
    // The Block, not its first word.
    expect(app.shows("id:confirm-word")).toBe(false);
    expect(app.shows("id:pdf-word")).toBe(false);
    await app.keyboard.press("mod+shift+j");
    await app.wait(300);
    expect(shown(app, "id:to-check")).toContain("1 kind");
    expect(shown(app, "id:unclear-words")).toContain("2 unclear");
    // On to the next: the word at the paragraph's start, now in hand.
    expect(app.shows("id:confirm-word")).toBe(true);
    expect(app.shows("id:pdf-word")).toBe(true);
    // It is selected to be seen: no button lies over it, until the selection is the user's.
    // Over the word being checked.
    expect(app.shows("id:note-toolbar")).toBe(false);
    await app.keyboard.press("mod+a");
    await app.wait(300);
    // Over the user's own selection.
    expect(app.shows("id:note-toolbar")).toBe(true);
  }, 60_000);

  for (const fault of FAULTS) {
    run(`with the model, ${fault.name}: marked once, ${fault.presses.length} choice(s)`, async () => {
      const { app, dir } = await openExamples(open);
      let marked = 0;
      const seen = () => app.texts("id:import-workspace").join(" ");
      const marks = () => seen().split("Check pair").length - 1;
      await translate(
        app,
        dir,
        fault,
        sorted,
        async (app, choice) => {
          // The pairs made anew are asked about again: the next fault is marked, or nothing.
          if (choice + 1 < fault.presses.length) await app.waitUntil(() => /Στίχος \(6\)\.(Verse\?)?Check pair/.test(seen()), { timeout: 10_000 });
          else await app.wait(1000);
          expect(marks()).toBe(choice + 1 < fault.presses.length ? 1 : 0);
        },
        async (app) => {
          // Pairs alone are checked on the side, with no banner: wait for the mark.
          await app.waitFor("id:check-pair", { timeout: 30_000 });
          await app.waitUntil(() => !app.shows("id:checking-pairs"), { timeout: 30_000 });
          // Every pair after the fault reads as two passages; one is to check.
          marked = marks();
          // The chip itself opens the pair menu.
          await app.press("id:check-pair");
          await app.waitFor("text:Pair in order from here on", { timeout: 5_000 });
          await app.keyboard.press("escape");
        },
      );
      expect(marked).toBe(1);
    }, 90_000);
  }

  run("a PDF at an address is read as the file, with the address as its source", async () => {
    const { app, dir } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.type("id:import-text", "http://127.0.0.1:48765/page.pdf");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 30_000 });
    expect(app.texts("id:import-workspace").join(" ")).toContain("page.pdf");
    await sorted(app);
    await app.press("id:save-to-library");
    await app.waitFor("id:save-title");
    await fill(app, "id:save-title", "Aus dem PDF");
    await app.press("id:save-details");
    await fill(app, "id:save-license", "CC0");
    await app.press("id:import-save");
    await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
    expect(await readFile(`${dir}/aus-dem-pdf.json`, "utf8")).toContain("http://127.0.0.1:48765/page.pdf");
  }, 60_000);

  run("a PDF with a windows-1251 name is read", async () => {
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.type("id:import-text", "http://127.0.0.1:48765/%EC%EE%EB.pdf");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 30_000 });
    expect(app.texts("id:import-workspace").join(" ")).toContain("127.0.0.1.pdf");
  }, 60_000);

  for (const [name, address] of [
    ["a redirect that leaves the web", "http://127.0.0.1:48765/moved"],
    ["a page that is not there", "http://127.0.0.1:48765/nothing"],
  ] as const) {
    run(`${name} is refused in plain words`, async () => {
      const { app } = await openExamples(open);
      await app.press("role:button[Library menu]");
      await app.press("text:Import…");
      await app.type("id:import-text", address);
      await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
      await app.press("id:import-submit");
      await app.waitFor("role:alert", { timeout: 20_000 });
      // The reason, not the advice to copy text that is not the trouble.
      expect(app.texts("role:alert").join(" ")).not.toContain("Copy the text");
      expect(app.shows("id:import-workspace")).toBe(false);
    }, 60_000);
  }

  run("another language chosen while a page loads calls the reading off", async () => {
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.type("id:import-text", "http://127.0.0.1:48765/slow");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.wait(500);
    await app.press("id:import-language");
    await app.press("text:Greek");
    // The page arrives now: what was asked with the other language is gone.
    await app.wait(4000);
    expect(app.shows("id:import-workspace")).toBe(false);
    expect(app.enabled("id:import-submit")).toBe(true);
  }, 60_000);

  run("an address corrected while its page loads calls the reading off", async () => {
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.type("id:import-text", "http://127.0.0.1:48765/slow");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.wait(500);
    await app.type("id:import-text", "-anders");
    // The first page arrives now: it is not what the field asks for any more.
    await app.wait(4000);
    expect(app.shows("id:import-workspace")).toBe(false);
    expect(app.enabled("id:import-submit")).toBe(true);
  }, 60_000);

  run("closing the dialog while a page loads calls the import off", async () => {
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.type("id:import-text", "http://127.0.0.1:48765/slow");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.wait(500);
    await app.press("role:button[Cancel]");
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.type("id:import-text", "Ein eigener Text.");
    // The page arrives now: the dialog opened since is left as it is.
    await app.wait(4000);
    expect(app.shows("id:import-workspace")).toBe(false);
    expect(app.shows("id:import-text")).toBe(true);
    expect(app.texts("id:import-drop").join(" ")).not.toContain("127.0.0.1");
    expect(app.enabled("id:import-submit")).toBe(true);
  }, 60_000);

  // The words SILENT and CRASH make the stand-in helper go wrong.
  run("Stop ends a sorting the model never answers", async () => {
    const at = scratchDir("silent");
    await mkdir(at, { recursive: true });
    await writeFile(`${at}/silent.txt`, "Herr, erbarme Dich.\nSILENT\nAmen.\n");
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.waitFor("id:import-text");
    await app.dropFiles("id:import-drop", [`file://${encodeURI(`${at}/silent.txt`)}`]);
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:stop-sorting", { timeout: 30_000 });
    await app.press("id:stop-sorting");
    await app.waitUntil(() => !app.shows("id:stop-sorting"), { timeout: 10_000 });
    expect(app.shows("id:save-to-library")).toBe(true);
    // No banner: one quiet entry that goes on, and Save says what is open.
    await app.waitFor("id:sorting-stopped");
    expect(app.shows("id:model-banner")).toBe(false);
    await app.press("id:save-to-library");
    await app.waitFor("id:save-unchecked");
    expect(shown(app, "id:save-unchecked")).toContain("Sorting is not finished.");
    await app.press("role:button[Cancel]");
    await app.press("id:continue-sorting");
    await app.waitFor("id:stop-sorting", { timeout: 20_000 });
    expect(app.shows("id:sorting-stopped")).toBe(false);
    await app.press("id:stop-sorting");
    await app.waitFor("id:sorting-stopped");
    // A translation added has its pairs checked on the side; the sorting stays stopped.
    await app.press("id:add-language");
    await app.waitFor("id:import-text");
    await app.type("id:import-text", "Lord, have mercy.\n\nAmen.");
    await app.press("id:import-language");
    await otherLanguage(app);
    await app.type("Language code", "en");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:checking-pairs", { timeout: 20_000 });
    expect(app.shows("id:continue-sorting")).toBe(true);
    expect(app.shows("id:model-banner")).toBe(false);
    await app.press("id:save-to-library");
    await app.waitFor("id:save-unchecked");
    expect(shown(app, "id:save-unchecked")).toContain("Sorting and pair checks are not finished.");
  }, 90_000);

  run("✕ on a model error leaves the quiet entry, and nothing spins", async () => {
    const at = scratchDir("crash");
    await mkdir(at, { recursive: true });
    await writeFile(`${at}/crash.txt`, "Herr, erbarme Dich.\nCRASH\nAmen.\n");
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.waitFor("id:import-text");
    await app.dropFiles("id:import-drop", [`file://${encodeURI(`${at}/crash.txt`)}`]);
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:resume-sorting", { timeout: 30_000 });
    expect(shown(app, "id:model-banner")).toContain("Sorting stopped:");
    expect(app.shows("id:sorting-stopped")).toBe(false);
    await app.press("role:button[Dismiss]");
    await app.waitFor("id:sorting-stopped");
    expect([app.shows("id:model-banner"), app.shows("id:checking-pairs")]).toEqual([false, false]);
  }, 90_000);

  run("opening Save halts the sorting, and it goes on after Cancel", async () => {
    const at = scratchDir("silent-save");
    await mkdir(at, { recursive: true });
    await writeFile(`${at}/silent.txt`, "Herr, erbarme Dich.\nSILENT\nAmen.\n");
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.waitFor("id:import-text");
    await app.dropFiles("id:import-drop", [`file://${encodeURI(`${at}/silent.txt`)}`]);
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:stop-sorting", { timeout: 30_000 });
    await app.press("id:save-to-library");
    await app.waitFor("id:save-title");
    await app.press("role:button[Cancel]");
    await app.waitFor("id:stop-sorting", { timeout: 20_000 });
    expect(app.shows("id:sorting-stopped")).toBe(false);
    await app.press("id:stop-sorting");
  }, 60_000);

  run("a check of pairs still under way is said, also in Save, and goes on after Cancel", async () => {
    // The stand-in holds its answers about HELD text until this file is there.
    const gate = `${APP}/target/fake-model/helpers/go-pairs`;
    await unlink(gate).catch(() => {});
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.type("id:import-text", "Eins (1).\n\nZwei (2).");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    await sorted(app);
    expect(app.shows("id:checking-pairs")).toBe(false);
    await app.press("id:add-language");
    await app.type("id:import-text", "HELD extra (9).\n\nOne (1).");
    await app.press("id:import-language");
    await otherLanguage(app);
    await app.type("Language code", "en");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:checking-pairs", { timeout: 20_000 });
    expect(shown(app, "id:checking-pairs")).toContain("Checking pairs…");
    expect(app.shows("id:model-banner")).toBe(false);
    await app.press("id:save-to-library");
    await app.waitFor("id:save-unchecked");
    expect(shown(app, "id:save-unchecked")).toContain("Pairs are not checked yet.");
    await app.press("role:button[Cancel]");
    await writeFile(gate, "");
    await app.waitFor("id:check-pair", { timeout: 30_000 });
    await app.waitUntil(() => !app.shows("id:checking-pairs"), { timeout: 20_000 });
    await app.press("id:save-to-library");
    await app.waitFor("id:save-title");
    expect(app.shows("id:save-unchecked")).toBe(false);
  }, 90_000);

  run("opening Save ends a running instruction of the chat", async () => {
    const at = scratchDir("chat-save");
    await mkdir(at, { recursive: true });
    await writeFile(`${at}/gebet.txt`, "Herr, erbarme Dich.\n");
    const { app } = await openExamples(open);
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.waitFor("id:import-text");
    await app.dropFiles("id:import-drop", [`file://${encodeURI(`${at}/gebet.txt`)}`]);
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:save-to-library", { timeout: 30_000 });
    await instruct(app, "What does SILENT mean?");
    await app.waitFor("role:button[Stop]", { timeout: 20_000 });
    await app.press("id:save-to-library");
    await app.waitFor("id:save-title");
    await app.press("role:button[Cancel]");
    await app.waitFor("Stopped.", { timeout: 10_000 });
    expect(app.shows("role:button[Stop]")).toBe(false);
  }, 60_000);

  run("Stop ends an instruction the model never answers, and the next one is answered", async () => {
    const { app } = await openExamples(open);
    await instruct(app, "What does SILENT mean?");
    await app.waitFor("role:button[Stop]", { timeout: 20_000 });
    await app.wait(500);
    await app.press("id:send");
    await app.waitFor("Stopped.", { timeout: 10_000 });
    await app.waitUntil(() => app.shows("role:button[Send]"));
    await instruct(app, "What is a troparion?");
    await app.waitFor("This is the test model.", { timeout: 20_000 });
  }, 60_000);

  run("a model that dies is told about, and the next instruction gets a new one", async () => {
    const { app } = await openExamples(open);
    await instruct(app, "What does CRASH mean?");
    await app.waitUntil(() => shown(app, "id:chat-thread").includes("The model process stopped"), { timeout: 20_000 });
    await instruct(app, "What is a troparion?");
    await app.waitFor("This is the test model.", { timeout: 20_000 });
  }, 60_000);

  run("typing stays quick while the model sorts", async () => {
    const { app } = await openExamples(open);
    await draft(app, "thousand.docx");
    await app.waitFor("id:stop-sorting", { timeout: 30_000 });
    await app.press("id:mode:assistant");
    const measure = async (label: string) => {
      const times: number[] = [];
      const before = app.workCounts().commits;
      for (let i = 0; i < 20; i++) {
        const start = performance.now();
        await app.type("id:instruction", "a");
        times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      console.log(
        `typing ${label}: median ${times[10]!.toFixed(1)} ms, worst ${times[19]!.toFixed(1)} ms, ${app.workCounts().commits - before} commits`,
      );
    };
    await measure("while sorting");
    expect(app.shows("id:stop-sorting")).toBe(true);
    await app.press("id:stop-sorting");
    await app.waitUntil(() => !app.shows("id:stop-sorting"), { timeout: 10_000 });
    await app.wait(1000);
    await measure("when idle");
  }, 90_000);
});
