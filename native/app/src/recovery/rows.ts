/**
 * What the restore dialog offers: one row for each Prayer and each Import
 * draft, made of the copies an app that stopped left of it.
 */
import { Files, Recovery } from "toolkit-native";
import { layoutPathFor } from "@orthodox-prayer-toolkit/core";
import { getLayoutDraft, isLayoutDirty, layoutText, parseLayout } from "@orthodox-prayer-toolkit/editor/layoutDrafts";
import { session } from "../app/store";
import { api } from "../platform/api";
import type { Leftover } from "./copies";
import { workKey, type PrayerData } from "./work";

export type Row = {
  key: string;
  kind: Leftover["kind"];
  path: string;
  title: string;
  time: number;
  /** Oldest first: the last one is what is restored, the others lie under it. */
  copies: Leftover[];
  /** What happened to the Prayer since the last copy was written. */
  since: "saved again since" | "edited again since" | null;
};

/** Rows with newer work are left alone unless the user says so. */
export const checkedAtFirst = (row: Row): boolean => row.since === null;

export const textOf = async (root: string, path: string): Promise<string | null> =>
  (await api.exists(root, path)) ? api.readText(root, path) : null;

export const sameMark = (text: string | null, mark: string | null): boolean => (text === null ? null : Recovery.mark(text)) === mark;

/** The same folder, however it is written. */
export const sameLibrary = (a: string, b: string): boolean =>
  a === b || (Files.realPath(a) !== null && Files.realPath(a) === Files.realPath(b));

/** A copy's text, when it is one to restore over the file (`gone`: there is none). */
export const copyText = (data: PrayerData, gone: boolean) => (data.edited || gone ? data.prayer : null);

/** Whether the Library's files hold all a copy has already: then there is nothing to ask. */
async function onDisk(copy: Leftover): Promise<boolean> {
  if (copy.kind !== "prayer") return false;
  const data = copy.data as PrayerData;
  const disk = await textOf(copy.root, copy.path);
  if (disk === null) return !data.prayer && !data.layout;
  const text = copyText(data, false);
  if (text && !session().holdsPrayer(disk, text)) return false;
  if (!data.layout) return true;
  const read = parseLayout(await textOf(copy.root, layoutPathFor(copy.path)));
  return !read.unreadable && layoutText(data.layout.file) === read.cleanText;
}

/** What the newest copy of a Prayer cannot know. */
async function since(copy: Leftover): Promise<Row["since"]> {
  if (copy.kind !== "prayer") return null;
  const layout = getLayoutDraft(copy.root, copy.path);
  if (session().draftAt(copy.path)?.dirty || (layout && isLayoutDirty(layout))) return "edited again since";
  const data = copy.data as PrayerData;
  const disk = await textOf(copy.root, copy.path);
  if (disk !== null && data.edited && !sameMark(disk, data.base)) return "saved again since";
  if (data.layout && !sameMark(await textOf(copy.root, layoutPathFor(copy.path)), data.layout.base)) return "saved again since";
  return null;
}

const keyOf = (copy: Leftover): string =>
  copy.kind === "prayer" ? workKey("prayer", copy.root, copy.path) : `${workKey("import", copy.root)}\n${copy.id || copy.name}`;

/** The rows of the copies of one Library, and the copies with nothing left in them. */
export async function rowsOf(copies: readonly Leftover[]): Promise<{ rows: Row[]; done: Leftover[] }> {
  const groups = new Map<string, Leftover[]>();
  const done: Leftover[] = [];
  for (const copy of [...copies].sort((a, b) => a.time - b.time)) {
    let held = false;
    try {
      held = await onDisk(copy);
    } catch {
      // A file that cannot be read now: asked.
    }
    if (held) done.push(copy);
    else groups.set(keyOf(copy), [...(groups.get(keyOf(copy)) ?? []), copy]);
  }
  const rows = await Promise.all(
    [...groups].map(async ([key, group]): Promise<Row> => {
      const last = group[group.length - 1]!;
      return {
        key,
        kind: last.kind,
        path: last.path,
        title: last.title,
        time: last.time,
        copies: group,
        since: await since(last).catch(() => null),
      };
    }),
  );
  // The newest first: what "Show more" holds back is the oldest.
  return { rows: rows.sort((a, b) => b.time - a.time), done };
}
