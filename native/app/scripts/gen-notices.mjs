// Writes native/app/THIRD_PARTY_NOTICES.txt, which the app ships and opens from
// App settings → About: every Rust crate built into the app and its two
// Import helpers, the C and C++ libraries in them, the npm packages in the
// bundle, the icons and the fonts, with their licence texts.
// Writing also updates runner.Cargo.lock, the crate versions it lists.
//
// Each system's build has its own crates. The committed file is that of macOS;
// package-desktop.mjs writes the one of Windows or Linux into its build.
//
//   node scripts/gen-notices.mjs           write the file
//   node scripts/gen-notices.mjs --check   fail when it is out of date
//   … --platform windows|linux|macos       not that of this system
//
// The crates are those of nsh's runner, which exists after one `nsh package`:
// package-macos.sh checks the file and packages again when it changed.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = dirname(dirname(fileURLToPath(import.meta.url)));
const repo = join(app, "..", "..");
const out = join(app, "THIRD_PARTY_NOTICES.txt");
const PLATFORMS = {
  macos: ["aarch64-apple-darwin", "x86_64-apple-darwin"],
  windows: ["x86_64-pc-windows-msvc"],
  linux: ["x86_64-unknown-linux-gnu"],
};
const asked = process.argv.indexOf("--platform");
const platform = asked > 0 ? process.argv[asked + 1] : { darwin: "macos", win32: "windows" }[process.platform] ?? "linux";
const TARGETS = PLATFORMS[platform];
// `nsh package` writes its runner into .nsh/rust-describe. A fresh checkout (CI)
// has nothing in .nsh/rust, which `nsh test` and `nsh run` fill.
const workspace = ["rust-describe", "rust"]
  .map((name) => join(app, ".nsh", name))
  .find((dir) => existsSync(join(dir, `${platform}-app`, "Cargo.toml")));
/** What `nsh package` builds the runner with, for this app. */
const FEATURES = "js,updater,svg";
/** The release the SVGs in src/ui/icons were copied from. */
const TABLER_ICONS_VERSION = "3.46.0";

if (!workspace) {
  console.error("gen-notices: no runner in .nsh yet. Package the app once.");
  process.exit(1);
}

const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n").trim();

// --- licence texts, each printed once -----------------------------------------

const texts = new Map();
function ref(text) {
  if (!texts.has(text)) texts.set(text, texts.size + 1);
  return texts.get(text);
}

const LICENCE_FILE = /^(licen[cs]e|copying|notice)/i;
/** Licence files of a package, also those of code vendored inside it. */
function licenceFiles(dir, depth = 0) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth < 2 && !["node_modules", "tests", "benches", "examples", "target"].includes(entry.name)) {
        found.push(...licenceFiles(path, depth + 1));
      }
    } else if (LICENCE_FILE.test(entry.name) && !/\.(rs|js|ts|mjs|cjs)$/.test(entry.name)) {
      found.push(path);
    }
  }
  return found;
}

// --- Rust crates -------------------------------------------------------------

// From the folder of the workspace: native/app's .cargo patches an nsh crate there.
const cargoIn = (cwd, ...args) => execFileSync("cargo", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const cargo = (...args) => cargoIn(app, ...args);
const runner = join(workspace, `${platform}-app`, "Cargo.toml");
const manifest = join(workspace, "Cargo.toml");
const pkg = /^name = "([^"]+)"/m.exec(readFileSync(runner, "utf8"))[1];
const shipped = new Set();
/** Adds the crates `run` lists for `manifestPath` on every target. */
function ship(run, manifestPath, ...args) {
  for (const target of TARGETS) {
    const tree = run(
      "tree", "--manifest-path", manifestPath, ...args,
      "--target", target, "-e", "normal,no-proc-macro", "--prefix", "none", "--format", "{p}", "--locked",
    );
    for (const line of tree.split("\n")) {
      const [name, version] = line.split(" ");
      if (version) shipped.add(`${name} ${version.slice(1)}`);
    }
  }
}
ship(cargo, manifest, "-p", pkg, "--no-default-features", "--features", FEATURES);
// The helper programs of Import are built from a workspace of their own.
const helperManifest = join(repo, "native", "import", "Cargo.toml");
const inHelpers = (...args) => cargoIn(dirname(helperManifest), ...args);
ship(inHelpers, helperManifest, "-p", "prayer-reader", "-p", "prayer-model");
const packagesOf = (path, run = cargo) => JSON.parse(run("metadata", "--manifest-path", path, "--format-version", "1", "--locked")).packages;
const metadata = new Map();
for (const p of [...packagesOf(manifest), ...packagesOf(helperManifest, inHelpers)]) metadata.set(`${p.name} ${p.version}`, p);
/** The toolkit's own crates, which the root licence covers. */
const ours = (crate) => !crate.source && crate.manifest_path.startsWith(repo) && !crate.manifest_path.includes(join("target", "patched"));
const crates = [...metadata.values()]
  .filter((p) => shipped.has(`${p.name} ${p.version}`) && !ours(p) && !p.name.startsWith("nsh-app-"))
  .sort((a, b) => a.name.localeCompare(b.name, "en") || a.version.localeCompare(b.version, "en"))
  .map((p) => ({ name: p.name, version: p.version, licence: p.license, source: p.repository, dir: dirname(p.manifest_path) }));

// --- npm packages ------------------------------------------------------------

/** `name` as Node finds it from `from` (pnpm keeps dependencies beside a package). */
function locate(name, from) {
  for (let dir = from; dir !== dirname(dir); dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
  }
  throw new Error(`gen-notices: ${name} is not installed (pnpm install)`);
}

