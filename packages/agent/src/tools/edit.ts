/** Changing Prayers as unsaved edits, and taking a step back. */
import { leftOutOfUndo, undoChange, type Prayer } from "@orthodox-prayer-toolkit/core";
import { applyOps, editOp, type EditOp } from "../ops";
import * as s from "../schema";
import { defineTool, ToolError, writes, type AgentStep, type ToolContext } from "../tool";
import { compactBlock, diffBlocks, plural, revisionOf, touched } from "../view";
import { assertOneFile, errorsOf, loadPrayer, prayerId, problem, remember, titleOf } from "./shared";

const MAX_LISTED = 50;

/** Why an edit on `revision` is refused: what changed since, so it can be redone. */
function stale(context: ToolContext, prayer: Prayer, revision: string): ToolError {
  const current = remember(context, prayer);
  const was = context.recall(revision);
  let what = "Read it again with prayer_read.";
  if (was) {
    const diff = diffBlocks(was, prayer);
    const changed = new Set([...diff.changed, ...diff.added]);
    what = `Changed since then: ${JSON.stringify({
      blocks: prayer.structure.filter((b) => changed.has(b.id)).slice(0, MAX_LISTED).map((b) => compactBlock(b)),
      removed: diff.removed,
      moved: diff.moved,
    })}`;
  }
  return new ToolError(
    `"${prayer.id}" changed since you read it (your revision ${revision}, now ${current}); nothing was changed. ${what}`,
  );
}

function change(context: ToolContext, prayer: Prayer, revision: string, ops: EditOp[]): Prayer {
  if (revisionOf(prayer) !== revision) throw stale(context, prayer, revision);
  return applyOps(prayer, ops);
}

const result = s.object(
  {
    prayer: s.string(),
    revision: s.string(),
    blocks: s.array(s.anyObject()),
    added: s.array(s.string()),
    removed: s.array(s.string()),
    errors: s.array(problem),
    warnings: s.array(problem),
  },
  { open: true },
);

/** The new state of the Blocks an edit touched. */
function changes(context: ToolContext, before: Prayer, after: Prayer) {
  const diff = diffBlocks(before, after);
  const listed = new Set([...diff.changed, ...diff.added]);
  return {
    prayer: after.id,
    revision: remember(context, after),
    blocks: after.structure.filter((b) => listed.has(b.id)).slice(0, MAX_LISTED).map((b) => compactBlock(b)),
    ...(listed.size > MAX_LISTED ? { more_blocks: listed.size - MAX_LISTED } : {}),
    added: diff.added,
    removed: diff.removed,
    ...(diff.moved.length > 0 ? { moved: diff.moved } : {}),
    ...errorsOf(after),
  };
}

/** How much a change is, on screen. */
const changed = (blocks: number): string => (blocks > 0 ? plural(blocks, "block") : "the prayer details");

function summary(steps: { before: Prayer; after: Prayer }[]): string {
  const blocks = steps.reduce((n, s) => n + touched(diffBlocks(s.before, s.after)), 0);
  return `Agent changed ${changed(blocks)}${steps.length > 1 ? ` in ${plural(steps.length, "prayer")}` : ""}`;
}

function record(context: ToolContext, id: string, step: AgentStep): void {
  const steps = context.steps.get(id) ?? { done: [], undone: [] };
  steps.done.push(step);
  steps.undone = [];
  if (steps.done.length > 100) steps.done.shift();
  context.steps.set(id, steps);
}

/** Take the agent's last step back, or forward, if nothing happened after it. */
export async function stepAgent(
  context: ToolContext,
  id: string,
  direction: "undo" | "redo",
): Promise<{ before: Prayer; after: Prayer; outside: boolean }> {
  assertOneFile(context, id);
  const { prayer } = await loadPrayer(context, id);
  const steps = context.steps.get(id);
  const from = direction === "undo" ? steps?.done : steps?.undone;
  const to = direction === "undo" ? steps?.undone : steps?.done;
  const step = from?.[from.length - 1];
  const expected = step && (direction === "undo" ? step.after : step.before);
  if (!step || !expected || revisionOf(prayer) !== revisionOf(expected)) {
    throw new ToolError(
      step
        ? `The last change of "${id}" is not yours any more (it was edited, undone or changed outside the app); nothing was ${direction === "undo" ? "undone" : "redone"}.`
        : `There is no change of yours to ${direction} in "${id}".`,
    );
  }
  const outside = (await context.host.step(id, direction))?.outside === true;
  // A change from outside came off the list: the agent's own step is still there.
  if (!outside) {
    from!.pop();
    to!.push(step);
  }
  const now = (await loadPrayer(context, id)).prayer;
  return { before: prayer, after: now, outside };
}

