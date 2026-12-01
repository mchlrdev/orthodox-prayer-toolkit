#!/usr/bin/env node
/**
 * Builds the Church Slavonic scan pack the app downloads (`cu` in
 * packages/app/electron/ocrCatalog.ts) from a release of
 * slavonic/church-slavonic-ocr:
 *
 *   node scripts/build-ocr-cu.mjs [upstream-tag]     (default v1.0)
 *
 * Upstream ships float weights, which tesseract.js cannot run ("missing
 * function DotProductSSE"). This converts them to integer weights like the
 * other packs (tessdata_best_int), gzips without name or time (same input,
 * same sha256) and prints the catalog values and the upload command. Needs
 * Tesseract's training tools (`brew install tesseract`: combine_tessdata,
 * lstmtraining) and `gh`.
 *
 * Release tag here: `ocr-cu-<upstream version without v>`. Upload with
 * --latest=false so the app's update check keeps seeing the app release.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tag = process.argv[2] ?? "v1.0";
const version = tag.replace(/^v/, "");
const dir = mkdtempSync(join(tmpdir(), "ocr-cu-"));
const run = (cmd, args) => execFileSync(cmd, args, { cwd: dir, stdio: ["ignore", "inherit", "inherit"] });

const upstream = `https://github.com/slavonic/church-slavonic-ocr/releases/download/${tag}/cu.traineddata`;
const res = await fetch(upstream);
if (!res.ok) throw new Error(`${upstream}: HTTP ${res.status}`);
const { writeFileSync } = await import("node:fs");
writeFileSync(join(dir, "cu.traineddata"), Buffer.from(await res.arrayBuffer()));

run("combine_tessdata", ["-e", "cu.traineddata", "cu.lstm"]);
run("lstmtraining", [
  "--stop_training",
  "--continue_from", "cu.lstm",
  "--traineddata", "cu.traineddata",
  "--convert_to_int",
  "--model_output", "cu_int.traineddata",
]);
// -n: no file name or time in the header, so the sha256 is reproducible.
execFileSync("sh", ["-c", "gzip -9 -n -c cu_int.traineddata > cu.traineddata.gz"], { cwd: dir });

const out = join(dir, "cu.traineddata.gz");
const sha256 = createHash("sha256").update(readFileSync(out)).digest("hex");
const size = statSync(out).size;
const releaseTag = `ocr-cu-${version}`;

console.log(`
Built ${out}

ocrCatalog.ts entry:
    size: ${size},
    sha256: "${sha256}",
    url: "https://github.com/mchlrdev/orthodox-prayer-toolkit/releases/download/${releaseTag}/cu.traineddata.gz",
    version: "${version}",

Upload (once per version; never replace an asset the app already pins):
  gh release create ${releaseTag} "${out}" --latest=false --title "Church Slavonic scan pack ${version}" \\
    --notes "cu.traineddata from slavonic/church-slavonic-ocr ${tag} (MIT), converted to integer weights for tesseract.js by scripts/build-ocr-cu.mjs."
`);
