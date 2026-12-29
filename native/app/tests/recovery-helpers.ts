/**
 * What the recovery tests share. "A restart": the copies are given to an app
 * that does not run; the real kill is in crash.test.tsx.
 */
import { expect, open, type App } from "nsh/test";
import { readFile, readdir, rename } from "fs/promises";
import { APP, copyLibrary, onDisk, openPrayer } from "./helpers";

type Options = {
  entry?: string;
  /** The folder "Open library…" picks. */
  folder?: () => string;
  /** Paths the app asked to show in Finder. */
  shown?: string[];
  /** Kept in the app's storage, beside what every test sets. */
  storage?: Record<string, string>;
};

export const FOLDER = `${APP}/target/recovery-test/data/recovery`;
export const ID = "ostergebete";

export type Copy = { name: string; text: string; json: { root: string; kind: string; path: string; data: Record<string, any> } };

export async function copies(dir: string): Promise<Copy[]> {
  const out: Copy[] = [];
  for (const name of await readdir(FOLDER).catch(() => [] as string[])) {
    if (!name.endsWith(".json")) continue;
    const text = await readFile(`${FOLDER}/${name}`, "utf8").catch(() => null);
    if (text === null) continue;
    let json: Copy["json"];
    try {
      json = JSON.parse(text) as Copy["json"];
    } catch {
      continue;
    }
    if (json.root === dir) out.push({ name, text, json });
  }
  return out;
}

export async function until<T>(read: () => Promise<T>, holds: (value: T) => boolean, ms = 6000): Promise<T> {
  let value = await read();
  for (let waited = 0; waited < ms && !holds(value); waited += 100) {
    await new Promise((r) => setTimeout(r, 100));
    value = await read();
  }
  expect(holds(value)).toBe(true);
  return value;
}
export const oneCopy = (dir: string, holds: (c: Copy) => boolean = () => true) =>
  until(() => copies(dir), (list) => list.length === 1 && holds(list[0]!));
/** Gone "at once": well before the next write would come. */
export const noCopy = (dir: string) => until(() => copies(dir), (list) => list.length === 0, 700);

/** The copies of the Library become those of an app that stopped. */
let gone = 0;
export async function orphan(dir: string): Promise<void> {
  for (const copy of await copies(dir)) {
    await rename(`${FOLDER}/${copy.name}`, `${FOLDER}/gone${++gone}-${crypto.randomUUID()}~${copy.name.split("~")[1]}`);
  }
}

export async function start(dir: string, options: Options = {}): Promise<App> {
  const app = await open(options.entry ?? "../App.tsx", {
    platform: "macos",
    width: 1280,
    height: 840,
    storage: { "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: "9999.0.0" }), ...options.storage },
    modules: {
      "nsh/desktop": {
        "FileDialog.openFolder": options.folder ?? (() => dir),
        revealPath: (path: unknown) => void options.shown?.push(String(path)),
      },
    },
  });
  await app.press("role:button[Open library…]");
  await app.waitFor("text:examples");
  return app;
}

export async function book(app: App, text: string): Promise<void> {
  await app.press("role:button[Prayer settings]");
  await app.type("label:Book", text);
  await app.wait(600);
  await app.press("role:button[Close]");
}
export const bookShown = async (app: App): Promise<string | null | undefined> => {
  await app.press("role:button[Prayer settings]");
  const value = app.value("label:Book");
  await app.press("role:button[Close]");
  return value;
};

/** An app that changed `book` of a Prayer and then stopped. */
export async function crashed(text = "x"): Promise<{ dir: string; before: string; left: Copy }> {
  const dir = await copyLibrary();
  const app = await start(dir);
  await openPrayer(app, ID);
  const before = (await onDisk(dir, `${ID}.json`))!;
  await book(app, text);
  const [left] = await oneCopy(dir, (c) => String(c.json.data.prayer.book).endsWith(text));
  await orphan(dir);
  return { dir, before, left: left! };
}
