/** Data safety in the app: quit with agent edits, settings that cannot be stored. */
import { describe, expect, open, test, type App } from "nsh/test";
import { copyLibrary, fill, onDisk, openExamples, openPrayer, prayerOnDisk } from "./helpers";

type Open = (entry: string, options: object) => Promise<App>;
const withAgent: Open = (_entry, options) => open("./safety-entry.tsx", options);
const agentEdits = (app: App) => app.keyboard.press("mod+shift+7");
const agentAsks = (app: App) => app.keyboard.press("mod+shift+8");

async function closeWindow(app: App): Promise<void> {
  await app.window("main").pressClose();
  await app.wait(200);
  expect(app.windowIds()).not.toContain("main");
}

describe("quit with the window closed", () => {
  test("nothing unsaved: quits at once", async () => {
    const { app } = await openExamples(open);
    await closeWindow(app);
    await app.quitRequest();
    expect(app.quit()).toBe(true);
  });

  test("an agent's unsaved edit opens the window and asks", async () => {
    const { app, dir } = await openExamples(withAgent);
    const before = await onDisk(dir, "ostergebete.json");
    await closeWindow(app);
    await agentEdits(app);
    await app.wait(300);
    await app.quitRequest();
    await app.waitFor("id:save-all", { timeout: 10_000 });
    expect(app.quit()).toBe(false);
    expect(await onDisk(dir, "ostergebete.json")).toBe(before);
    await app.press("id:save-all");
    await app.wait(600);
    expect(app.quit()).toBe(true);
    expect((await prayerOnDisk(dir, "ostergebete")).description).toBe("from the agent");
  });

  test("an open question of an agent keeps the app and is shown", async () => {
    const { app } = await openExamples(withAgent);
    await agentAsks(app);
    await app.waitFor("text:Delete this prayer?");
    await closeWindow(app);
    await app.quitRequest();
    await app.waitFor("text:Delete this prayer?", { timeout: 10_000 });
    await app.wait(200);
    expect(app.quit()).toBe(false);
  });

  test("another Library answers an open question of an agent \"no\"", async () => {
    const [first, second] = [await copyLibrary(), await copyLibrary()];
    let picks = 0;
    const { app } = await openExamples(withAgent, {
      modules: { "nsh/desktop": { "FileDialog.openFolder": () => (picks++ === 0 ? first : second) } },
    });
    await agentAsks(app);
    await app.waitFor("text:Delete this prayer?");
    await app.keyboard.press("mod+shift+5");
    await app.waitUntil(() => !app.shows("text:Delete this prayer?"), { timeout: 10_000 });
  });
});

describe("what an agent is told", () => {
  test("a change of the print layout alone is unsaved work", async () => {
    const { app } = await openExamples(withAgent);
    await openPrayer(app, "ostergebete");
    await app.press("role:button[Pages]");
    await app.waitFor("id:page:1");
    if (!app.shows("id:print-pane")) await app.press("role:button[Expand content sidebar]");
    await app.waitFor("id:print-pane");
    await fill(app, "label:Inside", "30");
    await app.wait(700);
    await app.press("id:print-pages", { position: { x: 6, y: 6 } });
    await app.keyboard.press("mod+shift+6");
    await app.waitUntil(() => app.storage()["agent-unsaved"] !== undefined);
    expect(app.storage()["agent-unsaved"]).toBe("[true,true]");
  });
});

describe("an agent's undo", () => {
  test("says that a layout change made on the pages came after, not that the history is gone", async () => {
    const { app } = await openExamples(withAgent);
    await openPrayer(app, "ostergebete");
    await agentEdits(app);
    await app.wait(300);
    await app.press("role:button[Pages]");
    await app.waitFor("id:page:1");
    if (!app.shows("id:print-pane")) await app.press("role:button[Expand content sidebar]");
    await app.waitFor("id:print-pane");
    await fill(app, "label:Inside", "30");
    await app.wait(300);
    await app.press("id:print-pages", { position: { x: 6, y: 6 } });
    await app.keyboard.press("mod+shift+9");
    await app.waitUntil(() => app.storage()["agent-undo"] !== undefined);
    expect(app.storage()["agent-undo"]).toBe("“ostergebete”: its print layout was changed on the pages since; nothing was changed");
    expect(app.value("label:Inside")).toBe("30 mm");
  });
});

describe("settings that cannot be stored", () => {
  test("switching Agent access says so", async () => {
    const { app } = await openExamples(open, {
      modules: {
        nsh: {
          "Storage.setItem": async (key: string) => {
            if (key === "orthodox-prayer-toolkit.agent-access") throw new Error("disk full");
          },
        },
      },
    });
    await app.keyboard.press("mod+,");
    await app.press("role:button[Agent access]");
    await app.press("id:agent-enabled");
    await app.waitFor("text:Not saved");
  });
});

test("App settings → About opens the licences the app ships", async () => {
  const { app } = await openExamples(open);
  await app.keyboard.press("mod+,");
  await app.press("role:button[About]");
  await app.press("id:licences");
  await app.waitFor("text:FONTS", { timeout: 10_000 });
});

test("an agent's question waits until no other dialog is open", async () => {
  const { app } = await openExamples(withAgent);
  await app.keyboard.press("mod+,");
  await app.waitFor("text:Color scheme");
  await agentAsks(app);
  await app.wait(500);
  expect(app.shows("Delete this prayer?")).toBe(false);
  await app.press("role:button[Close]");
  await app.waitFor("Delete this prayer?");
});

describe("an agent's import while the user works", () => {
  test("does not replace a draft that was changed while its source was read", async () => {
    const { app } = await openExamples(withAgent);
    await app.keyboard.press("mod+shift+4");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    await app.keyboard.press("mod+shift+4");
    await app.waitUntil(() => app.storage()["agent-import"] !== undefined, { timeout: 20_000 });
    expect(app.storage()["agent-import"]).toBe("The app changed while the source was read; nothing was imported");
    expect(app.texts("id:import-title").join(" ")).toContain("Meine Arbeit");
  });
});
