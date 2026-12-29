// @vitest-environment node
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { downloadAsset, fetchNativeAsset, platformKey } from "../electron/nativeMove/release";

const work = mkdtempSync(join(tmpdir(), "native-release-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const pub = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url").toString("base64");
const signed = (bytes: Buffer, key = privateKey) =>
  sign(null, Buffer.concat([Buffer.from("nsh-updater-manifest\0"), bytes]), key).toString("base64");

const archive = Buffer.from("the new app");
const sha256 = createHash("sha256").update(archive).digest("hex");
const manifest = Buffer.from(
  JSON.stringify({
    id: "the.app",
    version: "0.5.0",
    platforms: { "macos-aarch64": { url: "https://host/x.tar.gz", sha256, size: archive.length } },
  }),
);

const served = (files: Record<string, Buffer | string>) => (async (url: string) => {
  const body = files[url];
  return body === undefined ? new Response(null, { status: 404 }) : new Response(body);
}) as typeof fetch;
const feed = (bytes = manifest, signature = signed(bytes)) =>
  served({ "https://feed/latest.json": bytes, "https://feed/latest.json.sig": signature });
const source = { url: "https://feed/latest.json", publicKey: pub, id: "the.app" };

describe("the native app's signed release", () => {
  it("gives this computer's archive", async () => {
    await expect(fetchNativeAsset(feed(), source, "macos-aarch64")).resolves.toEqual({
      version: "0.5.0",
      url: "https://host/x.tar.gz",
      sha256,
      size: archive.length,
    });
  });

  it("is nothing for a computer it has no archive for", async () => {
    await expect(fetchNativeAsset(feed(), source, "windows-x86_64-setup")).resolves.toBeNull();
  });

  it("refuses a wrong key, a changed manifest and another app's", async () => {
    const other = generateKeyPairSync("ed25519").privateKey;
    await expect(fetchNativeAsset(feed(manifest, signed(manifest, other)), source, "macos-aarch64")).rejects.toThrow(/signature/);
    const changed = Buffer.from(manifest.toString().replace("0.5.0", "9.9.9"));
    await expect(fetchNativeAsset(feed(changed, signed(manifest)), source, "macos-aarch64")).rejects.toThrow(/signature/);
    await expect(fetchNativeAsset(feed(), { ...source, id: "not.it" }, "macos-aarch64")).rejects.toThrow(/another app/);
  });

  it("refuses a plain-HTTP archive and one without a hash", async () => {
    for (const asset of [{ url: "http://host/x", sha256, size: 1 }, { url: "https://host/x", size: 1 }]) {
      const bytes = Buffer.from(JSON.stringify({ id: "the.app", version: "1.0.0", platforms: { "macos-aarch64": asset } }));
      await expect(fetchNativeAsset(feed(bytes), source, "macos-aarch64")).rejects.toThrow();
    }
  });

  it("downloads only what has the manifest's hash and size", async () => {
    const to = join(work, "a.tar.gz");
    const asset = { version: "0.5.0", url: "https://host/x.tar.gz", sha256, size: archive.length };
    const seen: number[] = [];
    await downloadAsset(served({ [asset.url]: archive }), asset, to, (part) => seen.push(part));
    expect(readFileSync(to).equals(archive)).toBe(true);
    expect(seen.at(-1)).toBe(1);
    for (const body of [Buffer.from("the bad app"), archive.subarray(0, 4), Buffer.concat([archive, archive])]) {
      const bad = join(work, "bad");
      await expect(downloadAsset(served({ [asset.url]: body }), asset, bad, () => {})).rejects.toThrow(/damaged/);
      expect(existsSync(bad)).toBe(false);
    }
  });

  it("names the platform as the manifest does", () => {
    expect(platformKey("darwin", "arm64")).toBe("macos-aarch64");
    expect(platformKey("darwin", "x64")).toBe("macos-x86_64");
    expect(platformKey("win32", "x64")).toBe("windows-x86_64-setup");
    expect(platformKey("linux", "x64")).toBe("linux-x86_64");
    expect(platformKey("linux", "arm64")).toBeNull();
    expect(platformKey("win32", "arm64")).toBeNull();
  });
});
