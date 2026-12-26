/**
 * A translator's walk, with the model and without: a German text, a Greek one
 * with lines too many or too few, and one "Pair in order from here on" for each
 * fault. The numbers in brackets say which lines belong together.
 */
import { expect, type App } from "nsh/test";
import { readFile } from "fs/promises";
import { fill, otherLanguage } from "./helpers";

const GERMAN = ["Eins (1).", "Zwei (2).", "Drei (3).", "Vier (4).", "Fünf (5).", "Sechs (6).", "Sieben (7)."];
const greek = (numbers: number[]) => numbers.map((n) => (n ? `Στίχος (${n}).` : "Περισσόν."));

/** `presses`: the German line, then the Greek one it is to take, both by number. */
export const FAULTS = [
  { name: "a line too many at the top", greek: [0, 1, 2, 3, 4, 5, 6, 7], presses: [[1, 1]] },
  { name: "a line too many in the middle", greek: [1, 2, 3, 0, 4, 5, 6, 7], presses: [[4, 4]] },
  { name: "a line too many, then one missing", greek: [1, 2, 0, 3, 4, 6, 7], presses: [[3, 3], [6, 6]] },
] as const;

export async function translate(
  app: App,
  dir: string,
  fault: (typeof FAULTS)[number],
  sorted: (app: App) => Promise<void>,
  /** After each choice, by its number from 0. */
  chosen: (app: App, choice: number) => Promise<void> = async () => {},
  /** After the translation is in: its pairs are checked on the side. */
  added: (app: App) => Promise<void> = sorted,
): Promise<void> {
  const lines = greek([...fault.greek]);
  const add = async (text: string) => {
    await app.type("id:import-text", text);
    await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
  };
  await app.press("role:button[Library menu]");
  await app.press("text:Import…");
  await app.waitFor("id:import-text");
  await add(GERMAN.join("\n\n"));
  await app.press("id:import-submit");
  await app.waitFor("id:import-workspace", { timeout: 20_000 });
  await sorted(app);
  await app.press("id:add-language");
  await add(lines.join("\n\n"));
  await app.press("id:import-language");
  await otherLanguage(app);
  await app.type("Language code", "el");
  await app.waitUntil(() => app.enabled("id:import-submit"), { timeout: 20_000 });
  await app.press("id:import-submit");
  await app.waitUntil(() => !app.shows("id:import-text"), { timeout: 10_000 });
  await added(app);

  /** The source column numbers the second text on from the first. */
  const numbered = (i: number) => `${GERMAN.length + i + 1}: ${lines[i]!}`;
  /** Which Greek line stands beside each German one: by order, as the import pairs. */
  const beside = GERMAN.map((_, i) => i);
  for (const [choice, [german, line]] of fault.presses.entries()) {
    const here = beside[german - 1]!;
    const taken = [...fault.greek].indexOf(line);
    // The paragraph that now has this German: its chip says so.
    await app.press(`role:button[Source ${GERMAN.length + here + 1}: ${lines[here]!}]`);
    expect(app.texts("id:paired-with").join(" ")).toBe(GERMAN[german - 1]!);
    await app.press("id:paired-with");
    // Near the window's foot the menu turns upwards once it is measured.
    await app.wait(300);
    await app.press("text:Pair in order from here on");
    // The list of the lines to take alone holds it too; this is the one under "in order".
    await app.waitFor(`text:${numbered(taken)} >> nth=1`);
    await app.press(`text:${numbered(taken)} >> nth=1`);
    for (let i = german - 1; i < GERMAN.length; i++) beside[i] = taken + i - (german - 1);
    await app.wait(300);
    await chosen(app, choice);
  }

  await app.press("id:save-to-library");
  await app.waitFor("id:save-title");
  await fill(app, "id:save-title", "Versatz");
  await fill(app, "id:save-title:v2", "Offset");
  await app.press("id:save-details");
  for (const id of ["id:save-source", "id:save-source:v2"]) await fill(app, id, "Made up for a test");
  for (const id of ["id:save-license", "id:save-license:v2"]) await fill(app, id, "CC0");
  await app.press("id:import-save");
  await app.waitUntil(() => !app.shows("id:import-workspace"), { timeout: 10_000 });
  const prayer = JSON.parse(await readFile(`${dir}/versatz.json`, "utf8"));
  const pairs = prayer.structure
    .map((b: { translations: unknown[] }) => b.translations.map((t) => /\((\d+)\)/.exec(JSON.stringify(t))?.[1] ?? "-"))
    .filter((t: string[]) => t.length === 2);
  // Every German line that has a Greek one has its own.
  expect(pairs).toEqual([1, 2, 3, 4, 5, 6, 7].filter((n) => (fault.greek as readonly number[]).includes(n)).map((n) => [`${n}`, `${n}`]));
}
