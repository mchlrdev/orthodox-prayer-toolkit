/** The Library's path rules (3.3, 3.4, 8.7, 20.2) against the app's own file layer. */
import { describe, expect, test } from "nsh/test";
import { readFile, writeFile } from "fs/promises";
import "../src/platform/globals";
import { api } from "../src/platform/api";
import { copyLibrary } from "./helpers";

/** A copy of the examples, opened like a recent Library the user chose before. */
async function opened(): Promise<string> {
  const dir = await copyLibrary();
  localStorage.setItem("orthodox-prayer-toolkit.trusted-libraries", JSON.stringify([dir]));
  return api.openLibraryPath(dir);
}

describe("file layer", () => {
  test("a root that was never opened is refused", async () => {
    const dir = await copyLibrary();
    await expect(api.listJsonFiles(dir)).rejects.toThrow("Library root is not open in this session");
    await expect(api.readText(dir, "tropar-prokopios.json")).rejects.toThrow("not open in this session");
  });

  test("no path leaves the Library", async () => {
    const root = await opened();
    expect((await api.listJsonFiles(root)).length).toBeGreaterThan(2);
    for (const path of ["../draussen.json", "a/../../draussen.json", "/etc/hosts", "a\0b.json"]) {
      await expect(api.readText(root, path)).rejects.toThrow(/Path escapes library root|Invalid path/);
      await expect(api.writeText(root, path, "{}")).rejects.toThrow(/Path escapes library root|Invalid path/);
      await expect(api.createText(root, path, "{}")).rejects.toThrow(/Path escapes library root|Invalid path/);
      await expect(api.deleteFile(root, path)).rejects.toThrow(/Path escapes library root|Invalid path/);
      await expect(api.deleteText(root, path, "{}")).rejects.toThrow(/Path escapes library root|Invalid path/);
    }
    await expect(api.renameFile(root, "tropar-prokopios.json", "../weg.json")).rejects.toThrow("escapes library root");
  });

  test("rename refuses a target that is there; reveal refuses a path outside", async () => {
    const root = await opened();
    const before = await readFile(`${root}/ostergebete.json`, "utf8");
    await expect(api.renameFile(root, "tropar-prokopios.json", "ostergebete.json")).rejects.toThrow(
      "Target already exists",
    );
    expect(await readFile(`${root}/ostergebete.json`, "utf8")).toBe(before);
    await expect(api.showItem("/etc/hosts")).rejects.toThrow("Path is not allowed to reveal");
  });

  test("renaming and deleting are the app's own changes; a stranger's write is not", async () => {
    const root = await opened();
    const seen: string[] = [];
    await api.watchLibrary(root);
    // The system may still report the copy just made: listen once that is over.
    await sleep(1500);
    const stop = api.onLibraryChanged((change) => seen.push(...change.paths));
    // Into a folder that is not there yet, as Electron's rename allows.
    await api.renameFile(root, "tropar-prokopios.json", "neu/tropar.json");
    await api.deleteFile(root, "ostergebete.json");
    // Already gone: no error.
    await api.deleteFile(root, "ostergebete.json");
    await sleep(1200);
    expect(seen).toEqual([]);
    await writeFile(`${root}/fremd.json`, "{}");
    await sleep(1200);
    expect(seen).toContain("fremd.json");
    stop();
    await api.watchLibrary(null);
  });
});

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
