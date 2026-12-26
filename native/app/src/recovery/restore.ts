/** Carries out "Restore" for one row. */
import { Files } from "toolkit-native";
import { layoutPathFor } from "@orthodox-prayer-toolkit/core";
import { parseLayout } from "@orthodox-prayer-toolkit/editor/layoutDrafts";
import { session } from "../app/store";
import { imports, importing, sourceFiles, type SourceFile } from "../import/store";
import { toast } from "../ui/Feedback";
import type { Leftover } from "./copies";
import { copyText, sameMark, textOf, type Row } from "./rows";
import { resumedFrom, type ImportData, type PrayerData } from "./work";

/**
 * `draft`: there is one now. `used`: the copies whose work is all in it.
 * `waiting`: those whose print layout could not be restored (their text is in
 * the draft), oldest first; what is left of each still waits.
 */
export type Restored = { draft: boolean; used: Leftover[]; waiting: Leftover[] };

const NONE: Restored = { draft: false, used: [], waiting: [] };

const notRestored = (title: string, message: string): void =>
  toast({ color: "accent", title, message, autoClose: 15_000 });

/** A layout file that may be written: the text of it, or why the restored layout stays away. */
async function layoutFile(root: string, path: string): Promise<{ text: string | null } | { why: string }> {
  try {
    const text = await textOf(root, layoutPathFor(path));
    return parseLayout(text).readOnly === null ? { text } : { why: "Its layout file is from a newer app." };
  } catch {
    return { why: "Its layout file can’t be read." };
  }
}

async function restorePrayer(row: Row, root: string): Promise<Restored> {
  const disk = await textOf(root, row.path);
  const data = (copy: Leftover) => copy.data as PrayerData;
  const newest = row.copies.filter((c) => copyText(data(c), disk === null)).at(-1);
  const withLayout = row.copies.filter((c) => data(c).layout);
  const newestLayout = withLayout.at(-1);
  const layout = newestLayout ? data(newestLayout).layout! : null;
  const file = layout ? await layoutFile(root, row.path) : null;
  // Another Library was opened meanwhile: nothing of this one goes into it.
  if (session().library?.root !== root) return NONE;

  const usable = file && "text" in file ? file : null;
  // Without a Prayer to hold them, layout settings have no draft to live in.
  const noPrayer = !newest && !session().prayerIn(disk) && !session().draftAt(row.path);
  if (noPrayer) {
    notRestored("Not restored", `“${row.title}” can’t be read. The changes are kept.`);
    return NONE;
  }
  const draft = session().restoreUnsaved(row.path, disk, {
    // Each copy with its own id: a File name not saved yet is part of the work.
    versions: row.copies.map((c) => ({
      text: copyText(data(c), disk === null) ?? undefined,
      layout: usable ? data(c).layout?.file : undefined,
    })),
    asBefore: (text) => (newest ? sameMark(text, data(newest).base) : true),
    base: newest ? data(newest).base : null,
    layoutFile: layout && usable ? { disk: usable.text, asBefore: sameMark(usable.text, layout.base), base: layout.base } : undefined,
  });
  // No draft holds the work: no copy of it counts as used.
  if (!draft) return NONE;
  if (!layout || usable) return { draft: true, used: row.copies, waiting: [] };
  notRestored("Print layout not restored", `“${row.title}”: ${(file as { why: string }).why} The changes are kept.`);
  return { draft: true, used: row.copies.filter((c) => !withLayout.includes(c)), waiting: withLayout };
}

function restoreImport(row: Row): Restored {
  if (importing()) {
    notRestored("Import not restored", "Another import is open. Save or discard it, then restore this one.");
    return NONE;
  }
  const copy = row.copies.at(-1)!;
  const { draft, corrections, files } = copy.data as ImportData;
  const there = ([, file]: [string, SourceFile]) => Files.realPath(file.path) !== null;
  const here = Object.entries(files).filter(there);
  resumedFrom(copy.id, Object.fromEntries(Object.entries(files).filter((f) => !there(f))));
  sourceFiles.set(Object.fromEntries(here));
  imports().draft.resume(draft, corrections as Parameters<ReturnType<typeof imports>["draft"]["resume"]>[1]);
  const missing = draft.sources.filter((s) => files[s.id] && !here.some(([id]) => id === s.id));
  if (missing.length > 0) {
    notRestored(`${missing.map((s) => `“${s.name}”`).join(", ")} is gone`, "The text stays.");
  }
  return { draft: true, used: row.copies, waiting: [] };
}

export const restoreRow = (row: Row, root: string): Promise<Restored> | Restored =>
  row.kind === "prayer" ? restorePrayer(row, root) : restoreImport(row);
