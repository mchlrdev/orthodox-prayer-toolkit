import {
  discoverKinds,
  isKindPreset,
  isValidKindId,
  renameStyleKey,
  kindDisplayLabel,
  layoutFileText,
  layoutPathFor,
  rawPrayerKinds,
  renameLayoutFileKind,
  sanitizeLayoutFile,
  renameKind,
  renameTemplateKind,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";
import { mapHistory, tookOutside } from "./history";
import { sameContent } from "./same";
import { plainError } from "./plainError";
import type { PrayerToolkitApi } from "../host";
import { renameLayoutDraftKind } from "../layoutDrafts";
import {
  entriesUsingKind,
  patchCatalogPrayers,
  readPrayerText,
  type LibraryCatalog,
} from "../catalog";
import { libraryKindSources } from "./kindOps";
import { CHANGED_OUTSIDE, prayerFileText } from "./prayerFileText";
import { conflicted, conflictOf } from "./conflict";
import { unreadFolders } from "../catalog/incomplete";
import { plainProblem } from "../plainProblem";
import { errorNotice } from "./operations";
import { prayerName } from "./names";
import {
  STYLES_UNREADABLE_MESSAGE,
  stylesFileUnreadable,
  changedLibraryFile,
  writeLibraryStylesFile,
  writeLibraryTemplatesFile,
} from "./libraryFiles";
import type { KindRenamePlan, PrayerSessionState, SessionDraft, SessionNotice, SessionOpResult } from "./types";

export type { KindRenamePlan } from "./types";

/** The prayer uses `kind` on a block or declares it in `kinds`. */
export function prayerHasKind(prayer: Prayer, kind: string): boolean {
  return (
    prayer.structure.some((b) => b.kind === kind) ||
    (prayer.kinds ?? []).some((k) => k.id === kind)
  );
}

type Drafts = Record<string, SessionDraft>;

/**
 * The Kind's print overrides in the Prayer's layout file follow the rename.
 * A layout the app cannot read whole (not JSON, newer app) is left alone.
 */
async function renameKindInLayout(
  api: PrayerToolkitApi,
  root: string,
  prayerPath: string,
  from: string,
  to: string,
): Promise<{ written: { before: string; after: string } | null; failed: string | null }> {
  const path = layoutPathFor(prayerPath);
  const untouched = { written: null, failed: null };
  try {
    if (!(await api.exists(root, path))) return untouched;
    const before = await api.readText(root, path);
    const { file, newer, problems } = sanitizeLayoutFile(JSON.parse(before));
    if (newer || problems.length > 0 || !file.editions.some((e) => e.kinds?.[from])) return untouched;
    const after = layoutFileText(renameLayoutFileKind(file, from, to));
    return (await api.replaceText(root, path, before, after))
      ? { written: { before, after }, failed: null }
      : { written: null, failed: CHANGED_OUTSIDE };
  } catch (err) {
    return { written: null, failed: plainError(err) };
  }
}

/** Unscanned library files as text (null: it cannot be read). */
async function unscannedTexts(
  api: PrayerToolkitApi,
  catalog: LibraryCatalog,
  drafts: Drafts,
): Promise<{ path: string; text: string | null }[]> {
  const out: { path: string; text: string | null }[] = [];
  for (const entry of catalog.entries) {
    if (entry.scanned || entry.path in drafts) continue;
    try {
      out.push({ path: entry.path, text: await api.readText(catalog.root, entry.path) });
    } catch {
      out.push({ path: entry.path, text: null });
    }
  }
  return out;
}

/**
 * Whether `kind` exists anywhere in the library: a preset, any prayer
 * (drafts, scanned entries incl. files that do not validate, and
 * not-yet-scanned files read now), any template, or any `styles.json` key
 * (sanitized or raw, e.g. a token-only legacy entry).
 */
export async function kindExistsInLibrary(
  api: PrayerToolkitApi,
  catalog: LibraryCatalog,
  kind: string,
  opts: { drafts: Drafts },
): Promise<boolean> {
  if (isKindPreset(kind)) return true;
  const raw = catalog.libraryStylesRaw;
  const rawStyles = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {};
  const sources = libraryKindSources(catalog, opts.drafts, true);
  const styles = { ...rawStyles, ...catalog.libraryStyles };
  if (discoverKinds({ ...sources, styles }).includes(kind)) return true;
  for (const { text } of await unscannedTexts(api, catalog, opts.drafts)) {
    if (text === null) continue;
    try {
      if (rawPrayerKinds(JSON.parse(text)).includes(kind)) return true;
    } catch {
      /* not JSON: its kinds are unknown */
    }
  }
  return false;
}

type KindPaths = {
  paths: string[];
  /**
   * Why nothing may be written: files that cannot be rewritten (in conflict,
   * not valid on disk), and files whose Kinds nobody knows.
   */
  blocked: { path: string; reason: string }[];
};

async function collectKindPaths(
  api: PrayerToolkitApi,
  catalog: LibraryCatalog,
  kind: string,
  drafts: Drafts,
): Promise<KindPaths> {
  const paths = new Set<string>();
  const blocked: KindPaths["blocked"] = [];

  // An open draft was read from a valid file. One in conflict is not written.
  for (const [path, draft] of Object.entries(drafts)) {
    if (!prayerHasKind(draft.prayer, kind)) continue;
    paths.add(path);
    if (conflictOf(catalog.root, path, draft)) blocked.push({ path, reason: CHANGED_OUTSIDE });
  }

  // The files too, under a draft that no longer has the Kind: "Discard" brings it back.
  for (const entry of entriesUsingKind(catalog, kind)) {
    const draft = drafts[entry.path];
    if (draft) {
      if (!paths.has(entry.path) && conflictOf(catalog.root, entry.path, draft)) blocked.push({ path: entry.path, reason: CHANGED_OUTSIDE });
    } else if (!entry.valid) blocked.push({ path: entry.path, reason: entry.readable ? "damaged" : "cannot be read" });
    paths.add(entry.path);
  }

  // It may use the Kind: renaming around it would leave it with a Kind without a style.
  for (const entry of catalog.entries) {
    if (entry.scanned && !entry.readable && !drafts[entry.path]) {
      blocked.push({ path: entry.path, reason: entry.id === null ? "damaged" : "cannot be read" });
    }
  }

  for (const { path, text } of await unscannedTexts(api, catalog, drafts)) {
    let data: unknown;
    try {
      data = JSON.parse(text ?? "");
    } catch {
      blocked.push({ path, reason: text === null ? "cannot be read" : "damaged" });
      continue;
    }
    if (!rawPrayerKinds(data).includes(kind)) continue;
    paths.add(path);
    const read = readPrayerText(text!, catalog.libraryStylesRaw);
    if (!read.json || !read.result.ok) blocked.push({ path, reason: "damaged" });
  }

  return { paths: [...paths], blocked };
}

/**
 * Library paths whose prayer uses or declares `kind`: session drafts (their
 * edited state counts), scanned catalog entries (also files that do not
 * validate) and not-yet-scanned files (read now).
 */
export async function pathsWithKind(
  api: PrayerToolkitApi,
  catalog: LibraryCatalog,
  kind: string,
  opts: { drafts: Drafts },
): Promise<string[]> {
  return (await collectKindPaths(api, catalog, kind, opts.drafts)).paths;
}

type DiskPrayer =
  | { ok: true; prayer: Prayer; raw: string }
  | { ok: false; reason: string };

/** The prayer file as on disk (migrated in memory), or why it cannot be used. */
async function loadDiskPrayer(
  api: PrayerToolkitApi,
  catalog: LibraryCatalog,
  path: string,
): Promise<DiskPrayer> {
  try {
    const raw = await api.readText(catalog.root, path);
    const read = readPrayerText(raw, catalog.libraryStylesRaw);
    if (!read.json) return { ok: false, reason: "damaged" };
    if (!read.result.ok) return { ok: false, reason: "damaged" };
    return { ok: true, prayer: read.result.prayer, raw };
  } catch (err) {
    return {
      ok: false,
      reason: plainError(err),
    };
  }
}

/**
 * Plan a library-wide rename: affected prayer paths and template ids, plus
 * `blocked` — affected files that cannot be rewritten (not JSON on disk,
 * invalid, unreadable). A plan with `blocked` entries must not be applied:
 * the rename would be partial.
 */
export async function planKindRename(
  api: PrayerToolkitApi,
  catalog: LibraryCatalog,
  from: string,
  to: string,
  opts: { drafts: Drafts },
): Promise<KindRenamePlan & { blocked: { path: string; reason: string }[] }> {
  const empty = { from, to, affectedPaths: [], affectedTemplates: [], blocked: [] };
  if (isKindPreset(from)) return empty;
  const { paths: affectedPaths, blocked } = await collectKindPaths(
    api,
    catalog,
    from,
    opts.drafts,
  );
  const affectedTemplates = catalog.templates
    .filter((t) => t.kinds.some((k) => k.id === from))
    .map((t) => t.id);
  return { from, to, affectedPaths, affectedTemplates, blocked };
}

/** A rename touching more than one prayer, or any template, asks first. */
export function kindRenameNeedsConfirm(plan: KindRenamePlan): boolean {
  return plan.affectedPaths.length > 1 || plan.affectedTemplates.length > 0;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** Confirm text for a pending library-wide rename. */
export function kindRenameConfirmMessage(plan: KindRenamePlan): string {
  const parts = [plural(plan.affectedPaths.length, "prayer")];
  if (plan.affectedTemplates.length > 0) {
    parts.push(plural(plan.affectedTemplates.length, "kind template"));
  }
  return `Rename “${kindDisplayLabel(plan.from)}” to “${kindDisplayLabel(plan.to)}” in ${parts.join(" and ")}? This writes those files now.`;
}

export type KindRenameResult = {
  written: { path: string; prayer: Prayer; text: string }[];
  skipped: { path: string; reason: string }[];
  drafts: Drafts;
};

/**
 * Rename a kind in every affected prayer (Core `renameKind`): the file on
 * disk is renamed and written (unsaved edits are never written); an open
 * draft is renamed in memory (incl. its undo history) and its `saved` /
 * `diskText` follow the file, so `dirty` keeps meaning "differs from disk".
 * Templates and styles are handled by the session op.
 */
export async function renameKindAcrossLibrary(
  api: PrayerToolkitApi,
  catalog: LibraryCatalog,
  plan: KindRenamePlan,
  opts: { drafts: Drafts },
): Promise<KindRenameResult> {
  const { from, to, affectedPaths } = plan;
  const written: KindRenameResult["written"] = [];
  const skipped: KindRenameResult["skipped"] = [];
  const drafts: Drafts = { ...opts.drafts };
  if (isKindPreset(from)) return { written, skipped, drafts };

  for (const path of affectedPaths) {
    const draft = opts.drafts[path];
    const disk = await loadDiskPrayer(api, catalog, path);
    // Changed outside before this rename read it: the draft never saw that.
    const unseen = draft?.dirty && disk.ok && draft.diskText !== undefined && disk.raw !== draft.diskText;
    if (unseen) drafts[path] = conflicted(draft, disk.raw);
    if (unseen || conflictOf(catalog.root, path, draft)) {
      skipped.push({ path, reason: CHANGED_OUTSIDE });
      continue;
    }
    // The renamed file content, when it was written.
    let savedNext: { prayer: Prayer; text: string } | null = null;
    if (disk.ok) {
      const next = renameKind(disk.prayer, from, to);
      if (next !== disk.prayer) {
        const text = prayerFileText(next);
        try {
          if (await api.replaceText(catalog.root, path, disk.raw, text)) {
            written.push({ path, prayer: next, text });
            savedNext = { prayer: next, text };
          } else {
            skipped.push({ path, reason: CHANGED_OUTSIDE });
          }
        } catch (err) {
          skipped.push({
            path,
            reason: plainError(err),
          });
        }
      }
    } else {
      skipped.push({ path, reason: disk.reason });
    }

    // The layout follows its Prayer: on disk, and where it is open.
    const inLayout = savedNext ? await renameKindInLayout(api, catalog.root, path, from, to) : null;
    if (inLayout?.failed) skipped.push({ path: layoutPathFor(path), reason: inLayout.failed });
    if (savedNext || draft) renameLayoutDraftKind(catalog.root, path, from, to, inLayout?.written ?? null);

    if (!draft) continue;
    const clean = !draft.dirty && savedNext !== null;
    const prayer = clean ? savedNext!.prayer : renameKind(draft.prayer, from, to);
    const saved = savedNext ? savedNext.prayer : draft.saved;
    // The file held something the draft never saw: that is from outside.
    const expected = renameKind(draft.prayer, from, to);
    const arrived = !sameContent(prayer, expected);
    const rename = (p: Prayer): Prayer =>
      p === draft.saved && saved && !arrived ? saved : renameKind(p, from, to);
    const renamed = draft.history && mapHistory(draft.history, rename, (f) => renameLayoutFileKind(f, from, to));
    drafts[path] = {
      ...draft,
      prayer,
      saved,
      diskText: savedNext ? savedNext.text : draft.diskText,
      dirty: saved ? prayer !== saved : true,
      history: arrived ? tookOutside(renamed, expected) : renamed,
    };
  }

  return { written, skipped, drafts };
}

/** Templates after renaming `from` → `to` (same array when unaffected). */
export function renamedTemplates(
  catalog: LibraryCatalog,
  from: string,
  to: string,
) {
  const next = renameTemplateKind(catalog.templates, from, to);
  return next.some((t, i) => t !== catalog.templates[i]) ? next : catalog.templates;
}

function renameRefused(state: PrayerSessionState, message: string): SessionOpResult {
  return {
    state: { ...state, pendingKindRename: null },
    notices: [{ color: "accent", title: "Cannot rename kind", message }],
    refused: true,
  };
}

/**
 * Why a library-wide rename cannot be written right now (a library file it
 * would have to rewrite is broken), or null. Checked before anything is
 * written so a rename never applies partially.
 */
function renameFileIssue(catalog: LibraryCatalog, affectsTemplates: boolean): string | null {
  const folders = unreadFolders(catalog);
  if (folders) return `${folders}, so the Kind was not renamed.`;
  if (catalog.templateErrors.length > 0 && affectsTemplates) {
    return "The templates file has problems. Fix it first.";
  }
  if (stylesFileUnreadable(catalog)) {
    return STYLES_UNREADABLE_MESSAGE;
  }
  return null;
}

/**
 * Library-wide kind rename: every prayer that uses or declares `from`
 * (blocks + `kinds`, Core `renameKind`), open drafts, all kind templates
 * and the style key (legacy tokens move with it). Prayers are written
 * first, then `templates.json`, then `styles.json`.
 */
export async function applyKindRename(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  plan: KindRenamePlan,
): Promise<SessionOpResult> {
  if (!state.catalog) return { state, notices: [] };
  const { from, to } = plan;
  const templates = renamedTemplates(state.catalog, from, to);
  const issue = renameFileIssue(
    state.catalog,
    templates !== state.catalog.templates || state.catalog.templateErrors.length > 0,
  );
  if (issue) return renameRefused(state, issue);
  // Before the first Prayer: a rename whose styles cannot follow does not start.
  try {
    const changed = await changedLibraryFile(api, state.catalog, templates !== state.catalog.templates);
    if (changed) return renameRefused({ ...state, catalog: changed.catalog }, changed.message);
  } catch (err) {
    return renameRefused(state, plainError(err));
  }
  let result: Awaited<ReturnType<typeof renameKindAcrossLibrary>>;
  try {
    result = await renameKindAcrossLibrary(api, state.catalog, plan, {
      drafts: state.drafts,
    });
  } catch (err) {
    // Nothing reached the session yet; prayers written before the error are
    // picked up by the watcher / next scan.
    return {
      state: { ...state, pendingKindRename: null },
      notices: [errorNotice("Kind rename failed", err)],
      refused: true,
    };
  }
  // From here on the prayer writes are applied to the session no matter what
  // happens to templates.json / styles.json (each step reports its failure).
  let catalog = patchCatalogPrayers(state.catalog, result.written);
  const notices: SessionNotice[] = [];

  if (templates !== catalog.templates) {
    try {
      const written = await writeLibraryTemplatesFile(api, catalog, templates);
      catalog = written.catalog ?? catalog;
      if (!written.ok) notices.push({ color: "accent", title: "Templates not renamed", message: written.message });
    } catch (err) {
      notices.push(errorNotice("Templates not renamed", err));
    }
  }

  try {
    const raw = catalog.libraryStylesRaw;
    const rawRenamed =
      typeof raw === "object" && raw !== null && !Array.isArray(raw)
        ? renameStyleKey(raw as Record<string, unknown>, from, to)
        : raw;
    const styles = renameStyleKey(catalog.libraryStyles, from, to);
    if (styles !== catalog.libraryStyles || rawRenamed !== raw) {
      const written = await writeLibraryStylesFile(api, catalog, styles, { raw: rawRenamed });
      catalog = written.catalog ?? catalog;
      if (!written.ok) {
        notices.push({
          color: "accent",
          title: "Kind style not renamed",
          message: written.errors.map((e) => plainProblem(e)).join(" "),
        });
      }
    }
  } catch (err) {
    notices.push(errorNotice("Kind style not renamed", err));
  }

  const n = result.written.length;
  const partly = notices.length > 0 || result.skipped.length > 0;
  const skippedNote =
    result.skipped.length > 0
      ? `, skipped: ${result.skipped.map((s) => `“${prayerName(state, s.path)}” (${s.reason})`).join(", ")}`
      : "";
  return {
    state: {
      ...state,
      catalog,
      drafts: result.drafts,
      pendingKindRename: null,
      unfinishedKindRename: partly ? { from, to } : null,
    },
    notices: [
      {
        color: partly ? "accent" : "dark",
        title: partly ? "Kind partly renamed" : "Kind renamed",
        message: `“${from}” is “${to}” in ${n} prayer${n === 1 ? "" : "s"}${skippedNote}`,
      },
      ...notices,
    ],
  };
}


/**
 * Start a library-wide kind rename. Refuses when `to` is a preset or already
 * exists anywhere in the library (no merging), when a broken library file
 * would make it partial, or when an affected prayer file cannot be
 * rewritten. Asks first (`pendingKindRename`) when more than one prayer or
 * any template is affected; otherwise applies right away.
 */
export async function requestKindRename(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
  from: string,
  to: string,
): Promise<SessionOpResult> {
  const next = to.trim();
  const catalog = state.catalog;
  if (!catalog || from === next || !isValidKindId(next) || isKindPreset(from)) {
    return { state, notices: [] };
  }
  // The new name is in the Library already where this very rename stopped half-way.
  const finishing = state.unfinishedKindRename?.from === from && state.unfinishedKindRename.to === next;
  if (!finishing && (await kindExistsInLibrary(api, catalog, next, { drafts: state.drafts }))) {
    return renameRefused(state, `Kind “${next}” already exists in the library`);
  }
  const plan = await planKindRename(api, catalog, from, next, {
    drafts: state.drafts,
  });
  const issue = renameFileIssue(
    catalog,
    plan.affectedTemplates.length > 0 || catalog.templateErrors.length > 0,
  );
  if (issue) return renameRefused(state, issue);
  if (plan.blocked.length > 0) {
    return renameRefused(
      state,
      `Fix first: ${plan.blocked.map((b) => `“${prayerName(state, b.path)}” (${b.reason})`).join(", ")}`,
    );
  }
  const pending: KindRenamePlan = {
    from: plan.from,
    to: plan.to,
    affectedPaths: plan.affectedPaths,
    affectedTemplates: plan.affectedTemplates,
  };
  if (!kindRenameNeedsConfirm(pending)) {
    return applyKindRename(state, api, pending);
  }
  return {
    state: { ...state, pendingKindRename: pending },
    notices: [],
  };
}
