/**
 * The browser globals the shared code reaches for, as small as it needs them.
 * Import this before anything from packages/editor.
 */
import { platform } from "nsh";
import { localStorageMirror } from "./localStorage";

function deepClone<T>(value: T, seen = new Map<object, unknown>()): T {
  if (value === null || typeof value !== "object") return value;
  const known = seen.get(value as object);
  if (known) return known as T;
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    seen.set(value, out);
    for (const item of value) out.push(deepClone(item, seen));
    return out as T;
  }
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (value instanceof Uint8Array) return value.slice() as T;
  if (value instanceof Map) {
    return new Map([...value].map(([k, v]) => [deepClone(k, seen), deepClone(v, seen)])) as T;
  }
  if (value instanceof Set) return new Set([...value].map((v) => deepClone(v, seen))) as T;
  const out: Record<string, unknown> = {};
  seen.set(value as object, out);
  for (const key of Object.keys(value as object)) {
    out[key] = deepClone((value as Record<string, unknown>)[key], seen);
  }
  return out as T;
}

/** The text surface's selection, for the session code (`setSelectionSource`). */
export const editorProbe = {
  selection: "",
};

const global = globalThis as unknown as Record<string, unknown>;
global.structuredClone ??= deepClone;
global.localStorage ??= localStorageMirror;
global.navigator ??= { platform: platform.os === "macos" ? "MacIntel" : platform.os, userAgent: "" };
global.document ??= {
  activeElement: null,
  // Libraries that see a `document` probe it (docx's setImmediate polyfill).
  createElement: () => ({}),
};
