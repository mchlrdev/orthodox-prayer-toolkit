import {
  isPrayerFilename,
  prayerFilename,
  validate,
} from "@orthodox-prayer-toolkit/core";
import { forgetLayout } from "../layoutDrafts";
import { layoutNotice, setAsideLayout } from "./persistPrayer";
import { fileStem, prayerName } from "./names";
import type { PrayerToolkitApi } from "../host";
import type { CatalogEntry } from "../catalog";
import {
  evictPreviousClean,
  putPrayerFromText,
} from "./operations";
import { prayerFileText } from "./persistPrayer";
import { plainProblem } from "../plainProblem";
import { plainError } from "./plainError";
import type { PrayerSessionState, SessionOpResult } from "./types";

export type ImportedPrayerPath =
  | { ok: true; path: string; id: string | null }
  | { ok: false; message: string };

function fileBasename(path: string): string {
  return path.replace(/\\/g, "/").split("/").pop() ?? path;
}

function parseJson(text: string): unknown | null {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function prayerIdFromText(content: string): string | null {
  const data = parseJson(content);
  if (typeof data !== "object" || data === null || !("id" in data)) {
    return null;
  }
  return typeof data.id === "string" && data.id.length > 0 ? data.id : null;
}

function isFlatPrayerPath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  if (normalized.includes("/")) return false;
  return isPrayerFilename(normalized);
}

/** Target `{id}.json` in the library root, or the source basename if no id. */
export function resolveImportedPrayerPath(
  sourceName: string,
  content: string,
): ImportedPrayerPath {
  const sourceBase = fileBasename(sourceName);
  const id = prayerIdFromText(content);
  const path = id ? prayerFilename(id) : sourceBase;
  if (!isFlatPrayerPath(path)) {
    return {
      ok: false,
      message: `Cannot import “${sourceBase}” as a prayer file.`,
    };
  }
  return { ok: true, path, id };
}

/** Save the complete prayer JSON (disk bytes, or the unsaved draft). */
export async function exportPrayerFile(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  entry: CatalogEntry,
): Promise<SessionOpResult & { exportedPath: string | null | false }> {
  if (!state.catalog) {
    return { state, notices: [], exportedPath: false };
  }

  let content: string;
  const draft = state.drafts[entry.path];
  if (draft?.dirty) {
    content = prayerFileText(draft.prayer);
  } else {
    try {
      content = await api.readText(state.catalog.root, entry.path);
    } catch (err) {
      return {
        state,
        notices: [
          {
            color: "accent",
            title: "Could not save the copy",
            message: plainError(err),
          },
        ],
        exportedPath: false,
      };
    }
  }

  const name = entry.id ? prayerFilename(entry.id) : fileBasename(entry.path);
  try {
    const path = await api.saveExport(name, content);
    return {
      state,
      notices: path
        ? [{ color: "dark", title: "Copy saved", message: path }]
        : [],
      exportedPath: path,
    };
  } catch (err) {
    return {
      state,
      notices: [
        {
          color: "accent",
          title: "Could not save the copy",
          message: plainError(err, "This folder cannot be written to."),
        },
      ],
      exportedPath: false,
    };
  }
}

function blankTitle(content: string): string | null {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    return null;
  }
  const read = validate(data);
  const problem = read.ok ? read.warnings.find((w) => w.code === "title-blank") : undefined;
  return read.ok && problem ? plainProblem(problem, { prayer: read.prayer }) : null;
}

/** Copy a picked prayer JSON into the open library without rewriting it. */
export async function importPrayerFile(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };

  let picked: { name: string; content: string } | null;
  try {
    picked = await api.pickPrayerJson();
  } catch (err) {
    return {
      state,
      notices: [{ color: "accent", title: "Import failed", message: plainError(err) }],
    };
  }
  if (!picked) return { state, notices: [] };
  return importPrayerText(state, api, picked.name, picked.content);
}

/** The same for a file already read: `name` is its file name. Never overwrites. */
export async function importPrayerText(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  name: string,
  content: string,
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };
  const target = resolveImportedPrayerPath(name, content);
  if (!target.ok) {
    return {
      state,
      notices: [
        {
          color: "accent",
          title: "Cannot import",
          message: target.message,
        },
      ],
    };
  }

  const existingByPath = state.catalog.entries.find(
    (e) => e.path === target.path,
  );
  const existingById = target.id
    ? state.catalog.entries.find((e) => e.id === target.id)
    : undefined;
  if (existingByPath || existingById) {
    const clash = existingByPath ?? existingById!;
    return {
      state,
      notices: [
        {
          color: "accent",
          title: "Already in the Library",
          message: `“${prayerName(state, clash.path)}” has this file name.`,
        },
      ],
    };
  }

  // What cannot be read is copied as it is; an empty title is not taken in.
  const blank = blankTitle(content);
  if (blank) return { state, notices: [{ color: "accent", title: "Cannot import", message: blank }] };

  let leftBehind: string | null = null;
  try {
    // A layout left behind under this name is not this Prayer's.
    if (!(await api.exists(state.catalog.root, target.path))) {
      leftBehind = await setAsideLayout(api, state.catalog.root, target.path);
      forgetLayout(state.catalog.root, target.path);
    }
    if (!(await api.createText(state.catalog.root, target.path, content))) {
      return {
        state,
        notices: [
          {
            color: "accent",
            title: "Already in the Library",
            message: `“${fileStem(target.path)}” already exists.`,
          },
        ],
      };
    }
  } catch (err) {
    return {
      state,
      notices: [
        {
          color: "accent",
          title: "Import failed",
          message: plainError(err),
        },
      ],
    };
  }

  const opened = putPrayerFromText(
    evictPreviousClean(state, target.path),
    target.path,
    content,
  );
  return {
    state: opened.state,
    notices: [
      { color: "dark", title: "Imported", message: prayerName(opened.state, target.path) },
      ...(leftBehind ? [layoutNotice(leftBehind)] : []),
      ...opened.notices,
    ],
  };
}
