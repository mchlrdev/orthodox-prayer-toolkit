/**
 * Release smoke test: load the print engine from a packaged app (the
 * `app.asar.unpacked` copy electron-builder made) and set a page and a PDF;
 * then do the same in the packaged Electron binary itself (as Node), importing
 * the package by its `app.asar` path the way the app's engine process does.
 *
 * Usage: node scripts/smoke-typeset.mjs [releaseDir]   (default: ./release)
 * Only the bundle for this machine's platform and architecture is tried.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(process.argv[2] ?? "release");
const addonName = `typeset.${process.platform}-${process.arch}.node`;

function* walk(dir, depth = 0) {
  if (depth > 8) return;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) continue;
    if (name === "typeset" && path.includes("app.asar.unpacked")) yield path;
    else yield* walk(path, depth + 1);
  }
}

const dirs = [...walk(root)].filter((dir) => readdirSync(dir).includes(addonName));
if (dirs.length === 0) {
  console.error(`No packaged print engine ${addonName} under ${root}.`);
  process.exit(1);
}

const SCRIPT = `
const { TypesetEngine, bundledFontDir } = await import(process.env.SMOKE_INDEX);
const engine = new TypesetEngine([bundledFontDir], false);
const result = engine.compile('#set page(width: 100pt, height: 100pt)\\n#set text(font: "Ponomar")\\nSmoke');
if (!result.ok || !engine.pageSvg(0).includes("<svg")) throw new Error(JSON.stringify(result.errors));
if (!engine.families().includes("Ponomar")) throw new Error("print fonts missing");
const pdf = engine.pdf('#set page(width: 100pt, height: 100pt)\\nSmoke');
if (!Buffer.from(pdf).subarray(0, 5).toString("latin1").startsWith("%PDF-")) throw new Error("no PDF");
console.log("typeset-smoke-ok");
`;

/** The app binary of a bundle, from its `resources` folder. */
function appBinary(resources) {
  const candidates =
    process.platform === "darwin"
      ? [join(resources, "..", "MacOS", "OrthodoxPrayerToolkit")]
      : process.platform === "win32"
        ? [join(resources, "..", "OrthodoxPrayerToolkit.exe")]
        : [join(resources, "..", "orthodox-prayer-toolkit"), join(resources, "..", "OrthodoxPrayerToolkit")];
  return candidates.find((path) => existsSync(path)) ?? null;
}

for (const dir of dirs) {
  const { TypesetEngine, bundledFontDir } = await import(pathToFileURL(join(dir, "index.js")).href);
  const engine = new TypesetEngine([bundledFontDir], false);
  const result = engine.compile('#set page(width: 100pt, height: 100pt)\n#set text(font: "Source Serif 4")\nSmoke');
  if (!result.ok || result.pages.length !== 1) throw new Error(`${dir}: compile failed: ${JSON.stringify(result.errors)}`);
  if (!engine.pageSvg(0).includes("<svg")) throw new Error(`${dir}: no SVG`);
  const pdf = engine.pdf('#set page(width: 100pt, height: 100pt)\nSmoke');
  if (!pdf.subarray(0, 8).toString("latin1").startsWith("%PDF-")) throw new Error(`${dir}: no PDF`);
  console.log(`ok ${dir}`);

  const resources = dirname(dir.slice(0, dir.indexOf("app.asar.unpacked") + "app.asar.unpacked".length));
  const binary = appBinary(resources);
  if (!binary) {
    console.log(`(no app binary next to ${resources}; Electron check skipped)`);
    continue;
  }
  const asarIndex = join(resources, "app.asar", "node_modules", "@orthodox-prayer-toolkit", "typeset", "index.js");
  const out = execFileSync(binary, ["--input-type=module", "-e", SCRIPT], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", SMOKE_INDEX: pathToFileURL(asarIndex).href },
    encoding: "utf8",
  });
  if (out.trim().split("\n").at(-1) !== "typeset-smoke-ok") throw new Error(`${binary}: ${out}`);
  console.log(`ok ${binary} (Electron, via app.asar)`);
}
