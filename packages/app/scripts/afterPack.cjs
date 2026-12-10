/**
 * electron-builder afterPack hook: native code the app needs per target.
 *
 * Built-in model runtime: fails the build when the packages for the target are
 * missing (a runner only installs its own architecture unless told otherwise,
 * which once shipped an Intel Mac app that could not run the model), and drops
 * the other Mac architecture's package, which the app would never load.
 *
 * Print engine: the Typst addon `typeset.<platform>-<arch>.node` must be in
 * the bundle (built with Rust before packaging, see release.yml); addons for
 * other targets are removed.
 */
const { existsSync, readdirSync, rmSync } = require("node:fs");
const { join } = require("node:path");

/** electron-builder's Arch enum → the packages each target must carry. */
const ARCH = { 1: "x64", 3: "arm64" };
const REQUIRED = {
  "darwin-x64": ["mac-x64"],
  "darwin-arm64": ["mac-arm64-metal"],
  "win32-x64": ["win-x64", "win-x64-vulkan", "win-x64-cuda"],
  "linux-x64": ["linux-x64", "linux-x64-vulkan", "linux-x64-cuda"],
};
const MAC_PACKAGES = ["mac-x64", "mac-arm64-metal"];

exports.default = async function afterPack(context) {
  const platform = context.electronPlatformName;
  const target = `${platform}-${ARCH[context.arch]}`;
  const required = REQUIRED[target];
  if (!required) return;
  const resources =
    platform === "darwin"
      ? join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
      : join(context.appOutDir, "resources");
  const packages = join(resources, "app.asar.unpacked", "node_modules", "@node-llama-cpp");
  const missing = required.filter((name) => !existsSync(join(packages, name)));
  if (missing.length > 0) {
    throw new Error(
      `${target}: the Built-in model's runtime is missing @node-llama-cpp/${missing.join(", ")}. Install with pnpm's --cpu for this architecture (see release.yml).`,
    );
  }
  if (platform === "darwin") {
    for (const name of MAC_PACKAGES) {
      if (!required.includes(name)) rmSync(join(packages, name), { recursive: true, force: true });
    }
  }
  checkPrintEngine(resources, target);
};

function checkPrintEngine(resources, target) {
  const dir = join(resources, "app.asar.unpacked", "node_modules", "@orthodox-prayer-toolkit", "typeset");
  const addon = `typeset.${target}.node`;
  if (!existsSync(join(dir, addon))) {
    throw new Error(
      `${target}: the print engine ${addon} is missing. Build it before packaging: pnpm --filter @orthodox-prayer-toolkit/typeset build:addon (Mac: build:addon:mac; see release.yml).`,
    );
  }
  for (const name of readdirSync(dir)) {
    if (/^typeset\..+\.node$/.test(name) && name !== addon) rmSync(join(dir, name), { force: true });
  }
  // Without its fonts the engine falls back silently; without notices the
  // bundled crates and fonts ship without their licences.
  const fonts = join(dir, "fonts");
  const faces = existsSync(fonts) ? readdirSync(fonts).filter((f) => /\.(otf|ttf)$/i.test(f)) : [];
  const required = ["Regular", "It", "Semibold", "SemiboldIt", "Bold", "BoldIt"].map((s) => `SourceSerif4-${s}.ttf`);
  for (const face of [...required, "Ponomar-Regular.ttf"]) {
    if (!faces.includes(face)) throw new Error(`${target}: the print font ${face} is missing from the bundle.`);
  }
  if (!existsSync(join(dir, "THIRD_PARTY_NOTICES.md"))) {
    throw new Error(`${target}: the print engine's THIRD_PARTY_NOTICES.md is missing from the bundle.`);
  }
}
