import * as fs from "node:fs";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteFileHolding, renameNoReplace, replaceFile, writeFileAtomic } from "../nodeFs";

vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  return { ...real, fsyncSync: vi.fn(real.fsyncSync), linkSync: vi.fn(real.linkSync) };
});

afterEach(() => vi.clearAllMocks());

const folder = () => mkdtempSync(join(tmpdir(), "ptk-safe-"));
const noLinks = () =>
  vi.mocked(fs.linkSync).mockImplementationOnce(() => {
    throw Object.assign(new Error("no hard links"), { code: "ENOTSUP" });
  });

describe("writing", () => {
  it("puts the new text on the disk before the rename", () => {
    const file = join(folder(), "a.json");
    writeFileAtomic(file, "new");
    expect(fs.fsyncSync).toHaveBeenCalled();
    expect(readFileSync(file, "utf8")).toBe("new");
  });

  it("compares after the new text is written", () => {
    const dir = folder();
    const file = join(dir, "a.json");
    writeFileSync(file, "read");
    // Someone else writes while the new text goes to the disk.
    vi.mocked(fs.fsyncSync).mockImplementationOnce(() => writeFileSync(file, "theirs"));
    expect(replaceFile(file, "read", "mine")).toBe(false);
    expect(readFileSync(file, "utf8")).toBe("theirs");
    expect(readdirSync(dir)).toEqual(["a.json"]);
  });
});

describe("renameNoReplace", () => {
  it.each([["with hard links", () => undefined], ["without hard links", noLinks]])("%s", (_name, arrange) => {
    const dir = folder();
    const [a, b] = [join(dir, "a.json"), join(dir, "b.json")];
    writeFileSync(a, "a");
    writeFileSync(b, "b");
    arrange();
    expect(() => renameNoReplace(a, b)).toThrow("b.json");
    expect([readFileSync(a, "utf8"), readFileSync(b, "utf8")]).toEqual(["a", "b"]);
    fs.rmSync(b);
    arrange();
    renameNoReplace(a, b);
    expect(readdirSync(dir)).toEqual(["b.json"]);
    expect(readFileSync(b, "utf8")).toBe("a");
  });
});

describe("deleteFileHolding", () => {
  it("deletes only while the file holds the expected text", () => {
    const file = join(folder(), "a.json");
    writeFileSync(file, "theirs");
    expect(deleteFileHolding(file, "read")).toBe(false);
    expect(deleteFileHolding(file, "theirs")).toBe(true);
    expect(deleteFileHolding(file, "theirs")).toBe(false);
  });
});
