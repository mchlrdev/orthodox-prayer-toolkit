#!/usr/bin/env node
/**
 * One-shot release: today's version (version.mjs) → commit → tag → push. The tag
 * starts the Release workflow, which builds and publishes everything (docs/RELEASE.md).
 *
 * Usage: pnpm release
 */
import { execSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { nextVersion, stampNotes } from "./version.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const notesPath = resolve(root, "packages/editor/src/releaseNotes.ts");
const packagePath = resolve(root, "package.json");
const nshPath = resolve(root, "native/app/nsh.json");
const KEY_SECRET = "NATIVE_UPDATE_KEY";

function git(cmd) {
  return execSync(`git ${cmd}`, { encoding: "utf8" }).trim();
}

function readPackageVersion() {
  return JSON.parse(readFileSync(packagePath, "utf8")).version;
}

function parseReleaseNotes(src) {
  const block = src.match(
    /export const RELEASE_NOTES[^=]*=\s*\[([\s\S]*?)\n\];/,
  );
  if (!block) return null;
  const body = block[1];
  const entries = [];
  const objRe =
    /\{\s*version:\s*"([^"]+)"\s*,\s*items:\s*\[([\s\S]*?)\]\s*,?\s*\}/g;
  let match;
  while ((match = objRe.exec(body))) {
    const items = [...match[2].matchAll(/"((?:\\.|[^"\\])*)"/g)].map(
      (m) => m[1],
    );
    entries.push({ version: match[1], items });
  }
  if (entries.length === 0) return null;
  return entries;
}

function assertUniqueVersions(notes) {
  const versions = notes.map((n) => n.version);
  const seen = new Set();
  for (const version of versions) {
    if (seen.has(version)) {
      console.error(`RELEASE_NOTES has duplicate version ${version}.`);
      process.exit(1);
    }
    seen.add(version);
  }
}

function readNotes() {
  const src = readFileSync(notesPath, "utf8");
  const notes = parseReleaseNotes(src);
  if (!notes) {
    console.error(`Could not parse RELEASE_NOTES in ${notesPath}.`);
    process.exit(1);
  }
  assertUniqueVersions(notes);
  if (notes.slice(1).some((n) => n.version === "next")) {
    console.error(`The "next" row of RELEASE_NOTES must be the newest (${notesPath}).`);
    process.exit(1);
  }
  return { src, notes };
}

/** The "next" row takes the version being released. */
function syncNotesVersion() {
  const version = readPackageVersion();
  const { src, notes } = readNotes();
  if (notes[0].version === version) return;
  writeFileSync(notesPath, stampNotes(src, version));
  execSync(`git add -- "${notesPath}"`);
}

/** The native app's own version file, which bumpp does not know. */
function syncNativeVersion() {
  const src = readFileSync(nshPath, "utf8");
  const next = src.replace(/("version":\s*")[^"]+(")/, `$1${readPackageVersion()}$2`);
  if (next !== src) writeFileSync(nshPath, next);
}

/** Without the signing secret the workflow cannot publish. Skipped where `gh` cannot tell. */
function assertSigningSecret() {
  const listed = spawnSync("gh", ["secret", "list", "--json", "name", "--jq", ".[].name"], { cwd: root, encoding: "utf8" });
  if (listed.status !== 0) {
    console.warn(`Could not ask GitHub for the ${KEY_SECRET} secret; continuing.`);
  } else if (!listed.stdout.split("\n").includes(KEY_SECRET)) {
    console.error(`The repository has no ${KEY_SECRET} secret; the release could not be signed.`);
    process.exit(1);
  }
}

if (process.argv[2] === "--sync-notes") {
  syncNotesVersion();
  syncNativeVersion();
  process.exit(0);
}

const branch = git("branch --show-current");
if (branch !== "main" && branch !== "master") {
  console.error(
    `Release only from main/master (currently on "${branch}"). Switch branch and try again.`,
  );
  process.exit(1);
}

const status = git("status --porcelain");
if (status) {
  console.error(
    "Working tree is not clean. Commit or stash your changes before releasing.",
  );
  console.error(status);
  process.exit(1);
}

if (process.argv.length > 2) {
  console.error("pnpm release takes no arguments: the version is today's date.");
  process.exit(1);
}

readNotes();
assertSigningSecret();

// The other releases of today may only be on GitHub.
spawnSync("git", ["fetch", "--tags", "--quiet"], { cwd: root, stdio: "inherit" });
const version = nextVersion(new Date(), git("tag -l").split("\n").map((t) => t.replace(/^v/, "")));

// bumpp without --all runs `git commit <bumped package.json files>`; a pathspec
// commit ignores everything else in the index, so the notes file staged by
// --execute never reached the tag (v0.3.3). --all → `git commit --all`, which
// takes every tracked change; safe because the tree was clean above.
const result = spawnSync(
  "pnpm",
  [
    "exec",
    "bumpp",
    version,
    "-r",
    "--yes",
    "--all",
    "--commit",
    "chore: release v%s",
    "--tag",
    "v%s",
    "--push",
    "--execute",
    "node ./scripts/release.mjs --sync-notes",
  ],
  { stdio: "inherit" },
);

process.exit(result.status ?? 1);
