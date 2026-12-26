/**
 * Shared Node filesystem helpers for Electron main and the Vite browser-dev
 * filesystem bridge. Keeps library path confinement in one module.
 */
import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { isSystemName, LIBRARY_GONE_MESSAGE } from "@orthodox-prayer-toolkit/core";

function withTrailingSep(absolute: string): string {
  return absolute.endsWith(sep) ? absolute : absolute + sep;
}

/** Lexical + symlink-aware check: `absolutePath` must stay under `root`. */
export function isUnderRoot(root: string, absolutePath: string): boolean {
  const normalizedRoot = resolve(root);
  const normalizedPath = resolve(absolutePath);
  const rootPrefix = withTrailingSep(normalizedRoot);

  if (
    normalizedPath !== normalizedRoot &&
    !normalizedPath.startsWith(rootPrefix)
  ) {
    return false;
  }

  let realRoot = normalizedRoot;
  try {
    if (existsSync(normalizedRoot)) {
      realRoot = realpathSync(normalizedRoot);
    }
  } catch {
    /* use lexical root */
  }

  let probe = normalizedPath;
  while (!existsSync(probe)) {
    const parent = dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }

  let realProbe = probe;
  try {
    if (existsSync(probe)) {
      realProbe = realpathSync(probe);
    }
  } catch {
    /* use lexical probe */
  }

  const realRootPrefix = withTrailingSep(realRoot);
  return realProbe === realRoot || realProbe.startsWith(realRootPrefix);
}

/**
 * Resolve `relativePath` under `root`, rejecting escapes (`..`, absolute
 * segments, symlink jumps outside the library).
 */
export function resolveUnderRoot(root: string, relativePath: string): string {
  if (relativePath.includes("\0")) {
    throw new Error(`Invalid path: ${relativePath}`);
  }

  const normalizedRoot = resolve(root);
  // Every way into a Library passes here: a folder that is not there is said,
  // and nothing below it is made (which would make the folder again).
  if (!existsSync(normalizedRoot)) throw new Error(LIBRARY_GONE_MESSAGE);
  const full = resolve(normalizedRoot, relativePath);

  if (!isUnderRoot(normalizedRoot, full)) {
    throw new Error(`Path escapes library root: ${relativePath}`);
  }

  return full;
}

/** Recursively list `.json` files under `root` as posix-style relative paths. */
export function walkJsonFiles(root: string, dir: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    // Listed as `name/`, so that nobody takes the rest for the whole Library.
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") out.push(`${relative(root, dir).split(sep).join("/") || "."}/`);
    return;
  }
  for (const entry of entries) {
    if (isSystemName(entry.name)) continue;
    const full = joinSafe(dir, entry.name);
    if (entry.isDirectory()) {
      walkJsonFiles(root, full, out);
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      out.push(relative(root, full).split(sep).join("/"));
    }
  }
}

function joinSafe(dir: string, name: string): string {
  return resolve(dir, name);
}

function tempPathFor(full: string): string {
  const nonce = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return join(dirname(full), `.${basename(full)}.${nonce}.tmp`);
}

const codeOf = (err: unknown) => (err as NodeJS.ErrnoException).code;

/** `content` in a new file beside `full`, on the disk; no file when that fails. */
function writeTemp(full: string, content: string): string {
  mkdirSync(dirname(full), { recursive: true });
  const tmp = tempPathFor(full);
  try {
    const fd = openSync(tmp, "wx");
    try {
      writeFileSync(fd, content, "utf8");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return tmp;
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

/** Renames `tmp` over `full`; no `tmp` stays when that fails. */
function swap(tmp: string, full: string): void {
  try {
    renameSync(tmp, full);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

/**
 * Write via a temp file in the same folder + rename, so a crash or a full
 * disk never leaves a half-written file in place of the old one.
 */
export function writeFileAtomic(full: string, content: string): void {
  swap(writeTemp(full, content), full);
}

/** Whether the file holds `expected` now (false when it is gone). */
function holds(full: string, expected: string): boolean {
  try {
    return readFileSync(full, "utf8") === expected;
  } catch (err) {
    if (codeOf(err) === "ENOENT") return false;
    throw err;
  }
}

/**
 * Write `content` only while the file still holds `expected` (null: does not
 * exist). Returns false, and writes nothing, when something else changed it.
 * Only the rename lies between the look and the write.
 */
export function replaceFile(full: string, expected: string | null, content: string): boolean {
  if (expected === null) return createFileExclusive(full, content);
  // A deleted file is not recreated, nor the folder it was in.
  if (!existsSync(full)) return false;
  const tmp = writeTemp(full, content);
  try {
    if (!holds(full, expected)) return false;
    renameSync(tmp, full);
    return true;
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** Deletes only while the file holds `expected`; false when it changed or is gone. */
export function deleteFileHolding(full: string, expected: string): boolean {
  if (!holds(full, expected)) return false;
  rmSync(full);
  return true;
}

/**
 * `from` takes the name `to` only if nothing has it (false then), for
 * filesystems without hard links (exFAT, some network shares): an empty file
 * reserves the name and `from` is renamed over it.
 */
function claim(from: string, to: string): boolean {
  try {
    closeSync(openSync(to, "wx"));
  } catch (err) {
    if (codeOf(err) === "EEXIST") return false;
    throw err;
  }
  try {
    renameSync(from, to);
    return true;
  } catch (err) {
    rmSync(to, { force: true });
    throw err;
  }
}

/**
 * Gives `from` the name `to` if nothing has it (false then): `link` fails
 * atomically on an existing target. `from` may stay; the caller removes it.
 */
function linkExclusive(from: string, to: string): boolean {
  try {
    linkSync(from, to);
    return true;
  } catch (err) {
    return codeOf(err) === "EEXIST" ? false : claim(from, to);
  }
}

/** Renames a file without ever replacing another one; throws when `to` exists. */
export function renameNoReplace(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  if (!linkExclusive(from, to)) throw new Error(`Target already exists: ${basename(to)}`);
  try {
    // Gone already when the name was claimed instead of linked.
    rmSync(from, { force: true });
  } catch (err) {
    rmSync(to, { force: true });
    throw err;
  }
}

/**
 * Create `full` only if nothing exists there yet (never overwrites, also
 * when a file appears between an exists check and the write). Returns false
 * when the target already exists.
 */
export function createFileExclusive(full: string, content: string): boolean {
  const tmp = writeTemp(full, content);
  try {
    return linkExclusive(tmp, full);
  } finally {
    rmSync(tmp, { force: true });
  }
}
