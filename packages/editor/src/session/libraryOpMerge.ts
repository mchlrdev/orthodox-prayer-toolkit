import type { Prayer, PrayerLayoutFile } from "@orthodox-prayer-toolkit/core";
import type { CatalogEntry, LibraryCatalog } from "../catalog";
import { conflicted } from "./conflict";
import { mapHistory, tookOutside } from "./history";
import { setCreateTemplate } from "./kindOps";
import { sameContent } from "./same";
import type {
  PrayerSessionState,
  SessionDraft,
  SessionNotice,
  SessionOpResult,
} from "./types";

/**
 * Apply the result of an async library-file op (templates, styles,
 * migration) to the state as it is *now*, taking only what the op owns:
 * the library file fields of the catalog, catalog entries and drafts the op
 * changed, and the New prayer template stamp. Edits that landed while the op
 * was writing (draft typing, a scan chunk, other ops) are kept.
 *
 * `start` is the state the op ran on, `result` the state it returned. A
 * draft the op rewrote but the user edited meanwhile keeps the edit and
 * takes the op's saved / disk text (so it shows as unsaved, not as an
 * external change); `rebaseDraft` replays the op on that edit (e.g. a kind
 * rename), so saving it later does not undo the op, and on what the Undo list
 * holds (`rebaseLayout`: its print layouts). Where the op also read content
 * from outside that the edit was made without, the user has to choose.
 */
export function mergeLibraryOpResult(
  current: PrayerSessionState,
  start: PrayerSessionState,
  result: PrayerSessionState,
  options: { rebaseDraft?: (prayer: Prayer) => Prayer; rebaseLayout?: (file: PrayerLayoutFile) => PrayerLayoutFile } = {},
): PrayerSessionState {
  const cc = current.catalog;
  const rc = result.catalog;
  if (!cc || !rc || cc.root !== rc.root || result === start) return current;

  const catalog: LibraryCatalog = {
    ...cc,
    // Only an op that wrote it: a rescan in between may have read a newer one.
    manifest: rc.manifest === start.catalog?.manifest ? cc.manifest : rc.manifest,
    libraryStyles: rc.libraryStyles,
    styleErrors: rc.styleErrors,
    libraryStylesRaw: rc.libraryStylesRaw,
    templates: rc.templates,
    templateErrors: rc.templateErrors,
    templatesRaw: rc.templatesRaw,
  };
  const startEntries = new Map(
    (start.catalog?.entries ?? []).map((e) => [e.path, e] as const),
  );
  const changed = new Map<string, CatalogEntry>();
  for (const entry of rc.entries) {
    if (startEntries.get(entry.path) !== entry) changed.set(entry.path, entry);
  }
  if (changed.size > 0) {
    catalog.entries = cc.entries.map((e) => changed.get(e.path) ?? e);
  }

  let drafts = current.drafts;
  for (const [path, opDraft] of Object.entries(result.drafts)) {
    const before = start.drafts[path];
    if (opDraft === before) continue;
    const now = current.drafts[path];
    if (!now) continue;
    const rebase = options.rebaseDraft ?? ((p: Prayer) => p);
    let merged: SessionDraft = opDraft;
    // Changed (or opened) while the op ran.
    if (now !== before) {
      const history = now.history && mapHistory(now.history, rebase, options.rebaseLayout ?? ((f) => f));
      const expected = before && rebase(before.prayer);
      const arrived = expected !== undefined && !sameContent(opDraft.prayer, expected);
      // The text as it was, only its list changed (a margin made on the pages).
      if (before && now.prayer === before.prayer) {
        merged = { ...opDraft, history: arrived ? tookOutside(history, expected!) : history };
      } else {
        merged = { ...now, prayer: rebase(now.prayer), history, saved: opDraft.saved, diskText: opDraft.diskText, dirty: true };
        if (arrived) merged = conflicted(merged, opDraft.diskText ?? null);
      }
    }
    if (drafts === current.drafts) drafts = { ...current.drafts };
    drafts[path] = merged;
  }

  let next: PrayerSessionState = { ...current, catalog, drafts };
  if (result.pendingKindRename !== start.pendingKindRename) {
    next.pendingKindRename = result.pendingKindRename;
  }
  if (result.unfinishedKindRename !== start.unfinishedKindRename) {
    next.unfinishedKindRename = result.unfinishedKindRename;
  }
  if (result.createTemplateId !== start.createTemplateId) {
    next = setCreateTemplate(next, result.createTemplateId);
  }
  return next;
}

export type LibraryOpOptions<R> = {
  /** Notices to emit (default: all of the result's). */
  notices?: (result: R) => SessionNotice[];
  /** Replays the op on drafts edited while it ran (see mergeLibraryOpResult). */
  rebaseDraft?: (start: PrayerSessionState) => ((prayer: Prayer) => Prayer) | undefined;
  rebaseLayout?: (start: PrayerSessionState) => ((file: PrayerLayoutFile) => PrayerLayoutFile) | undefined;
};

export type LibraryOpRunner = {
  <R extends SessionOpResult>(op: (state: PrayerSessionState) => Promise<R>, options?: LibraryOpOptions<R>): Promise<R>;
  /** Resolves once every queued write is done (before quitting or switching Library). */
  settled: () => Promise<unknown>;
};

/** Of a Library that is not open any more only a failure is said, under its name. */
export function saidElsewhere(root: string, notices: SessionNotice[]): SessionNotice[] {
  const name = root.split(/[/\\]/).filter(Boolean).pop() ?? root;
  return notices
    .filter((n) => n.color === "accent")
    .map(({ action: _, ...notice }) => ({ ...notice, title: `“${name}”: ${notice.title}` }));
}

/**
 * Serialize library-file ops (templates.json, styles.json, migration): each
 * runs on the state as it is when it starts and merges back only what it
 * owns ({@link mergeLibraryOpResult}), so quick successive edits never
 * overwrite each other. A failing op does not block the ones after it.
 * One whose Library was closed meanwhile (also: the same folder opened anew)
 * is merged nowhere.
 */
export function createLibraryOpQueue(deps: {
  get: () => PrayerSessionState;
  set: (state: PrayerSessionState) => void;
  emit: (notices: SessionNotice[]) => void;
  /** Taken before an await, asked after it: is the Library still that one. */
  opened: () => () => boolean;
}): LibraryOpRunner {
  let tail: Promise<unknown> = Promise.resolve();
  const queue = <R extends SessionOpResult>(op: (state: PrayerSessionState) => Promise<R>, options: LibraryOpOptions<R> = {}) => {
    const run = tail.then(async () => {
      const start = deps.get();
      const still = deps.opened();
      const result = await op(start);
      const said = options.notices ? options.notices(result) : result.notices;
      if (!still()) {
        deps.emit(saidElsewhere(start.catalog?.root ?? "", said));
        return result;
      }
      deps.emit(said);
      const current = deps.get();
      const next = mergeLibraryOpResult(current, start, result.state, {
        rebaseDraft: options.rebaseDraft?.(start),
        rebaseLayout: options.rebaseLayout?.(start),
      });
      if (next !== current) deps.set(next);
      return result;
    });
    tail = run.catch(() => undefined);
    return run;
  };
  return Object.assign(queue, { settled: () => tail });
}
