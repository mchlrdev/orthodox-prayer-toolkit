// @vitest-environment node
// The release's manifest script, with a throwaway key; needs nsh.
import { execFileSync, spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { verifySignature } from "../electron/nativeMove/release";

const script = join(dirname(fileURLToPath(import.meta.url)), "../../../native/app/scripts/update-manifest.mjs");
const work = mkdtempSync(join(tmpdir(), "manifest-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const seed = randomBytes(32);
const secret = createPrivateKey({
  key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]),
  format: "der",
  type: "pkcs8",
});
const publicKey = Buffer.from(createPublicKey(secret).export({ format: "jwk" }).x!, "base64url").toString("base64");
const key = join(work, "release.secret");
writeFileSync(key, `${seed.toString("base64")}\n`);
const env = { ...process.env, UPDATE_KEY: key, UPDATE_PUBLIC_KEY: publicKey };
const hasNsh = spawnSync("nsh", ["--version"]).status === 0;

describe.skipIf(!hasNsh)("latest.json of a release", () => {
  function release(name: string, files: string[]) {
    const out = join(work, name);
    mkdirSync(out);
    for (const file of files) writeFileSync(join(out, file), file);
    execFileSync(process.execPath, [script, "1.2.3", out], { env, stdio: "pipe" });
    const bytes = readFileSync(join(out, "latest.json"));
    expect(verifySignature(bytes, readFileSync(join(out, "latest.json.sig"), "utf8"), publicKey)).toBe(true);
    return JSON.parse(bytes.toString()) as { version: string; platforms: Record<string, { url: string; size: number; sha256: string }> };
  }
  const stem = "Orthodox-Prayer-Toolkit-Native-1.2.3";

  it("is signed as the bridge and the app check it", () => {
    const manifest = release("mac", [`${stem}-macos-aarch64.tar.gz`, `${stem}-macos-x86_64.tar.gz`]);
    expect(Object.keys(manifest.platforms).sort()).toEqual(["macos-aarch64", "macos-x86_64"]);
  });

  it("lists the Windows installer beside the updater's archive", () => {
    const setup = `${stem}-windows-x86_64-setup.exe`;
    const manifest = release("win", [`${stem}-windows-x86_64.zip`, `${stem}-linux-x86_64.tar.gz`, setup]);
    const entry = manifest.platforms["windows-x86_64-setup"]!;
    expect(entry.url).toMatch(new RegExp(`^https://github.com/.+/releases/download/v1\\.2\\.3/${setup}$`));
    expect(entry.size).toBe(setup.length);
    expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.platforms["windows-x86_64"]!.url).toContain(".zip");
  });

  it("leaves no manifest behind with the wrong key", () => {
    const out = join(work, "wrong");
    mkdirSync(out);
    writeFileSync(join(out, `${stem}-macos-aarch64.tar.gz`), "x");
    const other = join(work, "other.secret");
    writeFileSync(other, randomBytes(32).toString("base64"));
    const done = spawnSync(process.execPath, [script, "1.2.3", out], { env: { ...env, UPDATE_KEY: other }, encoding: "utf8" });
    expect(done.status).not.toBe(0);
    expect(() => readFileSync(join(out, "latest.json"))).toThrow();
  });
});
