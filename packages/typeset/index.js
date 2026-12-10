import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

/** File name of the addon for this machine (see scripts/build-addon.mjs). */
export const addonName = `typeset.${process.platform}-${process.arch}.node`;

// Native code cannot read inside Electron's app.asar: the packaged app ships
// this package unpacked next to it.
function unpacked(path) {
  return path.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
}

const addonPath = unpacked(fileURLToPath(new URL(`./${addonName}`, import.meta.url)));
if (!existsSync(addonPath)) {
  throw new Error(
    `The print engine is not built for ${process.platform}-${process.arch}. ` +
      "Build it with: pnpm --filter @orthodox-prayer-toolkit/typeset build:addon (needs Rust).",
  );
}
const addon = require(addonPath);

export const TypesetEngine = addon.TypesetEngine;
export const inspectOutputProfile = addon.inspectOutputProfile;
/** Folder with the print fonts shipped with the engine. */
export const bundledFontDir = unpacked(fileURLToPath(new URL("./fonts", import.meta.url)));
