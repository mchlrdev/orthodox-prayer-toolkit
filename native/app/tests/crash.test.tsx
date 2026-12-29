/**
 * A real crash: tests/recovery.sh runs the "type" half in the macOS host and
 * kills that app process (SIGKILL) while it types, then runs the "restore"
 * half, a new process, over the same data folder and Library. "again" comes
 * between them: restore, and be killed at once.
 *
 * "narrow" is a restore whose print layout cannot be put back: the text becomes
 * a draft and the layout waits in a copy of its own. The app is killed between
 * the write of that copy and the write of the draft's.
 */
import { expect, open, test, type App } from "nsh/test";
import { mkdir, readFile, readdir, writeFile } from "fs/promises";
import { APP, cells, copyLibrary, fill, onDisk, openPrayer, pressCell, prayerOnDisk } from "./helpers";

const [, half, what] = /^crash-(type|again|restore)-(prayer|import|narrow)$/.exec(process.env.PRAYER_TOOLKIT_REAL_INPUT ?? "") ?? [];
const WORK = `${APP}/target/recovery-test/crash-${what}`;
const FOLDER = `${WORK}/data/recovery`;
const ID = "ostergebete";
const SENTENCE = "Vor dem Absturz";
/** Typed without pause while the app is killed: every place in it is its own. */
const AFTER = Array.from({ length: 400 }, (_, i) => (i % 6 === 5 ? " " : "abcdefghijklmnopqrstuvwxyz"[(i * 7) % 26])).join("");

async function launch(dir: string): Promise<App> {
  const app = await open("../App.tsx", {
    width: 1280,
    height: 840,
    storage: {
      "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }),
      "orthodox-prayer-toolkit.recent-libraries": JSON.stringify([{ path: dir, lastOpened: 1 }]),
      "orthodox-prayer-toolkit.trusted-libraries": JSON.stringify([dir]),
    },
  });
  await app.press("text:examples");
  await app.waitFor("id:prayer:ostergebete", { timeout: 15_000 });
  return app;
}

const key = (app: App, c: string) => app.keyboard.press(c === " " ? "space" : c === c.toUpperCase() && /[A-Z]/.test(c) ? `shift+${c.toLowerCase()}` : c);

/**
 * Until the script has killed the app: then no question to it is answered any
 * more, and this run ends at once. An app that is never killed fails the run.
 */
async function untilKilled(app: App): Promise<void> {
  for (let i = 0; i < 480; i++) {
    try {
      await app.wait(250);
      app.shows("id:title");
    } catch {
      return;
    }
  }
  throw new Error("The script did not kill the app.");
}

/** The caret at the end of the first cell of the text on screen. */
async function intoText(app: App): Promise<void> {
  const first = cells(app)[0]!;
  await pressCell(app, first.id, first.width - 4, 20);
  await app.keyboard.press("mod+right");
}

/** The sentence, then without pause until the process is killed. */
async function typeUntilKilled(app: App): Promise<void> {
  for (const c of SENTENCE) await key(app, c);
  console.log("READY");
  for (let i = 0; i < AFTER.length; i++) {
    await key(app, AFTER[i]!);
    console.log(`TYPED ${Date.now()} ${i + 1}`);
    await new Promise((r) => setTimeout(r, 80));
  }
}

type Copy = { time: number; kind: string; data: Record<string, any> };
async function copies(): Promise<Copy[]> {
  const names = (await readdir(FOLDER)).filter((n) => n.endsWith(".json"));
  return Promise.all(names.map(async (n) => JSON.parse(await readFile(`${FOLDER}/${n}`, "utf8")) as Copy));
}

