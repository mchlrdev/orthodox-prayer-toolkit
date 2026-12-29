/**
 * Pictures of the import, light and dark, into .nsh/shots (22-…). A stand-in
 * answers for the model; the scan downloads the German language pack:
 *   MODEL_TEST=tests/shots-import.test.tsx sh tests/model.sh --target macos --headless
 */
import { open, test, type App } from "nsh/test";
import { mkdir, unlink, writeFile } from "fs/promises";
import { APP, copyLibrary, scratchDir } from "./helpers";

const run = process.env.PRAYER_TOOLKIT_REAL_INPUT === "fake-model" ? test : test.skip;
type Theme = "light" | "dark";
const file = (path: string) => `file://${encodeURI(path)}`;
const fixture = (name: string) => file(`${APP}/tests/fixtures/import/${name}`);
const SCAN = file(`${APP}/../../packages/app/tests/fixtures/scans/troparion-tilted.jpg`);

async function start(theme: Theme): Promise<App> {
  const dir = await copyLibrary();
  const app = await open("../App.tsx", {
    width: 1280,
    height: 840,
    colorScheme: theme,
    storage: {
      "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }),
      "orthodox-prayer-toolkit.appearance-prefs": JSON.stringify({ colorScheme: theme }),
      "orthodox-prayer-toolkit.recent-libraries": JSON.stringify([{ path: dir, lastOpened: 1 }]),
      "orthodox-prayer-toolkit.trusted-libraries": JSON.stringify([dir]),
    },
  });
  await app.wait(400);
  await app.press("text:examples");
  await app.waitFor("text:Select a prayer.", { timeout: 10_000 });
  return app;
}

const importDialog = async (app: App) => {
  await app.press("role:button[Library menu]");
  await app.press("text:Import…");
  await app.waitFor("id:import-text");
};

