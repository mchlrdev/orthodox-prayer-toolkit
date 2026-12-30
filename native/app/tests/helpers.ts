import type { App, LayoutTreeNode } from "nsh/test";
import { mkdir, readFile, readdir, writeFile } from "fs/promises";

/** The app's folder. */
export const APP = decodeURIComponent(new URL("..", import.meta.url).pathname).replace(/\/$/, "");
export const EXAMPLES = `${APP}/../../examples`;

/**
 * A folder name under target/test-libraries that no other test file takes.
 * Test files run in parallel, and nsh seeds `Math.random` from the clock: two
 * started in the same millisecond drew the same names, wrote one Library at once,
 * and macOS then fails such a write now and then ("No such file").
 */
export const scratchDir = (label: string): string => `${APP}/target/test-libraries/${label}-${crypto.randomUUID()}`;

/** A throwaway copy of the example Library; tests never touch a real one. */
export async function copyLibrary(extra: Record<string, string> = {}): Promise<string> {
  // Not under .nsh: another test file being bundled cleans that folder.
  const dir = `${scratchDir("lib")}/examples`;
  await mkdir(dir, { recursive: true });
  for (const name of await readdir(EXAMPLES)) {
    if (name.endsWith(".json")) await writeFile(`${dir}/${name}`, await readFile(`${EXAMPLES}/${name}`, "utf8"));
  }
  // The kind styles (text alignment among them) come with the Library.
  await mkdir(`${dir}/.orthodox-prayer-toolkit`, { recursive: true });
  const styles = ".orthodox-prayer-toolkit/styles.json";
  await writeFile(`${dir}/${styles}`, await readFile(`${EXAMPLES}/${styles}`, "utf8"));
  for (const [name, text] of Object.entries(extra)) await writeFile(`${dir}/${name}`, text);
  return dir;
}

/** Every view with a testID: "id x,y wxh", in tree order. */
export function frames(app: App): { id: string; x: number; y: number; width: number; height: number; hidden: boolean }[] {
  const out: ReturnType<typeof frames> = [];
  const walk = (node: LayoutTreeNode) => {
    if (node.testID) out.push({ id: node.testID, hidden: node.hidden, ...node.frame });
    node.children.forEach(walk);
  };
  app.layoutTree().forEach(walk);
  return out;
}

/** Start the app, dismiss What's new, open a fresh copy of the examples. */
export async function openExamples(
  open: (entry: string, options: object) => Promise<App>,
  options: Record<string, unknown> = {},
  extra: Record<string, string> = {},
): Promise<{ app: App; dir: string }> {
  const dir = await copyLibrary(extra);
  const { modules, ...rest } = options as { modules?: Record<string, object> };
  const app = await open("../App.tsx", {
    platform: "macos",
    width: 1280,
    height: 840,
    ...rest,
    // Extra stand-ins join the folder dialog's.
    modules: { ...modules, "nsh/desktop": { "FileDialog.openFolder": () => dir, ...modules?.["nsh/desktop"] } },
  });
  await app.press("role:button[Open library…]");
  await app.waitFor("text:Select a prayer.");
  return { app, dir };
}

/**
 * Until what is drawn has stopped moving: two looks in a row see every view at
 * the same place. In place of a fixed wait for a layout to settle before a
 * press that is aimed at it.
 */
export async function still(app: App): Promise<void> {
  let before = "";
  for (let i = 0; i < 100; i++) {
    const now = JSON.stringify(frames(app));
    if (now === before) return;
    before = now;
    await app.wait(60);
  }
}

/** The cells of the text surface, top to bottom. */
export const cells = (app: App) => frames(app).filter((f) => f.id.startsWith("cell:"));

/** A press on the text, placed inside the cell `id` (dx, dy from its corner). */
export async function pressCell(app: App, id: string, dx: number, dy: number): Promise<void> {
  const all = frames(app);
  const text = all.find((f) => f.id === "prayer-text")!;
  const cell = all.find((f) => f.id === id)!;
  await app.press("id:prayer-text", { position: { x: cell.x - text.x + dx, y: cell.y - text.y + dy } });
  await app.wait(100);
}

/** Presses what comes up a moment later (a submenu's item, a pane's button): `press` does not wait for it. */
export async function choose(app: App, selector: string): Promise<void> {
  await app.waitFor(selector);
  await app.press(selector);
}

/** What is in the throwaway Library, or null. */
export async function onDisk(dir: string, name: string): Promise<string | null> {
  return readFile(`${dir}/${name}`, "utf8").catch(() => null);
}

/** Whether the tests' throwaway Trash (scripts/locked.sh) holds `name` with this text. */
export async function inTrash(name: string, text: string): Promise<boolean> {
  const folder = `${APP}/target/test-trash`;
  const names = (await readdir(folder).catch(() => [] as string[])).filter((n) => n.endsWith(`-${name}`));
  return (await Promise.all(names.map((n) => readFile(`${folder}/${n}`, "utf8").catch(() => null)))).includes(text);
}

/** A damaged file no other test has: found again in the shared Trash. */
export const brokenText = (): string => `{ broken ${crypto.randomUUID()}`;

/** A print layout file only a newer app reads. */
export const NEWER_LAYOUT = JSON.stringify({ formatVersion: 99, editions: [] });

export const prayerOnDisk = async (dir: string, id: string) => JSON.parse((await onDisk(dir, `${id}.json`))!);

/** Open a Prayer of the list and wait for its editor. */
export async function openPrayer(app: App, id: string): Promise<void> {
  await app.press(`id:prayer:${id}`);
  await app.waitFor("role:button[Prayer settings]");
  await app.wait(100);
}

/** Replace what a field holds (`app.type` appends). */
export async function fill(app: App, selector: string, text: string): Promise<void> {
  await app.clear(selector);
  await app.type(selector, text);
}

/** Picks "Other language…" in an open language list. */
export async function otherLanguage(app: App): Promise<void> {
  await app.press("text:Other language…");
}

/** Settings with the Assistant turned on. */
export const ASSISTANT_ON = { "orthodox-prayer-toolkit.assistant": "true" };

/** Every file under `src/`, as a path relative to it. */
export async function sources(dir = ""): Promise<string[]> {
  const entries = await readdir(`${APP}/src/${dir}`, { withFileTypes: true });
  return (await Promise.all(entries.map((e) => (e.isDirectory() ? sources(`${dir}${e.name}/`) : [`${dir}${e.name}`])))).flat();
}

/** Settings of an app that knows the Library at `path`; What's new was seen. */
export const recentStorage = (path: string, colorScheme?: string): Record<string, string> => ({
  "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }),
  ...(colorScheme ? { "orthodox-prayer-toolkit.appearance-prefs": JSON.stringify({ colorScheme }) } : {}),
  "orthodox-prayer-toolkit.recent-libraries": JSON.stringify([{ path, lastOpened: 1 }]),
  "orthodox-prayer-toolkit.trusted-libraries": JSON.stringify([path]),
});

/** "Import…" in the Library menu. */
export async function chooseImport(app: App): Promise<void> {
  await app.press("role:button[Library menu]");
  await app.press("text:Import…");
}

/** Presses Import once it can be pressed. */
export async function submitImport(app: App): Promise<void> {
  await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
  await app.press("id:import-submit");
}
