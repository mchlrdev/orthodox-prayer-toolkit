// Builds the Windows or Linux release on that system into target/package: the
// update archive with Import's helpers in it, and on Windows the installer.
// package-macos.sh is the macOS counterpart; the release workflow signs one
// latest.json over all of them (update-manifest.mjs).
//   node scripts/package-desktop.mjs
// Windows needs Inno Setup 6 (ISCC.exe on PATH, ISCC, or its default folder).
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = dirname(dirname(fileURLToPath(import.meta.url)));
const NAME = "Orthodox Prayer Toolkit";
const SLUG = "Orthodox-Prayer-Toolkit-Native";
const windows = process.platform === "win32";
if (!windows && process.platform !== "linux") throw new Error("For Windows and Linux; macOS: sh scripts/package-macos.sh");
if (process.arch !== "x64") throw new Error("Only x64 is released for this system.");

const { version } = JSON.parse(readFileSync(join(app, "../../package.json"), "utf8"));
const out = join(app, "target", "package");
const build = join(app, "target", "package-build");
rmSync(build, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const env = { ...process.env, CARGO_TARGET_DIR: join(app, "target"), CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? "4" };
const run = (file, args, more = {}) => execFileSync(file, args, { cwd: app, env, stdio: "inherit", ...more });

const helpers = join(app, "..", "target-import", "package");
// From their own workspace: native/app's .cargo patches a crate that prepare-nsh.mjs
// only makes below.
run("cargo", ["build", "--release", "-p", "prayer-reader", "-p", "prayer-model"], {
  cwd: join(app, "..", "import"),
  env: { ...env, CARGO_TARGET_DIR: helpers, CARGO_INCREMENTAL: "0" },
});

run("node", ["scripts/prepare-nsh.mjs"]);
const pack = () =>
  run("nsh", ["package", "--target", windows ? "windows" : "linux", "--app-version", version, "-o", build]);
pack();
// The committed notices are those of the macOS build: write this system's and
// build again with them.
try {
  run("node", ["scripts/gen-notices.mjs", "--check"]);
} catch {
  run("node", ["scripts/gen-notices.mjs"]);
  pack();
}

const folder = join(build, NAME);
for (const helper of ["prayer-reader", "prayer-model"]) {
  const file = windows ? `${helper}.exe` : helper;
  copyFileSync(join(helpers, "release", file), join(folder, file));
  if (!windows) chmodSync(join(folder, file), 0o755);
}

/**
 * Microsoft's C and C++ runtime, which a fresh Windows does not have: the DLLs
 * the three programs load, copied beside them from Visual Studio's folder for
 * redistribution.
 */
function addVcRuntime() {
  const vswhere = join(process.env["ProgramFiles(x86)"] ?? "", "Microsoft Visual Studio", "Installer", "vswhere.exe");
  const studio = execFileSync(vswhere, ["-latest", "-products", "*", "-property", "installationPath"], { encoding: "utf8" }).trim();
  const redist = join(studio, "VC", "Redist", "MSVC");
  const versions = readdirSync(redist).filter((name) => /^\d+\./.test(name)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const x64 = join(redist, versions.at(-1) ?? "", "x64");
  const crt = readdirSync(x64).find((name) => /^Microsoft\.VC\d+\.CRT$/.test(name));
  if (!crt) throw new Error(`No Visual C++ runtime in ${x64}.`);
  for (const dll of ["vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll"]) copyFileSync(join(x64, crt, dll), join(folder, dll));
}

const stem = `${SLUG}-${version}-${windows ? "windows" : "linux"}-x86_64`;
if (windows) {
  addVcRuntime();
  // Not the folder the Electron app installs into (Programs\Orthodox Prayer
  // Toolkit): the two must not mix, and either uninstaller takes its folder.
  const script = join(build, `${NAME}.iss`);
  const source = readFileSync(script, "utf8");
  const moved = source.replace(/^DefaultDirName=.*$/m, `DefaultDirName={autopf}\\${NAME} Native`);
  if (moved === source) throw new Error("The installer script has no DefaultDirName line.");
  writeFileSync(script, moved);
  const found = [
    process.env.ISCC,
    join(process.env["ProgramFiles(x86)"] ?? "", "Inno Setup 6", "ISCC.exe"),
    join(process.env.ProgramFiles ?? "", "Inno Setup 6", "ISCC.exe"),
  ].find((path) => path && existsSync(path));
  // nsh's own installer lacks the helpers and the runtime. Without /O, Inno
  // Setup writes into a folder of its own and that one would stay.
  const setup = join(build, `${NAME}-setup.exe`);
  rmSync(setup, { force: true });
  run(found ?? "ISCC.exe", [`/O${build}`, script]);
  copyFileSync(setup, join(out, `${stem}-setup.exe`));
  // Windows' own tar writes zip files; the one of Git Bash does not.
  run(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-a", "-cf", join(out, `${stem}.zip`), "-C", build, NAME]);
} else {
  run("tar", ["-czf", join(out, `${stem}.tar.gz`), "-C", build, NAME]);
}
console.log(`package-desktop: ${stem} in ${out}`);
