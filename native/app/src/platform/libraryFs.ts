/**
 * Path confinement for Library files: the rules of packages/app/nodeFs.ts on
 * nsh's `path` module and the native `realPath`.
 */
import { LIBRARY_GONE_MESSAGE } from "@orthodox-prayer-toolkit/core";
import { dirname, join, resolve } from "path";
import { Files } from "toolkit-native";

// nsh 0.11.0 types `sep` in `path` but exports `undefined` (see nsh-issues.md).
const sep = join("a", "b").charAt(1);

const withTrailingSep = (absolute: string): string => (absolute.endsWith(sep) ? absolute : absolute + sep);

/** Lexical and symlink-aware check: `absolutePath` must stay under `root`. */
export function isUnderRoot(root: string, absolutePath: string): boolean {
  const normalizedRoot = resolve(root);
  const normalizedPath = resolve(absolutePath);
  if (normalizedPath !== normalizedRoot && !normalizedPath.startsWith(withTrailingSep(normalizedRoot))) {
    return false;
  }
  const realRoot = Files.realPath(normalizedRoot) ?? normalizedRoot;
  // The deepest part of the path that exists decides where it really leads.
  let probe = normalizedPath;
  let real = Files.realPath(probe);
  while (real === null) {
    const parent = dirname(probe);
    if (parent === probe) break;
    probe = parent;
    real = Files.realPath(probe);
  }
  const realProbe = real ?? probe;
  return realProbe === realRoot || realProbe.startsWith(withTrailingSep(realRoot));
}

/** Resolve `relativePath` under `root`, rejecting every way out of it. */
export function resolveUnderRoot(root: string, relativePath: string): string {
  if (relativePath.includes("\0")) throw new Error(`Invalid path: ${relativePath}`);
  const normalizedRoot = resolve(root);
  // Every way into a Library passes here: a folder that is not there is said,
  // and nothing below it is made (which would make the folder again).
  if (Files.realPath(normalizedRoot) === null) throw new Error(LIBRARY_GONE_MESSAGE);
  const full = resolve(normalizedRoot, relativePath);
  if (!isUnderRoot(normalizedRoot, full)) throw new Error(`Path escapes library root: ${relativePath}`);
  return full;
}
