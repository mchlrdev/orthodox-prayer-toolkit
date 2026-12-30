/**
 * The real app for a test: one `nsh run --headless` under the nsh lock, on a
 * copy of the example Library. It has a home folder of its own, so it never
 * reads or writes the settings or data of an installed app. Its UI is driven
 * with `nsh test --attach`.
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = fileURLToPath(new URL("../../..", import.meta.url)).replace(/\/$/, "");
const APP = join(REPO, "native/app");
export const WORK = join(APP, "target/agent-e2e");
export const SHOTS = join(WORK, "shots");
export const LIBRARY = join(WORK, "examples");
export const PORT = 47615;
/** The app keeps its settings and data under `$HOME`: the test's is its own. */
const HOME = join(WORK, "home");
const ENV = {
  ...process.env,
  HOME,
  // The toolchain stays where it is, or everything would be built again.
  CARGO_HOME: process.env.CARGO_HOME ?? join(homedir(), ".cargo"),
  RUSTUP_HOME: process.env.RUSTUP_HOME ?? join(homedir(), ".rustup"),
  CARGO_TARGET_DIR: join(APP, "target"),
  CARGO_BUILD_JOBS: "4",
};
const { id: APP_ID, version: VERSION } = JSON.parse(readFileSync(join(APP, "nsh.json"), "utf8"));
const STORAGE = join(HOME, "Library/Application Support", APP_ID);
const PREFS = "orthodox-prayer-toolkit.agent-access";
/** The whole start, build included, and the whole test. */
const START_LIMIT = 6 * 60_000;
const TEST_LIMIT = 12 * 60_000;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- One nsh run at a time ---------------------------------------------------

const LOCK = join(APP, "target/.nsh-lock");
let locked = false;
const HOLDER = join(LOCK, "pid");

/** The process named in the lock is gone (same rule as native/app/scripts/locked.sh). */
function abandoned() {
  try {
    process.kill(Number(readFileSync(HOLDER, "utf8")), 0);
    return false;
  } catch (error) {
    return error.code === "ESRCH";
  }
}

async function lock() {
  // tests/all.sh holds it for its whole run.
  if (process.env.NSH_LOCKED) return;
  mkdirSync(join(APP, "target"), { recursive: true });
  for (;;) {
    try {
      mkdirSync(LOCK);
      writeFileSync(HOLDER, String(process.pid));
      locked = true;
      return;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (abandoned()) rmSync(LOCK, { recursive: true, force: true });
      else await sleep(3000);
    }
  }
}
function unlock() {
  if (locked) rmSync(LOCK, { recursive: true, force: true });
  locked = false;
}

// --- The app ----------------------------------------------------------------

export function ui(code, timeout = 90_000) {
  const run = spawnSync("nsh", ["test", "--attach"], { cwd: APP, env: ENV, input: code, encoding: "utf8", timeout });
  if (run.status !== 0) throw new Error(`UI step failed: ${code}\n${run.stdout}\n${run.stderr}`);
  // What the script logs comes on stderr.
  return run.stdout + run.stderr;
}
// Steps for `ui`. A synthetic mod+, or escape does not reach an attached app,
// so these go through the menu and the dialog's button.
export const CLOSE = `if (app.shows("role:button[Close]")) await app.press("role:button[Close]");`;
// A narrow window leaves the sidebars folded (features/Shell.tsx).
export const OPEN_SETTINGS = `if (app.count("role:button[Expand library sidebar]")) await app.press("role:button[Expand library sidebar]");
  await app.press("role:button[Library menu]"); await app.waitFor("text:App settings"); await app.press("text:App settings");`;

export const shot = (name) => ui(`await app.wait(350); await app.screenshot(${JSON.stringify(join(SHOTS, `${name}.png`))});`);

/** The app's stored settings: the file plus the changes logged after it. */
function storage() {
  const read = (name) => (existsSync(join(STORAGE, name)) ? readFileSync(join(STORAGE, name), "utf8") : "");
  const values = JSON.parse(read("storage.json") || "{}");
  for (const line of read("storage.log").split("\n").filter(Boolean)) {
    const [op, key, value] = JSON.parse(line);
    if (op === "set") values[key] = value;
    else delete values[key];
  }
  return values;
}
export const prefs = () => JSON.parse(storage()[PREFS] ?? "{}");

