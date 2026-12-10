// Builds the Typst addon with cargo and puts it next to index.js as
// `typeset.<platform>-<arch>.node` (the name index.js loads).
//
//   node scripts/build-addon.mjs                 this machine
//   node scripts/build-addon.mjs --mac-both      Apple silicon + Intel (release)
import { copyFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

const TARGETS = {
  "aarch64-apple-darwin": ["darwin", "arm64", "libopt_typeset.dylib"],
  "x86_64-apple-darwin": ["darwin", "x64", "libopt_typeset.dylib"],
  "x86_64-pc-windows-msvc": ["win32", "x64", "opt_typeset.dll"],
  "x86_64-unknown-linux-gnu": ["linux", "x64", "libopt_typeset.so"],
  "aarch64-unknown-linux-gnu": ["linux", "arm64", "libopt_typeset.so"],
};

function hostTarget() {
  const entry = Object.entries(TARGETS).find(
    ([, [platform, arch]]) => platform === process.platform && arch === process.arch,
  );
  if (!entry) throw new Error(`No print engine target for ${process.platform}-${process.arch}`);
  return entry[0];
}

const targets = process.argv.includes("--mac-both")
  ? ["aarch64-apple-darwin", "x86_64-apple-darwin"]
  : [hostTarget()];

for (const target of targets) {
  const [platform, arch, lib] = TARGETS[target];
  console.log(`[typeset] cargo build --release --target ${target}`);
  execFileSync("cargo", ["build", "--release", "--locked", "--target", target], {
    cwd: root,
    stdio: "inherit",
    // Oldest macOS the app supports (Electron's minimum); ignored elsewhere.
    env: { MACOSX_DEPLOYMENT_TARGET: "11.0", ...process.env },
  });
  const out = `typeset.${platform}-${arch}.node`;
  // New file, not an overwrite: macOS kills processes that load a signed
  // binary whose inode was rewritten in place.
  rmSync(`${root}${out}`, { force: true });
  copyFileSync(`${root}target/${target}/release/${lib}`, `${root}${out}`);
  console.log(`[typeset] ${out}`);
}