for (const theme of ["light", "dark"] as const) {
  const shot = async (app: App, name: string) => {
    await app.wait(500);
    await app.screenshot(`${APP}/.nsh/shots/22-${name}-${theme}.png`);
  };

  run(`text, draft, chat, save (${theme})`, async () => {
    const app = await start(theme);
    await importDialog(app);
    await shot(app, "import-dialog");
    await app.dropFiles("id:import-drop", [fixture("text.txt")]);
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await shot(app, "import-dialog-file");
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    await app.waitFor("id:to-check", { timeout: 30_000 });
    await shot(app, "import-draft");
    await app.press("id:unsure-kind >> nth=0");
    await shot(app, "import-kind-menu");
    await app.keyboard.press("escape");
    await app.press("id:mode:assistant");
    await shot(app, "assistant-empty");
    await app.type("id:instruction", "#2 doesn't belong");
    await app.press("id:send");
    await app.waitFor("id:change-card", { timeout: 20_000 });
    await shot(app, "assistant-change");
    await app.press("id:save-to-library");
    await app.waitFor("id:save-title");
    await shot(app, "import-save");
    await app.press("id:save-details");
    await shot(app, "import-save-details");
  }, 120_000);

  run(`what stopped, and another language (${theme})`, async () => {
    const app = await start(theme);
    await importDialog(app);
    await app.dropFiles("id:import-drop", [fixture("broken.docx")]);
    await app.waitFor("role:alert", { timeout: 20_000 });
    await shot(app, "import-dialog-error");
    const dir = scratchDir("shot-silent");
    await mkdir(dir, { recursive: true });
    await writeFile(`${dir}/gebet.txt`, "Herr, erbarme Dich.\nSILENT\nAmen.\n");
    await app.dropFiles("id:import-drop", [file(`${dir}/gebet.txt`)]);
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:stop-sorting", { timeout: 30_000 });
    await app.press("id:stop-sorting");
    await app.waitFor("id:sorting-stopped");
    await shot(app, "sorting-stopped");
    await app.press("id:save-to-library");
    await app.waitFor("id:save-unchecked");
    await shot(app, "save-unsorted");
    await app.press("role:button[Cancel]");
    await app.press("id:add-language");
    await app.waitFor("id:import-text");
    await app.type("id:import-text", "Lord, have mercy.\n\nAmen.\n\nGlory be.");
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    await app.wait(1500);
    await shot(app, "pairs");
    await app.press("id:save-to-library");
    await app.waitFor("id:save-unchecked");
    await shot(app, "save-both");
  }, 90_000);

  run(`sorting, and an error (${theme})`, async () => {
    const app = await start(theme);
    const dir = scratchDir("shot-error");
    await mkdir(dir, { recursive: true });
    await writeFile(`${dir}/gebet.txt`, "Herr, erbarme Dich.\nHELD\nAmen.\n");
    const gate = `${APP}/target/fake-model/helpers/go`;
    await unlink(gate).catch(() => {});
    await importDialog(app);
    await app.dropFiles("id:import-drop", [file(`${dir}/gebet.txt`)]);
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:stop-sorting", { timeout: 30_000 });
    await shot(app, "sorting");
    await writeFile(`${dir}/crash.txt`, "Herr, erbarme Dich.\nCRASH\nAmen.\n");
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    // The draft that is open goes first.
    if (app.shows("text:Discard")) await app.press("id:confirm");
    await app.waitFor("id:import-text");
    await app.dropFiles("id:import-drop", [file(`${dir}/crash.txt`)]);
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:resume-sorting", { timeout: 30_000 });
    await shot(app, "sorting-error");
    await writeFile(gate, "");
  }, 90_000);

  run(`a shifted translation put right (${theme})`, async () => {
    const app = await start(theme);
    await importDialog(app);
    await app.type("id:import-text", "Herr, erbarme dich.\n\nEhre sei dem Vater.\n\nJetzt und immerdar.");
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    await app.press("id:add-language");
    await app.waitFor("id:import-text");
    await app.type("id:import-text", "A line of its own.\n\nLord, have mercy.\n\nGlory to the Father.\n\nNow and ever.");
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    await app.wait(1500);
    await app.press("role:button[Source 4: A line of its own.]");
    await shot(app, "pair-unpair");
    await app.press("id:paired-with");
    await shot(app, "pair-menu");
    await app.press("text:Pair in order from here on");
    await app.wait(400);
    await shot(app, "pair-in-order");
    await app.keyboard.press("escape");
    await app.keyboard.press("escape");
    await app.press("id:pair-with >> nth=0");
    await shot(app, "pair-with");
  }, 90_000);

  // The stand-in model reads lines with different numbers in brackets as two passages.
  run(`a pair to check (${theme})`, async () => {
    const app = await start(theme);
    await importDialog(app);
    await app.type("id:import-text", "Herr, erbarme dich (1).\n\nEhre sei dem Vater (2).\n\nJetzt und immerdar (3).");
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    await app.press("id:add-language");
    await app.waitFor("id:import-text");
    await app.type("id:import-text", "A line of its own (9).\n\nLord, have mercy (1).\n\nGlory to the Father (2).\n\nNow and ever (3).");
    await app.press("id:import-submit");
    await app.waitFor("id:check-pair", { timeout: 30_000 });
    await shot(app, "check-pair");
    await app.press("id:check-pair");
    await shot(app, "check-pair-menu");
  }, 90_000);

  // The stand-in holds its answers about HELD text until the gate file is there.
  run(`pairs being checked (${theme})`, async () => {
    const gate = `${APP}/target/fake-model/helpers/go`;
    await unlink(gate).catch(() => {});
    const app = await start(theme);
    await importDialog(app);
    await app.type("id:import-text", "Herr, erbarme dich (1).\n\nEhre sei dem Vater (2).\n\nJetzt und immerdar (3).");
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    await app.press("id:add-language");
    await app.waitFor("id:import-text");
    await app.type("id:import-text", "HELD line of its own (9).\n\nLord, have mercy (1).\n\nGlory to the Father (2).\n\nNow and ever (3).");
    await app.press("id:import-submit");
    await app.waitFor("id:checking-pairs", { timeout: 30_000 });
    await shot(app, "checking-pairs");
    await app.press("id:save-to-library");
    await app.waitFor("id:save-unchecked");
    await shot(app, "save-unchecked");
    await app.press("role:button[Cancel]");
    await writeFile(gate, "");
    await app.waitFor("id:check-pair", { timeout: 30_000 });
    await app.press("id:check-pair");
    await app.wait(300);
    await app.press("text:Pair in order from here on");
    await app.waitFor("text:No English");
    await shot(app, "pair-none");
  }, 90_000);

  run(`PDF (${theme})`, async () => {
    const app = await start(theme);
    await importDialog(app);
    await app.dropFiles("id:import-drop", [fixture("page.pdf")]);
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    await app.wait(1500);
    await shot(app, "import-pdf");
  }, 90_000);

  run(`scan (${theme})`, async () => {
    const app = await start(theme);
    await importDialog(app);
    await app.dropFiles("id:import-drop", [SCAN]);
    await app.waitFor("id:scan-panel", { timeout: 20_000 });
    await shot(app, "scan-panel");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 90_000 });
    await app.wait(1500);
    await shot(app, "scan-draft");
    await app.press("id:unclear-words");
    await app.waitFor("id:confirm-word");
    await shot(app, "unclear-word");
    for (let i = 0; i < 3; i++) await app.press("role:button[Zoom in]");
    await app.wait(1000);
    await shot(app, "scan-zoomed");
  }, 180_000);

  run(`settings (${theme})`, async () => {
    const app = await start(theme);
    await app.press("role:button[Library menu]");
    await app.press("text:App settings");
    for (const pane of ["model", "agent"]) {
      if (!app.shows(`id:nav:${pane}`)) continue;
      await app.press(`id:nav:${pane}`);
      await shot(app, `settings-${pane}`);
    }
    await app.press("role:button[Close]");
    await app.press("role:button[Library menu]");
    await app.press("text:Library settings");
    await app.press("id:nav:memory");
    await shot(app, "settings-memory");
  }, 90_000);
}