const prayersEdit = defineTool({
  name: "prayers_edit",
  title: "Edit prayers",
  description:
    "Change Blocks, details or Variants of one or more Prayers with small operations. All or nothing; one undo step per Prayer; checked against the schema. Changes stay unsaved in the app (prayer_save writes them). Needs the revision from prayer_read; if the user typed meanwhile, the call is refused and says what changed. More than one Prayer, or one the user did not open, asks the user first.",
  input: s.object({
    edits: s.array(
      s.object({
        prayer: prayerId,
        revision: s.string({ description: "From prayer_read or the last edit." }),
        ops: s.array(editOp, { min: 1, max: 500 }),
      }),
      { min: 1, max: 100 },
    ),
  }),
  output: s.object({ changed: s.array(result), unchanged: s.array(s.string()), note: s.string() }),
  annotations: writes(),
  waits: true,
  async run(context, args) {
    const ids = args.edits.map((e) => e.prayer);
    if (new Set(ids).size !== ids.length) throw new ToolError("Name each prayer once; put all its ops into one entry");

    // Try everything before anything changes or the user is asked.
    const tried: { id: string; title: string; before: Prayer; after: Prayer }[] = [];
    for (const edit of args.edits) {
      assertOneFile(context, edit.prayer);
      const { prayer } = await loadPrayer(context, edit.prayer);
      const after = change(context, prayer, edit.revision, edit.ops);
      tried.push({ id: edit.prayer, title: titleOf(context, prayer), before: prayer, after });
    }
    const real = tried.filter((t) => t.after !== t.before);
    const unchanged = tried.filter((t) => t.after === t.before).map((t) => t.id);
    if (real.length === 0) return { changed: [], unchanged, note: "Nothing to change." };

    const open = context.host.open();
    if (real.length > 1 || real[0]!.id !== open?.id || open.openedByAgent) {
      const blocks = real.reduce((n, t) => n + touched(diffBlocks(t.before, t.after)), 0);
      await context.confirm({
        kind: "edit",
        title: `Change ${plural(real.length, "prayer")}?`,
        message: `An agent wants to change ${changed(blocks)}. The changes stay unsaved until you save them; Undo takes them back.`,
        confirmLabel: "Change",
        items: real.map((t) => ({ label: t.title, detail: changed(touched(diffBlocks(t.before, t.after))) })),
      });
      context.host.accept(real.map((t) => t.id));
    }

    // The user may have typed meanwhile: each change is made again on what is there now.
    const steps: { id: string; before: Prayer; after: Prayer }[] = [];
    const wanted = new Set(real.map((t) => t.id));
    await context.host.edit(
      args.edits
        .filter((edit) => wanted.has(edit.prayer))
        .map((edit) => ({
          id: edit.prayer,
          apply: (current: Prayer) => {
            const after = change(context, current, edit.revision, edit.ops);
            steps.push({ id: edit.prayer, before: current, after });
            return after;
          },
        })),
    );
    for (const step of steps) record(context, step.id, step);
    context.host.notify(summary(steps), () => void undoSteps(context, steps));
    return {
      changed: steps.map((step) => changes(context, step.before, step.after)),
      unchanged,
      note: "Unsaved. Ask the user, or call prayer_save, to write the files.",
    };
  },
});

/** The toast's Undo: these steps only, not ones that came after. */
async function undoSteps(context: ToolContext, steps: { id: string; after: Prayer }[]): Promise<void> {
  const left = await undoChange(steps, async ({ id, after }) => {
    const last = context.steps.get(id)?.done.at(-1);
    return last?.after === after && !(await stepAgent(context, id, "undo")).outside;
  });
  if (left.length > 0) context.host.notify(leftOutOfUndo(left.map((s) => s.id)));
}

const stepInput = s.object({ prayer: prayerId });

function stepTool(direction: "undo" | "redo") {
  return defineTool({
    name: `prayer_${direction}`,
    title: direction === "undo" ? "Undo my change" : "Redo my change",
    description:
      direction === "undo"
        ? "Take back your last prayers_edit step of one Prayer. Refused when the last change is not yours."
        : "Do again what prayer_undo took back. Refused when something else happened since.",
    input: stepInput,
    output: result,
    annotations: writes(),
    waits: true,
    async run(context, args) {
      const { before, after, outside } = await stepAgent(context, args.prayer, direction);
      // The app's own Undo says what was taken back: no second toast.
      if (outside) {
        return { ...changes(context, before, after), note: "This took back a change made outside the app, not yours." };
      }
      context.host.notify(`Agent ${direction === "undo" ? "undid" : "redid"} its change`);
      return changes(context, before, after);
    },
  });
}

export const editTools = [prayersEdit, stepTool("undo"), stepTool("redo")];
