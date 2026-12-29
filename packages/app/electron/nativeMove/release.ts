/**
 * The native app's release, trusted as its own updater trusts it: `latest.json`
 * signed with the key of native/app/nsh.json, and an archive with the hash and
 * size the manifest names.
 */
import { createHash, createPublicKey, verify } from "node:crypto";
import { closeSync, openSync, rmSync, writeSync } from "node:fs";

export type ReleaseSource = { url: string; publicKey: string; id: string };
export type NativeAsset = { version: string; url: string; sha256: string; size: number };

/** nsh-updater signs this prefix together with the manifest's bytes. */
const CONTEXT = Buffer.from("nsh-updater-manifest\0");

export function verifySignature(bytes: Buffer, signature: string, publicKey: string): boolean {
  const key = createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(publicKey, "base64").toString("base64url") },
    format: "jwk",
  });
  return verify(null, Buffer.concat([CONTEXT, bytes]), key, Buffer.from(signature.trim(), "base64"));
}

/** The manifest's name of this computer; null where there is no native app. */
export function platformKey(platform: string, arch: string): string | null {
  if (platform === "darwin") return arch === "arm64" ? "macos-aarch64" : "macos-x86_64";
  if (arch !== "x64") return null;
  // Windows takes the installer, which the manifest lists beside the updater's archive.
  if (platform === "win32") return "windows-x86_64-setup";
  return platform === "linux" ? "linux-x86_64" : null;
}

async function get(fetchFn: typeof fetch, url: string): Promise<Response> {
  const response = await fetchFn(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}

export async function fetchNativeAsset(
  fetchFn: typeof fetch,
  source: ReleaseSource,
  key: string,
): Promise<NativeAsset | null> {
  const bytes = Buffer.from(await (await get(fetchFn, source.url)).arrayBuffer());
  const signature = await (await get(fetchFn, `${source.url}.sig`)).text();
  if (!verifySignature(bytes, signature, source.publicKey)) {
    throw new Error("The release's signature does not match");
  }
  const manifest = JSON.parse(bytes.toString("utf8")) as {
    id?: unknown;
    version?: unknown;
    platforms?: Record<string, { url?: unknown; sha256?: unknown; size?: unknown }>;
  };
  if (manifest.id !== source.id) throw new Error("The release is of another app");
  const asset = manifest.platforms?.[key];
  if (!asset) return null;
  const { url, sha256, size } = asset;
  if (typeof url !== "string" || typeof sha256 !== "string" || typeof size !== "number" || typeof manifest.version !== "string") {
    throw new Error("The release's entry is incomplete");
  }
  const absolute = new URL(url, source.url);
  if (absolute.protocol !== "https:") throw new Error("The release's download is not over HTTPS");
  return { version: manifest.version, url: absolute.href, sha256, size };
}

/** Writes the archive to `to`; it stays only when size and hash are right. */
export async function downloadAsset(
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>,
  asset: NativeAsset,
  to: string,
  progress: (part: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetchFn(asset.url, { signal });
  if (!response.ok || !response.body) throw new Error(`The download answered ${response.status}`);
  const hash = createHash("sha256");
  const file = openSync(to, "w");
  let received = 0;
  let whole = false;
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      signal?.throwIfAborted();
      received += chunk.length;
      if (received > asset.size) break;
      hash.update(chunk);
      writeSync(file, chunk);
      progress(received / asset.size);
    }
    if (received !== asset.size || hash.digest("hex") !== asset.sha256) {
      throw new Error("The download is damaged");
    }
    whole = true;
  } finally {
    closeSync(file);
    if (!whole) rmSync(to, { force: true });
  }
}
