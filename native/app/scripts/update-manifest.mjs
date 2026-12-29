// Writes latest.json and latest.json.sig for the update archives of one version
// in a folder, with the notes from releaseNotes.ts and, for the old app's move,
// the Windows installer (platform "windows-x86_64-setup", which nsh's updater
// does not look at). The release workflow runs it once over all platforms:
//   node scripts/update-manifest.mjs <version> [folder]
// Env: UPDATE_KEY (default ~/.config/orthodox-prayer-toolkit/update-keys/release.secret),
// UPDATE_BASE_URL (default: the GitHub release v<version>), UPDATE_PUBLIC_KEY
// (tests: a key other than nsh.json's).
import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, sign } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASE_NOTES } from "@orthodox-prayer-toolkit/editor/releaseNotes";

const app = dirname(dirname(fileURLToPath(import.meta.url)));
const [version, folder = join(app, "target", "package")] = process.argv.slice(2);
if (!version) throw new Error("usage: node scripts/update-manifest.mjs <version> [folder]");
const out = resolve(folder);
const config = JSON.parse(readFileSync(join(app, "nsh.json"), "utf8"));
const key = process.env.UPDATE_KEY ?? join(homedir(), ".config/orthodox-prayer-toolkit/update-keys/release.secret");
const baseUrl =
  process.env.UPDATE_BASE_URL ??
  `https://github.com/${config.updater.github}/releases/download/v${version}`;

// Never leave a manifest of an older run beside newer archives.
for (const name of ["latest.json", "latest.json.sig"]) rmSync(join(out, name), { force: true });

const archives = readdirSync(out)
  .filter((name) => new RegExp(`-Native-${version.replaceAll(".", "\\.")}-(macos|linux|windows)-[a-z0-9_]+\\.(tar\\.gz|zip)$`).test(name))
  .map((name) => join(out, name));
if (archives.length === 0) throw new Error(`No update archive of ${version} in ${out}`);
if (!existsSync(key)) {
  console.error(`No signing key at ${key}: latest.json was not written.`);
  process.exit(1);
}

// nsh reads id and version from an app folder's nsh.json; ours is the release's.
const work = mkdtempSync(join(tmpdir(), "update-manifest-"));
try {
  const entry = join(work, "app");
  mkdirSync(entry);
  const { name, id } = config;
  const updater = { ...config.updater, publicKey: process.env.UPDATE_PUBLIC_KEY ?? config.updater.publicKey };
  writeFileSync(join(entry, "nsh.json"), JSON.stringify({ name, id, version, updater }));
  writeFileSync(join(entry, "App.tsx"), "export default 1;\n");

  const items = RELEASE_NOTES.find((e) => e.version === version)?.items ?? [];
  const notes = [];
  if (items.length > 0) {
    writeFileSync(join(work, "notes.md"), items.map((item) => `- ${item}\n`).join(""));
    notes.push("--notes", join(work, "notes.md"));
  } else {
    console.warn(`releaseNotes.ts has nothing for ${version}: the manifest has no notes.`);
  }

  try {
    execFileSync(
      "nsh",
      ["update-manifest", ...archives, "--entry", entry, "--key", key, "--base-url", baseUrl, "-o", out, ...notes],
      { stdio: "inherit" },
    );
  } catch {
    // With the wrong key nsh has already written an unsigned manifest.
    rmSync(join(out, "latest.json"), { force: true });
    process.exit(1);
  }
  addInstallers();
} finally {
  rmSync(work, { recursive: true, force: true });
}

/** nsh lists only what its updater installs; the old app also needs the installer. */
function addInstallers() {
  const setup = readdirSync(out).find((name) => name.endsWith(`-${version}-windows-x86_64-setup.exe`));
  if (!setup) return;
  const path = join(out, "latest.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  const bytes = readFileSync(join(out, setup));
  manifest.platforms["windows-x86_64-setup"] = {
    url: `${baseUrl}/${setup}`,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: bytes.length,
  };
  const written = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
  // Signed as nsh-updater signs: its context, then the manifest's bytes.
  const secret = createPrivateKey({
    // PKCS #8 around the key file's 32 bytes.
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(readFileSync(key, "utf8").trim(), "base64")]),
    format: "der",
    type: "pkcs8",
  });
  const signature = sign(null, Buffer.concat([Buffer.from("nsh-updater-manifest\0"), written]), secret);
  writeFileSync(path, written);
  writeFileSync(join(out, "latest.json.sig"), `${signature.toString("base64")}\n`);
}