const npm = new Map();
function visit(name, from) {
  if (name.startsWith("@types/")) return;
  const dir = locate(name, from);
  const info = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const id = `${info.name} ${info.version}`;
  if (npm.has(id)) return;
  const source = typeof info.repository === "string" ? info.repository : info.repository?.url;
  npm.set(id, { name: info.name, version: info.version, licence: info.license, source, dir });
  for (const dep of Object.keys(info.dependencies ?? {})) visit(dep, dir);
}
// Core is the only source in the bundle with dependencies (docx; ajv's code is in
// the generated validator). The icons are copies of Tabler's, their licence beside them.
const core = join(repo, "packages", "core");
for (const dep of Object.keys(JSON.parse(readFileSync(join(core, "package.json"), "utf8")).dependencies)) visit(dep, core);
npm.set("icons", { name: "Tabler Icons (the app's icons)", version: TABLER_ICONS_VERSION, licence: "MIT", dir: join(app, "src", "ui", "icons") });

// --- the file ----------------------------------------------------------------

// A package without licence files points at the standard text of its licence.
const STANDARD = { "Apache-2.0": /apache/i, MIT: /mit/i, "MPL-2.0": /licen[cs]e/i };
const standard = {};
const rows = (list) =>
  list.map((entry) => ({
    ...entry,
    refs: licenceFiles(entry.dir).map((file) => {
      const number = ref(read(file));
      for (const [id, name] of Object.entries(STANDARD)) {
        if (!standard[id] && name.test(file.slice(entry.dir.length)) && entry.licence?.includes(id)) standard[id] = number;
      }
      return `text ${number}`;
    }),
  }));
const crateRows = rows(crates);
// Tesseract and Leptonica are fetched by their build script, at the versions it pins.
const licences = join(repo, "native", "import", "tesseract", "licences");
const libraries = [
  ["Tesseract OCR 5.5.6", "Apache-2.0", "https://github.com/tesseract-ocr/tesseract", "tesseract-LICENSE"],
  ["Leptonica 1.87.0", "BSD-2-Clause", "https://github.com/DanBloomberg/leptonica", "leptonica-LICENSE"],
].map(([name, licence, source, file]) => `- ${name}: ${licence} (text ${ref(read(join(licences, file)))}) — ${source}`);
const npmRows = rows([...npm.values()]);

const line = (e) => {
  const source = e.source ? ` — ${e.source.replace(/^git\+/, "")}` : "";
  const fallback = Object.keys(STANDARD)
    .filter((id) => e.licence?.includes(id) && standard[id])
    .map((id) => `${id} text: text ${standard[id]}`);
  const licences = e.refs.length > 0 ? e.refs.join(", ") : `no license file in the package${fallback.length ? `; ${fallback.join(", ")}` : ""}`;
  return `- ${e.name} ${e.version}: ${e.licence ?? "see the source"} (${licences})${source}`;
};

const fonts = [
  ["Source Serif 4 (The Source Serif 4 Project Authors)", join(app, "ext", "prayer-editor", "fonts", "OFL-SourceSerif4.txt")],
  ["Ponomar (The Ponomar Project Authors)", join(repo, "native", "fonts", "print", "OFL-Ponomar.txt")],
].map(([name, file]) => `- ${name}: SIL Open Font License 1.1 (text ${ref(read(file))})`);
const own = ref(read(join(repo, "LICENSE")));

const content = `${[
  "Orthodox Prayer Toolkit: third-party licenses",
  "",
  `The app itself is under the MIT License (text ${own}).`,
  "",
  "FONTS",
  "",
  ...fonts,
  "",
  "JAVASCRIPT AND ICONS",
  "",
  ...npmRows.map(line),
  "- The check mark of checkboxes is Mantine's CheckIcon: MIT — https://github.com/mantinedev/mantine",
  "",
  "C AND C++ LIBRARIES",
  "",
  ...libraries,
  "- llama.cpp is part of the crate llama-cpp-sys-2 below, with its license.",
  ...(platform === "windows" ? ["- Microsoft Visual C++ Runtime (vcruntime140.dll, msvcp140.dll): redistributed under the terms of Visual Studio."] : []),
  "",
  "RUST CRATES",
  "",
  "Crates under the MPL-2.0 are used unchanged; their source is at the address beside them.",
  "",
  "The Rust standard library (MIT OR Apache-2.0, https://github.com/rust-lang/rust) and:",
  "",
  ...crateRows.map(line),
  "",
  "LICENSE TEXTS",
  "",
  ...[...texts].map(([text, number]) => `---------- text ${number} ----------\n\n${text}\n`),
]
  .join("\n")
  .trimEnd()}\n`;

if (process.argv.includes("--check")) {
  if (!existsSync(out) || readFileSync(out, "utf8") !== content) {
    console.error("THIRD_PARTY_NOTICES.txt is out of date: run node scripts/gen-notices.mjs");
    process.exit(1);
  }
  console.log("THIRD_PARTY_NOTICES.txt is up to date");
} else {
  writeFileSync(out, content);
  // The versions just listed, for checkouts that have none yet (prepare-nsh.mjs).
  if (platform === "macos") copyFileSync(join(workspace, "Cargo.lock"), join(app, "runner.Cargo.lock"));
  console.log(`gen-notices: ${crates.length} crates, ${npmRows.length} packages, ${texts.size} texts, ${(content.length / 1024).toFixed(0)} KB`);
}
