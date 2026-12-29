#!/usr/bin/env node
/**
 * The last gate of the release workflow: the folder about to be published
 * holds the last Electron app (for late updaters), the Mac apps and a manifest
 * that names only files which are there. Windows and Linux native builds may
 * be missing: then their Electron apps are offered nothing.
 *
 * Usage: node scripts/check-release.mjs <folder> <version>
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function releaseProblems(names, manifest, version) {
  const old = `Orthodox-Prayer-Toolkit-${version}`;
  const native = `Orthodox-Prayer-Toolkit-Native-${version}`;
  const wanted = [
    ...["arm64", "x64"].flatMap((arch) => [`${old}-${arch}.dmg`, `${old}-${arch}.zip`, `${native}-${arch}.dmg`]),
    `Orthodox-Prayer-Toolkit-Setup-${version}.exe`,
    `${old}-x86_64.AppImage`,
    "latest-mac.yml",
    "latest.yml",
    "latest-linux.yml",
    "latest.json",
    "latest.json.sig",
  ];
  const problems = wanted.filter((name) => !names.includes(name)).map((name) => `${name} is missing`);
  if (manifest.version !== version) problems.push(`latest.json has version ${manifest.version}`);
  for (const key of ["macos-aarch64", "macos-x86_64"]) {
    if (!manifest.platforms?.[key]) problems.push(`latest.json has no ${key}`);
  }
  for (const [key, { url }] of Object.entries(manifest.platforms ?? {})) {
    const file = url.split("/").pop();
    if (!names.includes(file)) problems.push(`latest.json ${key} names ${file}, which is not there`);
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [folder, version] = process.argv.slice(2);
  const manifest = JSON.parse(readFileSync(join(folder, "latest.json"), "utf8"));
  const problems = releaseProblems(readdirSync(folder), manifest, version);
  for (const problem of problems) console.error(`check-release: ${problem}`);
  process.exit(problems.length > 0 ? 1 : 0);
}