/** The test home: the stored settings, and a copy of the framework's cache. */
function makeHome() {
  mkdirSync(STORAGE, { recursive: true });
  // Its type checker and the list of running sessions live there. A copy: nothing
  // of the real one is linked, so removing the test home cannot reach it.
  const cache = join(homedir(), "Library/Caches/nsh");
  if (existsSync(cache)) cpSync(cache, join(HOME, "Library/Caches/nsh"), { recursive: true, verbatimSymlinks: true });
  writeFileSync(
    join(STORAGE, "storage.json"),
    JSON.stringify({
      // As seen, or What's new covers the app.
      "orthodox-prayer-toolkit.whats-new": JSON.stringify({ lastSeenWhatsNew: VERSION }),
      "orthodox-prayer-toolkit.sidebar-prefs": JSON.stringify({ libraryCollapsed: false, contentCollapsed: false }),
    }),
  );
}

let app = null;
/** Another crate of the app does not build: someone may be in the middle of it. */
class OtherCrateBroken extends Error {}

async function startApp() {
  const log = openSync(join(WORK, "run.log"), "w");
  app = spawn("nsh", ["run", ".", "--headless", "--port", "0"], {
    cwd: APP,
    // An empty data folder: a model installed for the dev build stays out of the test.
    env: { ...ENV, PRAYER_TOOLKIT_LIBRARY: LIBRARY, PRAYER_TOOLKIT_DATA: join(WORK, "data") },
    stdio: ["ignore", log, log],
    detached: true,
  });
  const until = Date.now() + START_LIMIT;
  while (Date.now() < until) {
    await sleep(3000);
    if (ended()) break;
    try {
      ui(`await app.waitFor("text:Select a prayer."); await app.wait(500);
        if (app.shows("role:button[Got it]")) await app.press("role:button[Got it]");`, 30_000);
      return;
    } catch {
      // Still building or starting.
    }
  }
  const how = app.signalCode ? ` (ended by ${app.signalCode})` : app.exitCode !== null ? ` (exit ${app.exitCode})` : "";
  const tail = readFileSync(join(WORK, "run.log"), "utf8").slice(-3000);
  const broken = /could not compile `([^`]+)`/.exec(tail)?.[1];
  if (broken && broken !== "agent-server") throw new OtherCrateBroken(`${broken} does not compile:\n${tail}`);
  throw new Error(`The app did not start${how}:\n${tail}`);
}
const ended = () => app.exitCode !== null || app.signalCode !== null;

async function stopApp() {
  if (!app) return;
  // Its own process group: the CLI and the host it started.
  const signal = (name) => {
    try {
      process.kill(-app.pid, name);
    } catch {
      // The whole group is gone already.
    }
  };
  signal("SIGINT");
  for (let i = 0; i < 50 && !ended(); i++) await sleep(200);
  signal("SIGKILL");
  await sleep(500);
  app = null;
}

/** Start the app under the lock; while another crate is broken, let others work and retry. */
async function startLocked(prepare) {
  for (let attempt = 1; ; attempt++) {
    await lock();
    rmSync(WORK, { recursive: true, force: true });
    mkdirSync(SHOTS, { recursive: true });
    cpSync(join(REPO, "examples"), LIBRARY, { recursive: true });
    prepare();
    makeHome();
    try {
      // The patched nsh crate the app builds with, as scripts/locked.sh prepares it.
      const nsh = spawnSync("node", ["scripts/prepare-nsh.mjs"], { cwd: APP, env: ENV, encoding: "utf8" });
      if (nsh.status !== 0) throw new Error(`prepare-nsh failed:\n${nsh.stderr}`);
      await startApp();
      return;
    } catch (error) {
      await cleanUp();
      if (!(error instanceof OtherCrateBroken) || attempt >= 5) throw error;
      console.log(`${error.message.split("\n")[0]} Retrying in a minute.`);
      await sleep(60_000);
    }
  }
}

async function cleanUp() {
  try {
    await stopApp();
  } finally {
    unlock();
  }
}

/** Run `test` against the started app, then stop it. */
export async function withApp(test, prepare = () => {}) {
  // However this process ends, the app goes, and the lock is free.
  const abort = (why, code = 1) => {
    console.log(why);
    void cleanUp().finally(() => process.exit(code));
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => abort(signal, 130));
  for (const crash of ["uncaughtException", "unhandledRejection"]) process.on(crash, (error) => abort(error?.stack ?? String(error)));

  await startLocked(prepare);
  console.log("app running");
  const gone = () => abort("The app ended during the test.");
  app.once("exit", gone);
  const watchdog = setTimeout(() => abort("The test ran too long."), TEST_LIMIT);
  try {
    await test();
  } finally {
    clearTimeout(watchdog);
    app?.off("exit", gone);
    // A source edited meanwhile reloads the app and its state is gone.
    if (/Rebuilt/.test(readFileSync(join(WORK, "run.log"), "utf8"))) console.log("WARNING: the app was rebuilt during the test; run it again.");
    await cleanUp();
  }
}