/** What the copy must hold: all typed until 10.5 s before the kill, and nothing else than was typed. */
async function typedBefore(text: string): Promise<void> {
  const killed = Number(await readFile(`${WORK}/kill.txt`, "utf8"));
  const typed = [...(await readFile(`${WORK}/type.log`, "utf8")).matchAll(/TYPED (\d+) (\d+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
  const most = typed.at(-1)![1];
  const at = text.indexOf(SENTENCE);
  expect(at >= 0).toBe(true);
  let kept = 0;
  while (kept < AFTER.length && text[at + SENTENCE.length + kept] === AFTER[kept]) kept++;
  const owed = typed.filter(([time]) => time < killed - 10_500).at(-1)?.[1] ?? 0;
  console.log(`KEPT ${kept} of ${most} typed without pause; owed ${owed}; lost at most ${((killed - typed[Math.max(0, kept - 1)]![0]) / 1000).toFixed(1)} s`);
  expect(kept >= owed && kept > 0 && kept <= most + 1).toBe(true);
}

const flat = (value: unknown): string =>
  typeof value === "string" ? value : Array.isArray(value) ? value.map((r) => (typeof r === "string" ? r : flat((r as { v?: unknown }).v ?? r))).join("") : "";

/** Every language of a Block, one after another. */
function textOfBlock(block: { translations: { text?: unknown; lines?: unknown[] }[] }): string {
  return block.translations.map((t) => (t.lines ? t.lines.map(flat).join("\n") : flat(t.text))).join("\n");
}

const typing = half === "type" ? test : test.skip;
typing(`type and be killed: ${what}`, async () => {
  const dir = await copyLibrary();
  await writeFile(`${WORK}/library.txt`, dir);
  const app = await launch(dir);
  if (what === "narrow") {
    await openPrayer(app, ID);
    await app.press("role:button[Prayer settings]");
    await app.type("label:Book", "x");
    await app.wait(700);
    await app.press("role:button[Close]");
    await app.press("role:button[Pages]");
    await app.waitFor("id:page:1");
    await app.press("role:button[Expand content sidebar]");
    await app.waitFor("id:print-pane");
    await fill(app, "label:Inside", "30");
    await app.wait(3000);
    console.log("READY");
    return untilKilled(app);
  }
  if (what === "prayer") {
    await openPrayer(app, ID);
    await app.press("role:button[Pages]");
    await app.waitFor("id:page:1");
    await app.press("role:button[Expand content sidebar]");
    await app.waitFor("id:print-pane");
    await fill(app, "label:Inside", "30");
    await app.press("role:button[Pages] >> nth=0");
    await app.waitFor("id:prayer-text");
    await app.wait(500);
  } else {
    await app.press("role:button[Library menu]");
    await app.press("text:Import…");
    await app.waitFor("id:import-text");
    await app.type("id:import-text", "PROBE\n\nHerr, erbarme dich.\n\nAmen.");
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
    await app.press("id:import-submit");
    await app.waitFor("id:import-workspace", { timeout: 20_000 });
    await app.wait(800);
  }
  await intoText(app);
  await typeUntilKilled(app);
}, 180_000);

const again = half === "again" ? test : test.skip;
again(`restore and be killed: ${what}`, async () => {
  const dir = (await readFile(`${WORK}/library.txt`, "utf8")).trim();
  const app = await launch(dir);
  await app.waitFor("id:restore", { timeout: 15_000 });
  // "narrow": the writer stops at the second write, so the press never returns.
  if (what === "narrow") console.log("READY");
  await app.press("id:restore");
  console.log("READY");
  await untilKilled(app);
}, 180_000);

const narrowed = half === "restore" && what === "narrow" ? test : test.skip;
narrowed("killed between the two writes: the text and the layout are both still there", async () => {
  const dir = (await readFile(`${WORK}/library.txt`, "utf8")).trim();
  const app = await launch(dir);
  await app.waitFor("id:restore", { timeout: 15_000 });
  // One row, whatever was written of it.
  expect(app.shows(`id:restore-row:${ID}.json`)).toBe(false);
  await app.press("id:restore");
  await app.waitFor("Print layout not restored", { timeout: 15_000 });
  await app.wait(800);
  await app.press("role:button[Prayer settings]");
  expect(String(app.value("label:Book")).endsWith("x")).toBe(true);
  await app.press("role:button[Close]");
  await app.press("id:save");
  await app.wait(1000);
  expect(String((await prayerOnDisk(dir, ID)).book).endsWith("x")).toBe(true);
  // The layout still waits, in a copy that has it.
  expect((await copies()).filter((c) => (c.data.layout as { file?: unknown } | null)?.file).length >= 1).toBe(true);
}, 120_000);

const restoring = half === "restore" && what !== "narrow" ? test : test.skip;
restoring(`start again, restore, save: ${what}`, async () => {
  const dir = (await readFile(`${WORK}/library.txt`, "utf8")).trim();
  // After the second kill the old copy, the new one, or both are there: one row.
  const [left, ...more] = (await copies()).sort((a, b) => b.time - a.time);
  console.log(`COPIES ${more.length + 1}`);
  expect(more.every((c) => JSON.stringify(c.data.prayer ?? c.data.draft) === JSON.stringify(left!.data.prayer ?? left!.data.draft))).toBe(true);
  const before = await onDisk(dir, `${ID}.json`);

  const app = await launch(dir);
  await app.waitFor("id:restore", { timeout: 15_000 });
  await app.press("id:restore");

  if (what === "prayer") {
    const recovered = left!.data.prayer as { structure: { translations: { text?: unknown; lines?: unknown[] }[] }[] };
    await app.waitFor("role:button[Prayer settings]", { timeout: 15_000 });
    await app.wait(500);
    expect(app.shows("id:disk-conflict")).toBe(false);
    expect(await onDisk(dir, `${ID}.json`)).toBe(before);
    await app.press("id:save");
    await app.wait(1000);
    const saved = await prayerOnDisk(dir, ID);
    // Text identical: the file holds what the copy held.
    expect(saved.structure).toEqual(recovered.structure);
    await typedBefore(textOfBlock(saved.structure[0]));
    expect(await onDisk(dir, `${ID}.layout.json`)).toContain("30");
  } else {
    await app.waitFor("id:import-workspace", { timeout: 15_000 });
    await app.wait(2600);
    const [now] = await copies();
    expect(now!.data.draft).toEqual(left!.data.draft);
    await app.press("id:save-to-library");
    await app.waitFor("id:save-title");
    await fill(app, "id:save-title", "Crash Probe");
    await app.press("id:save-details");
    await fill(app, "id:save-source", "Made up for a test");
    await fill(app, "id:save-license", "CC0");
    await app.press("id:import-save");
    await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
    const written = await prayerOnDisk(dir, "crash-probe");
    await typedBefore(written.structure.map(textOfBlock).join("\n"));
  }
  // Saved: nothing is left.
  await app.wait(300);
  expect((await readdir(FOLDER)).filter((n) => n.endsWith(".json"))).toEqual([]);
}, 120_000);
