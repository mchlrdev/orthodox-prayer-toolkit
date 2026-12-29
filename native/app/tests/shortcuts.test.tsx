/**
 * No shortcut means two things: every chord bound in the sources is bound once,
 * but where the two can never be live together. Read from the sources, as the
 * keymap cannot say what is bound.
 */
import { expect, test } from "nsh/test";
import { readFile } from "fs/promises";
import { APP, sources } from "./helpers";

/** Bound more than once, and why that is one meaning at a time. */
const SHARED: Record<string, number> = {
  // app/commands.ts outside a text; editor/editKeys.ts only with a cell in hand.
  "mod+z": 2,
  "mod+shift+z": 2,
  // The menu of whatever has the focus: a Block (two ways), a page, anything else with one.
  "shift+f10": 4,
  // app/commands.ts binds it; features/blockActions.ts only names it in the Block's menu.
  "mod+shift+p": 2,
};

const CHORD = /["'`]((?:(?:mod|cmd|ctrl|alt|shift)\+)+[a-z0-9,.;/[\]]+|f\d{1,2})["'`]/gi;
/** `shortcut("Mod+Z")` only names a chord; the menu's items send the commands commands.ts binds. */
const hints = /shortcut\([^)]*\)/g;
const comments = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm;

/** A chord with its modifiers in one order. */
const named = (chord: string) => {
  const parts = chord.toLowerCase().split("+");
  return [...parts.slice(0, -1).sort(), parts.at(-1)].join("+");
};

test("no shortcut is bound twice among those that can be live together", async () => {
  const bound = new Map<string, string[]>();
  let menu = "";
  for (const path of await sources()) {
    if (!/\.tsx?$/.test(path)) continue;
    const text = (await readFile(`${APP}/src/${path}`, "utf8")).replace(comments, "").replace(hints, "");
    if (path.endsWith("app/menu.ts")) {
      menu = text;
      continue;
    }
    for (const [, chord] of text.matchAll(CHORD)) bound.set(named(chord!), [...(bound.get(named(chord!)) ?? []), path]);
  }
  const twice = [...bound].filter(([chord, at]) => at.length > (SHARED[chord] ?? 1));
  expect(twice).toEqual([]);
  // The chords are found at all.
  expect(bound.size).toBeGreaterThan(20);

  // A menu item's chord is the one bound to the same command.
  const commands = await readFile(`${APP}/src/app/commands.ts`, "utf8");
  const items = [...menu.matchAll(/item\("[^"]+", "([a-z-]+)", [^,)]+, "([^"]+)"\)/g)];
  expect(items.length).toBeGreaterThan(5);
  for (const [, command, chord] of items) expect(commands).toContain(`"${chord}": "${command}"`);
});
