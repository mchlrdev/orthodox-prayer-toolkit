import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { validate, type Prayer } from "../src/index.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

export const loadJson = (name: string): unknown =>
  JSON.parse(readFileSync(join(fixturesDir, name), "utf8"));

export const loadText = (name: string): string =>
  readFileSync(join(fixturesDir, name), "utf8");

/** A fixture Prayer that must validate. */
export function fixturePrayer(name: string): Prayer {
  const result = validate(loadJson(name));
  if (!result.ok) throw new Error(`${name} is invalid: ${JSON.stringify(result.errors)}`);
  return result.prayer;
}

/** Text files of a zip (DOCX), by name. */
export function unzipTexts(buf: Uint8Array): Record<string, string> {
  const files: Record<string, string> = {};
  const view = Buffer.from(buf);
  let offset = 0;
  while (offset + 30 <= view.length && view.readUInt32LE(offset) === 0x04034b50) {
    const method = view.readUInt16LE(offset + 8);
    const compSize = view.readUInt32LE(offset + 18);
    const nameLen = view.readUInt16LE(offset + 26);
    const extraLen = view.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = view.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const dataStart = nameStart + nameLen + extraLen;
    const data = view.subarray(dataStart, dataStart + compSize);
    files[name] = (method === 0 ? data : inflateRawSync(data)).toString("utf8");
    offset = dataStart + compSize;
  }
  return files;
}
