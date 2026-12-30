// Seeds the lock of nsh's runner and prepares the patched copy of nsh's macOS crate that
// .cargo/config.toml points at (target/patched/), from the registry's source and
// ../patches/. scripts/locked.sh runs it before each nsh command; on a fresh checkout run it once before calling nsh or cargo directly.
import { execFileSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CRATE = "nsh-platform-macos";
const VERSION = "0.11.0";
const app = dirname(dirname(fileURLToPath(import.meta.url)));
const patch = join(app, "..", "patches", `${CRATE}-${VERSION}.patch`);
const out = join(app, "target", "patched", `${CRATE}-${VERSION}`);
const stamp = join(out, ".toolkit-patch");

function fail(message) {
  console.error(`prepare-nsh: ${message}`);
  process.exit(1);
}

// Cargo only warns when a [patch] matches no version: a newer nsh would drop it unnoticed.
const nsh = execSync("nsh --version", { encoding: "utf8" }).trim();
if (!nsh.split(/\s+/).includes(VERSION)) {
  fail(`${patch} is for nsh ${VERSION}, this is "${nsh}". Check whether that version still needs it (docs/development.md).`);
}

// nsh resolves its runner's crates anew where .nsh has no lock (a fresh checkout, CI). They
// start from the committed one instead: the versions the licence notices list
// (gen-notices.mjs writes both).
// `nsh test` and `nsh run` build in .nsh/rust, `nsh package` in .nsh/rust-describe.
for (const workspace of ["rust", "rust-describe"]) {
  const runnerLock = join(app, ".nsh", workspace, "Cargo.lock");
  if (existsSync(runnerLock)) continue;
  mkdirSync(dirname(runnerLock), { recursive: true });
  cpSync(join(app, "runner.Cargo.lock"), runnerLock);
}

// Patch and script: a change to either makes the copy anew.
const hash = createHash("sha256").update(readFileSync(patch)).update(readFileSync(fileURLToPath(import.meta.url))).digest("hex");
if (existsSync(stamp) && readFileSync(stamp, "utf8") === hash) process.exit(0);

function registrySource() {
  const registry = join(process.env.CARGO_HOME ?? join(homedir(), ".cargo"), "registry", "src");
  for (const index of existsSync(registry) ? readdirSync(registry) : []) {
    const dir = join(registry, index, `${CRATE}-${VERSION}`);
    if (existsSync(join(dir, "Cargo.toml"))) return dir;
  }
}

// A machine that never built the app: let cargo download the crate, outside this folder so
// that it does not read the [patch] it is here to prepare.
function download() {
  const dir = mkdtempSync(join(tmpdir(), "prepare-nsh-"));
  writeFileSync(
    join(dir, "Cargo.toml"),
    `[package]\nname = "fetch"\nversion = "0.0.0"\nedition = "2021"\n[lib]\npath = "lib.rs"\n[dependencies]\n${CRATE} = "=${VERSION}"\n`,
  );
  writeFileSync(join(dir, "lib.rs"), "");
  try {
    execFileSync("cargo", ["fetch", "--quiet"], { cwd: dir, stdio: "inherit" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (!registrySource()) download();
const source = registrySource() ?? fail(`no source of ${CRATE} ${VERSION} in the cargo registry.`);
const work = `${out}.tmp`;
rmSync(work, { recursive: true, force: true });
mkdirSync(dirname(out), { recursive: true });
cpSync(source, work, { recursive: true });
// The crate's test apps are TypeScript, which `nsh check` of this app would pick up.
rmSync(join(work, "tests", "host"), { recursive: true, force: true });
try {
  // The ceiling keeps git from taking the copy for part of this repository, where it
  // would skip its files.
  execFileSync("git", ["apply", "--whitespace=nowarn", patch], {
    cwd: work,
    stdio: "inherit",
    env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(work) },
  });
} catch {
  fail(`${patch} no longer applies to ${source}.`);
}
if (!existsSync(join(work, "src", "rate_hint.rs"))) fail(`git apply changed nothing in ${work}.`);
writeFileSync(join(work, ".toolkit-patch"), hash);
rmSync(out, { recursive: true, force: true });
renameSync(work, out);
// nsh skips cargo when its own record says the host is current, and that record does not see
// this crate: drop it, so the next command builds with what was just prepared.
rmSync(join(app, ".nsh", "rust", ".built"), { recursive: true, force: true });
console.log(`prepare-nsh: patched ${CRATE} ${VERSION}`);
