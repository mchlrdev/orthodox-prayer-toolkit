/**
 * A Prayer of the Library as it is now, for whoever acts on it without opening
 * it (the chat, agents): the open draft's, else its file's. Never the file
 * while a draft holds other work.
 */
import type { Prayer, ValidationError } from "@orthodox-prayer-toolkit/core";
import { readPrayerText } from "../catalog";
import type { PrayerToolkitApi } from "../host";
import type { DiskConflict, SessionDraft } from "./types";

export type LibraryPrayer =
  | { prayer: Prayer; unsaved: boolean; diskConflict?: DiskConflict }
  /** The file is no Prayer, or cannot be read. */
  | { invalid: ValidationError[] };

export async function libraryPrayer(
  api: Pick<PrayerToolkitApi, "readText">,
  root: string,
  path: string,
  draft: SessionDraft | undefined,
  rawStyles: unknown,
): Promise<LibraryPrayer> {
  if (draft) {
    return { prayer: draft.prayer, unsaved: draft.dirty, ...(draft.diskConflict ? { diskConflict: draft.diskConflict } : {}) };
  }
  const no = (message: string): LibraryPrayer => ({ invalid: [{ path: "/", message }] });
  let text: string;
  try {
    text = await api.readText(root, path);
  } catch {
    return no("The file cannot be read");
  }
  const read = readPrayerText(text, rawStyles);
  if (!read.json) return no("The file is not JSON");
  return read.result.ok ? { prayer: read.result.prayer, unsaved: false } : { invalid: read.result.errors };
}
