/** Writing files: create, save, delete. Each asks the user. */
import {
  normalizeFormatVersion,
  prayerFilename,
  prayerIdKey,
  validateForWrite,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";
import * as s from "../schema";
import { defineTool, ToolError, writes } from "../tool";
import { plural, problemsOf } from "../view";
import { assertOneFile, loadPrayer, prayerId, remember, titleOf, type Loaded } from "./shared";

const prayerCreate = defineTool({
  name: "prayer_create",
  title: "Create a prayer",
  description:
    "Add a new Prayer to the Library from Prayer JSON (see the prayer-format resource; check it with prayer_validate first). Writes {id}.json and opens it; never overwrites. Asks the user.",
  input: s.object({ json: s.anyObject({ description: "The whole Prayer." }) }),
  output: s.object({ created: s.string(), title: s.string(), revision: s.string() }),
  annotations: writes(),
  waits: true,
  async run(context, args) {
    const library = context.library();
    const checked = validateForWrite(args.json);
    if (!checked.ok) {
      const problems = problemsOf(args.json, checked.errors).map((e) => `${e.path} ${e.message}`);
      throw new ToolError(`Not a valid Prayer: ${problems.join("; ")}`);
    }
    const prayer = normalizeFormatVersion(checked.prayer);
    const taken = () => context.library().prayers.some((p) => prayerIdKey(p.id) === prayerIdKey(prayer.id));
    const refusal = `"${prayer.id}" is in the Library already; choose another id (existing files are never overwritten)`;
    if (taken()) throw new ToolError(refusal);
    const title = titleOf(context, prayer);
    await context.confirm({
      kind: "create",
      title: "Add a prayer to the Library?",
      message: `An agent wants to create “${title}” as ${prayerFilename(prayer.id)} (${plural(prayer.structure.length, "block")}) in ${library.name}. Its text was handed over by an agent and is not checked against a source.`,
      confirmLabel: "Create",
    });
    if (taken()) throw new ToolError(refusal);
    const written = await context.host.create(prayer);
    if (written.problem) throw new ToolError(written.problem);
    context.host.notify(`Agent created “${title}”`);
    const now = (await loadPrayer(context, prayer.id)).prayer;
    return { created: prayer.id, title, revision: remember(context, now) };
  },
});

const prayerSave = defineTool({
  name: "prayer_save",
  title: "Save prayers",
  description: "Write the unsaved changes of these Prayers to their files. Asks the user.",
  input: s.object({ prayers: s.array(prayerId, { min: 1 }) }),
  output: s.object({ saved: s.array(s.string()), nothing_to_save: s.array(s.string()) }),
  annotations: writes({ destructive: true, idempotent: true }),
  waits: true,
  async run(context, args) {
    const save: { id: string; prayer: Prayer }[] = [];
    const clean: string[] = [];
    const check = (id: string, loaded: Loaded) => {
      if (loaded.diskConflict) {
        throw new ToolError(`The file of "${id}" was ${loaded.diskConflict} outside the app; the user has to decide in the app first`);
      }
      const result = validateForWrite(loaded.prayer);
      if (!result.ok) {
        const problems = problemsOf(loaded.prayer, result.errors).map((e) => `${e.block ?? e.path}: ${e.message}`);
        throw new ToolError(`"${id}" cannot be saved while invalid: ${problems.join("; ")}`);
      }
    };
    for (const id of new Set(args.prayers)) {
      assertOneFile(context, id);
      const loaded = await loadPrayer(context, id);
      if (!loaded.unsaved) clean.push(id);
      else {
        check(id, loaded);
        save.push({ id, prayer: loaded.prayer });
      }
    }
    if (save.length === 0) return { saved: [], nothing_to_save: clean };
    await context.confirm({
      kind: "save",
      title: `Save ${plural(save.length, "prayer")}?`,
      message: "An agent wants to write the unsaved changes to the Library.",
      confirmLabel: "Save",
      items: save.map((p) => ({ label: titleOf(context, p.prayer), detail: prayerFilename(p.prayer.id) })),
    });
    // What is saved is what is there now; it may have changed while the question was open.
    for (const { id } of save) check(id, await loadPrayer(context, id));
    const written = await context.host.save(save.map((p) => p.id));
    if (written.problem) throw new ToolError(written.problem);
    context.host.notify(`Agent saved ${plural(save.length, "prayer")}`);
    return { saved: save.map((p) => p.id), nothing_to_save: clean };
  },
});

const prayerDelete = defineTool({
  name: "prayer_delete",
  title: "Delete a prayer",
  description: "Delete a Prayer's file from the Library (to the Trash where the app can). Always asks the user.",
  input: s.object({ prayer: prayerId }),
  output: s.object({ deleted: s.string() }),
  annotations: writes({ destructive: true }),
  waits: true,
  async run(context, args) {
    const summary = context.library().prayers.find((p) => p.id === args.prayer);
    if (!summary) throw new ToolError(`No Prayer "${args.prayer}" in the Library. library_list shows the ids.`);
    assertOneFile(context, args.prayer);
    const loaded = await context.host.load(args.prayer);
    const unsaved = loaded !== null && "unsaved" in loaded && loaded.unsaved;
    await context.confirm({
      kind: "delete",
      title: "Delete this prayer?",
      message: `An agent wants to delete “${summary.title || summary.id}”.${unsaved ? " Its unsaved changes are lost." : ""}`,
      confirmLabel: "Delete",
    });
    const written = await context.host.remove(args.prayer);
    if (written.problem) throw new ToolError(written.problem);
    context.host.notify(`Agent deleted “${summary.title || summary.id}”`);
    return { deleted: args.prayer };
  },
});

export const fileTools = [prayerCreate, prayerSave, prayerDelete];
