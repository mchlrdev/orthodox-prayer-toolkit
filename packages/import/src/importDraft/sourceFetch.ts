/**
 * Fetch a web page for the import (where no CORS or cookies apply: Electron's
 * main process, the native app). Only http(s), text responses, size-capped.
 */

import type { FetchedSource } from "../host";

export const SOURCE_FETCH_MAX_BYTES = 8 * 1024 * 1024;
/** A book as PDF is larger than any page of text. */
export const PDF_FETCH_MAX_BYTES = 64 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

/** Bytes of a page in the charset its server named. */
export type Decode = (bytes: Uint8Array, charset: string) => string;

/** `TextDecoder`, UTF-8 for a charset it does not know. */
const decodeText: Decode = (bytes, charset) => {
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset);
  } catch {
    decoder = new TextDecoder("utf-8");
  }
  return decoder.decode(bytes);
};

export function isFetchableUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export async function fetchSource(
  raw: string,
  fetchImpl: typeof fetch = fetch,
  decode: Decode = decodeText,
  /** `pdf`: a PDF is handed back as its bytes, where the app can read it as a file. */
  options: { pdf?: boolean } = {},
): Promise<FetchedSource> {
  if (!isFetchableUrl(raw)) throw new Error("Only http and https addresses can be imported");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(raw, {
      signal: controller.signal,
      redirect: "follow",
      credentials: "omit",
      headers: { Accept: `text/html,application/xhtml+xml,text/plain;q=0.9${options.pdf ? ",application/pdf;q=0.9" : ""}` },
    });
    if (!res.ok) throw new Error(`The page answered ${res.status}`);
    const contentType = res.headers.get("content-type") ?? "";
    const address = res.url || raw;
    const pdf =
      /^application\/pdf/i.test(contentType) ||
      (/^application\/octet-stream/i.test(contentType) && new URL(address).pathname.toLowerCase().endsWith(".pdf"));
    if (pdf && options.pdf) {
      return { url: address, contentType, text: "", pdf: new Uint8Array(await res.arrayBuffer()) };
    }
    if (contentType && !/^(text\/|application\/xhtml)/i.test(contentType)) {
      throw new Error(`Not a web page (${contentType.split(";")[0]})`);
    }
    const length = Number(res.headers.get("content-length") ?? "0");
    if (length > SOURCE_FETCH_MAX_BYTES) throw new Error("The page is too large");
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > SOURCE_FETCH_MAX_BYTES) throw new Error("The page is too large");
    const charset = /charset=([^;]+)/i.exec(contentType)?.[1]?.trim() ?? "utf-8";
    const text = decode(buf, charset);
    return { url: res.url || raw, contentType, text };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("The page took too long to answer");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
