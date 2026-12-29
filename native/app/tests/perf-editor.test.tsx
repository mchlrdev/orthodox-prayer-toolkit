/**
 * Times the text surface in a release build on lorem-300, two columns. Skipped
 * unless timing is on:
 *   PRAYER_EDITOR_TIMING=1 [PERF_PRAYER=…/lorem-1170.json] nsh test tests/perf-editor.test.tsx --release --target macos --headless -v > /tmp/perf.log 2>&1
 *   python3 tests/perf-summary.py /tmp/perf.log
 */
import { open, test, type App } from "nsh/test";
import { mkdir, readFile, writeFile } from "fs/promises";
import { APP, copyLibrary, EXAMPLES, frames } from "./helpers";

const mark = (name: string) => console.log(`MARK ${name} ${Date.now()}`);
const cells = (app: App) => frames(app).filter((f) => f.id.startsWith("cell:"));

const run = process.env.PRAYER_EDITOR_TIMING ? test : test.skip;

/** `PERF_PRAYER`: another fixture (scripts/perf-fixture.mjs writes larger ones). */
const file = process.env.PERF_PRAYER ?? `${APP}/../../packages/app/tests/fixtures/perf/lorem-300.json`;
const name = file.split("/").pop()!.replace(/\.json$/, "");

run(`perf ${name}`, async () => {
  const lorem = await readFile(file, "utf8");
  const id = (JSON.parse(lorem) as { id: string }).id;
  const dir = await copyLibrary({ [`${id}.json`]: lorem });
  const styles = ".orthodox-prayer-toolkit/styles.json";
  await mkdir(`${dir}/.orthodox-prayer-toolkit`, { recursive: true });
  await writeFile(`${dir}/${styles}`, await readFile(`${EXAMPLES}/${styles}`, "utf8"));
  // A release build ignores PRAYER_TOOLKIT_LIBRARY: open it as a recent one.
  const launched = Date.now();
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
  await app.waitFor(`text:${dir.split("/").pop()}`, { timeout: 30000 });
  console.log(`START ${Date.now() - launched}`);
  await app.wait(1000);
  await app.press(`text:${dir.split("/").pop()}`);
  await app.waitFor("text:Select a prayer.", { timeout: 15000 });
  await app.press(`id:prayer:${id}`);
  await app.waitFor("role:button[Prayer settings]", { timeout: 30000 });
  await app.wait(800);
  await app.press("id:add-column");
  await app.waitFor("text:English");
  await app.press("text:English");
  await app.wait(1500);
  await app.press("id:prayer:ostergebete");
  await app.wait(1200);
  mark("open");
  await app.press(`id:prayer:${id}`);
  await app.wait(2500);

  // Into the middle, then work in one Block there.
  const press = async () => {
    await app.press(`id:${cells(app).filter((c) => c.y > 250 && c.height > 40)[0]!.id}`);
    await app.wait(300);
  };
  await press();
  for (let i = 0; i < 40; i++) await app.keyboard.press("pagedown");
  await app.wait(300);
  await press();
  for (let i = 0; i < 5; i++) {
    mark("key");
    await app.keyboard.press("x");
    await app.wait(150);
    await app.keyboard.press("backspace");
    await app.wait(600);
  }
  const step = async (name: string, key: string) => {
    mark(name);
    await app.keyboard.press(key);
    await app.wait(700);
  };
  for (let i = 0; i < 5; i++) {
    await press();
    await step("enter", "enter");
    await step("undo-enter", "mod+z");
    await press();
    await app.keyboard.press("mod+left");
    await app.keyboard.press("mod+up");
    await app.wait(200);
    await step("join", "backspace");
    await step("undo-join", "mod+z");
  }
  // Typing through the recovery copies: the first whole one, then one of what changed.
  await press();
  for (let i = 0; i < 80; i++) {
    mark("key-copy");
    await app.keyboard.press(i % 2 ? "backspace" : "y");
    await app.wait(150);
  }
  await app.wait(3000);
  await press();
  mark("key-copy");
  await app.keyboard.press("z");
  await app.wait(3000);
  mark("scroll");
  for (let i = 0; i < 60; i++) await app.keyboard.press("pageup");
  mark("done");
}, 300000);
