import { kindDisplayLabel, type DraftChange } from "@orthodox-prayer-toolkit/core";

/** One line per changed block, in everyday words: "Speaker: Priest, Label removed". */
export function changeLines(
  changes: readonly DraftChange[],
  speakerName: (id: string) => string = (id) => id,
): Array<{ block: string; text: string }> {
  const byBlock = new Map<string, string[]>();
  const add = (block: string, text: string) => byBlock.set(block, [...(byBlock.get(block) ?? []), text]);
  for (const c of changes) {
    switch (c.what) {
      case "kind":
        add(c.block, `Kind: ${kindDisplayLabel(c.to)}`);
        break;
      case "speaker":
        add(c.block, c.to ? `Speaker: ${speakerName(c.to)}` : "No speaker");
        break;
      case "text":
        add(c.block, labelRemoved(c) ? "Label removed" : "Text changed");
        break;
      case "note":
        add(c.block, "Inline annotation");
        break;
      case "excluded":
        add(c.block, "Left out");
        break;
      case "included":
        add(c.block, "Restored");
        break;
      case "added":
        add(c.block, "New");
        break;
      case "removed":
        add(c.block, "Removed");
        break;
    }
  }
  return [...byBlock].map(([block, parts]) => ({ block, text: parts.join(", ") }));
}

function labelRemoved(c: Extract<DraftChange, { what: "text" }>): boolean {
  return Boolean(c.to && c.from.endsWith(c.to));
}

/** True when an answer changed wording (not just removed a speaker label). */
export function changedWording(changes: readonly DraftChange[]): boolean {
  return changes.some((c) => c.what === "text" && !labelRemoved(c));
}

/** The banner line for an answer: "2 blocks left out", "3 blocks: Annotation, 1 block: Priest". */
export function changeSummary(
  changes: readonly DraftChange[],
  speakerName: (id: string) => string = (id) => id,
): string {
  const parts: string[] = [];
  // Counted with their noun: a bare "2" reads like the block of that number.
  const blocks = (list: readonly DraftChange[]) => {
    const n = new Set(list.map((c) => c.block)).size;
    return `${n} ${n === 1 ? "block" : "blocks"}`;
  };
  const count = (list: readonly DraftChange[], one: string, many: string) => {
    const n = new Set(list.map((c) => c.block)).size;
    return `${n} ${n === 1 ? one : many}`;
  };
  const of = <W extends DraftChange["what"]>(what: W) =>
    changes.filter((c): c is Extract<DraftChange, { what: W }> => c.what === what);
  const excluded = of("excluded");
  if (excluded.length) parts.push(`${blocks(excluded)} left out`);
  const included = of("included");
  if (included.length) parts.push(`${blocks(included)} restored`);
  const kinds = of("kind");
  if (kinds.length) {
    const to = new Set(kinds.map((c) => c.to));
    parts.push(`${blocks(kinds)}: ${to.size === 1 ? kindDisplayLabel(kinds[0]!.to) : "Kinds changed"}`);
  }
  const speakers = of("speaker");
  if (speakers.length) {
    const to = new Set(speakers.map((c) => c.to ?? ""));
    const only = speakers[0]!.to;
    const said = to.size === 1 && only ? speakerName(only) : to.size === 1 ? "no speaker" : "speakers changed";
    parts.push(`${blocks(speakers)}: ${said}`);
  }
  const texts = of("text");
  if (texts.length) {
    const labels = texts.filter(labelRemoved);
    if (labels.length) parts.push(`${count(labels, "label", "labels")} removed`);
    const edited = texts.filter((c) => !labelRemoved(c));
    if (edited.length) parts.push(`Text changed in ${blocks(edited)}`);
  }
  const notes = of("note");
  if (notes.length) parts.push(count(notes, "inline annotation", "inline annotations"));
  const added = of("added");
  if (added.length) parts.push(`${blocks(added)} added`);
  const removed = of("removed");
  if (removed.length) parts.push(`${blocks(removed)} removed`);
  return parts.join(", ");
}

/**
 * The receipt of an answer that changed one Block, naming it: "Left out block
 * 2", "Block 3: Speaker: Priest". Null when it changed several.
 */
export function changeReceipt(
  changes: readonly DraftChange[],
  speakerName: (id: string) => string,
  blockNumber: (block: string) => string,
): string | null {
  const [line, ...more] = changeLines(changes, speakerName);
  const n = line && more.length === 0 ? blockNumber(line.block) : "";
  if (!line || !n) return null;
  if (line.text === "Left out") return `Left out block ${n}`;
  if (line.text === "Restored") return `Restored block ${n}`;
  return `Block ${n}: ${line.text}`;
}
