/** The one table of what each conflict choice does (session/choices.ts), over every cell. */
import { describe, expect, it } from "vitest";
import { choicesFor, type FileState, type Part, type PartState } from "../src/session/choices";

const FILES: FileState[] = ["readable", "gone", "damaged", "newer"];
const PARTS: Part[] = ["text", "layout"];
/** Every state of one part; a conflict is always over unsaved work. */
const states: PartState[] = FILES.flatMap((file) => [
  { file, unsaved: false, conflict: false },
  { file, unsaved: true, conflict: false },
  { file, unsaved: true, conflict: true },
]);
const writable = (state: PartState, trash: boolean) => (state.file === "damaged" ? trash : state.file !== "newer");
/**
 * What cannot happen: a file the app cannot write under unsaved work, and no
 * conflict. (A damaged layout file is the exception: the first change on the
 * pages over it is unsaved, and Save moves the file to the Trash.)
 */
const possible = (part: Part, state: PartState, trash: boolean) =>
  state.conflict || !state.unsaved || writable(state, trash) === true;

const cells = states.flatMap((text) =>
  states.flatMap((layout) =>
    [true, false].flatMap((textTrash) =>
      [true, false].map((layoutTrash) => ({ text, layout, trash: { text: textTrash, layout: layoutTrash } })),
    ),
  ),
).filter((c) => possible("text", c.text, c.trash.text) && possible("layout", c.layout, c.trash.layout));

const name = (c: (typeof cells)[number]) =>
  PARTS.map((p) => `${p} ${c[p].file}${c[p].conflict ? " conflict" : c[p].unsaved ? " unsaved" : ""}${c.trash[p] ? "" : " no Trash"}`).join(", ");

describe("conflict choices, every cell", () => {
  it("covers all states of both parts", () => {
    expect(cells.length).toBeGreaterThan(300);
  });

  it.each(cells.map((c) => [name(c), c] as const))("%s", (_name, cell) => {
    const { write, take, forGood } = choicesFor(cell.text, cell.layout, cell.trash);
    const unsaved = PARTS.filter((p) => cell[p].unsaved);
    const waiting = PARTS.filter((p) => cell[p].conflict);
    if (waiting.length === 0) {
      // Nothing to choose: Save does it, and can.
      expect([write, take]).toEqual([[], []]);
      for (const p of unsaved) expect(writable(cell[p], cell.trash[p])).toBe(true);
      return;
    }
    // Every unsaved part has a way out, and at least one choice is there.
    expect(write.length + take.length).toBeGreaterThan(0);
    for (const p of waiting) expect(write.includes(p) || take.includes(p), p).toBe(true);
    // No choice refuses after the press.
    for (const p of write) expect(writable(cell[p], cell.trash[p]), p).toBe(true);
    for (const p of unsaved) if (writable(cell[p], cell.trash[p])) expect(write, p).toContain(p);
    // No choice drops work that was not given up: only what waits, unless the
    // text's file holds no Prayer to take, and the whole version goes.
    const whole = take.includes("text") && cell.text.file !== "readable";
    expect(take).toEqual(whole ? unsaved : take.filter((p) => waiting.includes(p)));
    // A damaged file the app can move away is never "used".
    for (const p of take) if (!whole) expect(cell[p].file === "damaged" && cell.trash[p], p).toBe(false);
    // Said before it happens where no Undo brings it back.
    const lost = take.some((p) => cell[p].file === "damaged" || cell[p].file === "newer") || (whole && cell.text.file === "gone");
    expect(forGood).toBe(lost);
  });
});
