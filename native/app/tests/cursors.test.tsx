/**
 * What can be pressed shows the hand, the keyboard's ring and a target of 24:
 * `ui/Pressable` gives all three, so buttons are made with it.
 */
import { expect, test } from "nsh/test";
import { readFile } from "fs/promises";
import { APP, sources } from "./helpers";

const PRESSABLE = /<(BaseButton|BaseSwitch|BaseCheckbox|Radio|Tab)(?=[\s>])/g;

/** The opening tag that begins at `start`. */
function tag(source: string, start: number): string {
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    const c = source[i];
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0 && source[i - 1] !== "=") return source.slice(start, i);
  }
  return source.slice(start);
}

test("every pressable control sets its cursor", async () => {
  const missing: string[] = [];
  let seen = 0;
  for (const path of await sources()) {
    if (!path.endsWith(".tsx")) continue;
    const source = await readFile(`${APP}/src/${path}`, "utf8");
    for (const match of source.matchAll(PRESSABLE)) {
      seen++;
      const opening = tag(source, match.index!);
      // A backdrop closes what lies over it: no button to the eye.
      if (/cursor-|\bchip\b|bg-backdrop/.test(opening)) continue;
      missing.push(`${path}:${source.slice(0, match.index).split("\n").length}`);
    }
  }
  expect(seen > 3).toBe(true);
  expect(missing).toEqual([]);
});

test("only Pressable uses the base button", async () => {
  const others: string[] = [];
  for (const path of await sources()) {
    if (!path.endsWith(".tsx") || path === "ui/Pressable.tsx") continue;
    if (/<BaseButton\b|\bButton\b[^;\n]*from "nsh\/base"/.test(await readFile(`${APP}/src/${path}`, "utf8"))) others.push(path);
  }
  expect(others).toEqual([]);
});
