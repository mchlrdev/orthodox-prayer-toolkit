import {
  hasLegacyStyleFields,
  isPrayerFilename,
  planLibraryMigration,
  sanitizeStyles,
  validate,
  type LibraryMigrationPlan,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";
import { plainError } from "./plainError";
import { plainProblem } from "../plainProblem";
import { tookOutside } from "./history";
import { sameContent } from "./same";
import type { PrayerToolkitApi } from "../host";
import {
  CATALOG_READ_CHUNK_SIZE,
  parseLibraryStyles,
  parseLibraryTemplates,
  patchCatalogPrayers,
} from "../catalog";
import type { LibraryCatalog } from "../catalog";
import {
  STYLES_CHANGED_MESSAGE,
  STYLES_PATH,
  STYLES_UNREADABLE_MESSAGE,
  stylesFileUnreadable,
  TEMPLATES_CHANGED_MESSAGE,
  TEMPLATES_PATH,
  templatesFileText,
} from "./libraryFiles";
import { conflictOf } from "./conflict";
import { unreadFolders } from "../catalog/incomplete";
import { errorNotice } from "./operations";
import { prayerFileText } from "./prayerFileText";
import type {
  LibraryMigrationStatus,
  PrayerSessionState,
  SessionDraft,
  SessionNotice,
  SessionOpResult,
} from "./types";

/**
 * Whether to ask to update the files to the new format. Counts the
 * catalog entries migrated in memory; legacy `speaker` tokens in styles.json
 * also count (unless templates.json is broken: then they cannot be stripped).
 * Only pending once the scan is complete and the user has not declined.
 */
export function libraryMigrationStatus(
  state: PrayerSessionState,
): LibraryMigrationStatus {
  const catalog = state.catalog;
  if (!catalog) {
    return {
      prayers: 0,
      legacyTokens: false,
      pending: false,
      templatesBroken: false,
      blocked: null,
    };
  }
  const prayers = catalog.entries.filter((e) => e.needsMigration).length;
  const legacyTokens = hasLegacyStyleFields(catalog.libraryStylesRaw);
  const blocked = migrationBlockedReason(catalog, prayers);
  const needed = prayers > 0 || legacyTokens;
  return {
    prayers,
    legacyTokens,
    pending:
      needed && blocked === null && catalog.scanComplete && !state.migrationDismissed,
    templatesBroken: catalog.templateErrors.length > 0,
    blocked: needed ? blocked : null,
  };
}

/**
 * Why the migration cannot run now, or null. While styles.json is not a
 * readable object its legacy speaker tokens are unknown: migrating would
 * declare kinds without their speaker flag and lose it for good. Only
 * legacy tokens left while templates.json is broken: nothing can be written.
 */
function migrationBlockedReason(
  catalog: LibraryCatalog,
  prayers: number,
): string | null {
  const folders = unreadFolders(catalog);
  if (folders) return `${folders}.`;
  if (stylesFileUnreadable(catalog)) return STYLES_UNREADABLE_MESSAGE;
  if (prayers === 0 && catalog.templateErrors.length > 0) {
    return "The templates file has problems. Fix it first.";
  }
  return null;
}

/** "Not now": leave the files as they are for this library session. */
export function dismissLibraryMigration(
  state: PrayerSessionState,
): PrayerSessionState {
  return { ...state, migrationDismissed: true };
}

/** What the migration asks: the question, its button and what stays. */
export function migrationPromptText(status: LibraryMigrationStatus): {
  title: string;
  confirm: string;
  details: string[];
} {
  const n = status.prayers;
  const what = n > 0 ? `${n} prayer${n === 1 ? "" : "s"}` : "the kind styles";
  return {
    title: `Update ${what} to the new file format?`,
    confirm: n > 0 ? `Update ${what}` : "Update styles",
    details: [
      "Texts, blocks and speakers stay as they are.",
      ...(status.templatesBroken
        ? ["The kind templates file has problems, so the old speaker settings stay until it is fixed."]
        : []),
    ],
  };
}

export type LibraryMigrationReport = {
  written: string[];
  /** Paths with unsaved session edits: left alone, their next save migrates. */
  skippedUnsaved: string[];
  failed: { path: string; reason: string }[];
  templatesWritten: boolean;
  stylesWritten: boolean;
};

type DiskPrayer = { path: string; text: string; data: Prayer };

type DiskRead = {
  prayers: DiskPrayer[];
  /** Files that could not be read or are not JSON (cannot be migrated). */
  unreadable: { path: string; reason: string }[];
  /** Folders that cannot be read now: what they hold is unknown. */
  folders: string[];
};

/** Every prayer file as on disk; unreadable / non-JSON ones are reported. */
async function readDiskPrayers(
  api: PrayerToolkitApi,
  root: string,
): Promise<DiskRead> {
  const listed = await api.listJsonFiles(root);
  const paths = listed.filter(isPrayerFilename);
  const out: DiskRead = { prayers: [], unreadable: [], folders: listed.filter((p) => p.endsWith("/")).map((p) => p.slice(0, -1)) };
  for (let i = 0; i < paths.length; i += CATALOG_READ_CHUNK_SIZE) {
    const chunk = paths.slice(i, i + CATALOG_READ_CHUNK_SIZE);
    const rows = await api.readTexts(root, chunk);
    const byPath = new Map(rows.map((row) => [row.path, row.text]));
    for (const path of chunk) {
      const text = byPath.get(path);
      if (text === undefined) {
        out.unreadable.push({ path, reason: "The file cannot be read." });
        continue;
      }
      try {
        out.prayers.push({ path, text, data: JSON.parse(text) as Prayer });
      } catch {
        out.unreadable.push({ path, reason: "The file is damaged." });
      }
    }
  }
  return out;
}

/** Whether every file migrated (nothing skipped or failed). */
export function migrationReportClean(report: LibraryMigrationReport): boolean {
  return report.skippedUnsaved.length === 0 && report.failed.length === 0;
}

/**
 * Why legacy `speaker` tokens are still in styles.json after a migration run
 * that had them (null when they were stripped or there were none).
 */
export function migrationTokensKeptReason(
  report: LibraryMigrationReport,
  legacyTokensBefore: boolean,
): string | null {
  if (!legacyTokensBefore || report.stylesWritten) return null;
  return migrationReportClean(report)
    ? "The kind styles could not be updated. Try again in Library settings."
    : "The old speaker settings stay until every prayer is updated.";
}

function reportNotice(report: LibraryMigrationReport): SessionNotice {
  const n = report.written.length;
  const updated = `${n} prayer${n === 1 ? "" : "s"} updated`;
  if (migrationReportClean(report)) return { color: "dark", title: updated, message: "", autoClose: 5000 };
  const rest = [
    ...(report.skippedUnsaved.length > 0 ? [`${report.skippedUnsaved.length} unsaved: saving updates them.`] : []),
    ...(report.failed.length > 0 ? [`${report.failed.length} failed.`] : []),
  ];
  return { color: "accent", title: updated, message: rest.join(" "), autoClose: 10000 };
}

/**
 * One-time migration to per-prayer kinds (Core `planLibraryMigration` on the
 * files as read from disk now). Write order: prayers (each validated), then
 * `templates.json` (only when the plan has one), then `styles.json` without
 * legacy `speaker` tokens — only when every prayer write succeeded (no
 * skipped unsaved drafts, no failures — a file that cannot be read or is not
 * JSON counts as failed) and the templates were written.
 */
export async function migrateLibrary(
  state: PrayerSessionState,
  api: PrayerToolkitApi,
): Promise<SessionOpResult & { report: LibraryMigrationReport | null }> {
  const catalog0 = state.catalog;
  if (!catalog0) return { state, notices: [], report: null };
  const root = catalog0.root;

  let disk: DiskRead;
  /** The library files as the plan read them: only over that is written. */
  let stylesText: string | null;
  let templatesText: string | null;
  let styles: ReturnType<typeof parseLibraryStyles>;
  let templates: ReturnType<typeof parseLibraryTemplates>;
  let plan: LibraryMigrationPlan;
  try {
    disk = await readDiskPrayers(api, root);
    stylesText = await api.readLibraryStyles(root);
    templatesText = await api.readLibraryTemplates(root);
    styles = parseLibraryStyles(stylesText);
    templates = parseLibraryTemplates(templatesText);
    plan = planLibraryMigration({
      prayers: disk.prayers.map((d) => d.data),
      styles: styles.libraryStylesRaw,
      ...(templates.templatesRaw !== undefined
        ? { templates: templates.templatesRaw }
        : {}),
    });
  } catch (err) {
    return { state, notices: [errorNotice("Update failed", err)], report: null };
  }

  // Fresh disk read: the files may have changed since the catalog scan.
  const blocked = migrationBlockedReason(
    { ...catalog0, ...styles, ...templates, unreadableFolders: disk.folders },
    plan.prayers.filter((p) => p.changed).length,
  );
  if (blocked) {
    return {
      state,
      notices: [{ color: "accent", title: "Cannot update yet", message: blocked }],
      report: null,
    };
  }

  const report: LibraryMigrationReport = {
    written: [],
    skippedUnsaved: [],
    // Not migratable: counts as failed, so legacy tokens stay (no data loss).
    failed: [...disk.unreadable],
    templatesWritten: false,
    stylesWritten: false,
  };
  let catalog = { ...catalog0, ...styles, ...templates };
  const drafts: Record<string, SessionDraft> = { ...state.drafts };

  const written: { path: string; prayer: Prayer }[] = [];
  for (const [i, { prayer, changed }] of plan.prayers.entries()) {
    if (!changed) continue;
    const { path, text: read } = disk.prayers[i]!;
    const draft = drafts[path];
    // Unsaved, or in conflict (a print layout's): its next save migrates.
    if (draft?.dirty || conflictOf(root, path, draft)) {
      report.skippedUnsaved.push(path);
      continue;
    }
    const checked = validate(prayer);
    if (!checked.ok) {
      report.failed.push({ path, reason: plainProblem(checked.errors[0]!, { prayer }) });
      continue;
    }
    const text = prayerFileText(checked.prayer);
    try {
      if (!(await api.replaceText(root, path, read, text))) {
        report.failed.push({ path, reason: "Changed outside the app." });
        continue;
      }
    } catch (err) {
      report.failed.push({ path, reason: plainError(err) });
      continue;
    }
    report.written.push(path);
    written.push({ path, prayer: checked.prayer });
    if (draft) {
      // Read just now: what the draft had not seen came from outside. Else the step is the update's own.
      const history = sameContent(draft.prayer, checked.prayer)
        ? draft.history
        : tookOutside(draft.history, draft.prayer, { ours: read === draft.diskText });
      drafts[path] = { ...draft, prayer: checked.prayer, saved: checked.prayer, diskText: text, history };
    }
  }

  const notices: SessionNotice[] = [];
  catalog = patchCatalogPrayers(catalog, written);
  let templatesOk = true;
  if (plan.templates) {
    try {
      if (!(await api.replaceText(root, TEMPLATES_PATH, templatesText, templatesFileText(plan.templates)))) {
        throw new Error(TEMPLATES_CHANGED_MESSAGE);
      }
      report.templatesWritten = true;
      catalog = {
        ...catalog,
        templates: plan.templates,
        templateErrors: [],
        templatesRaw: { templates: plan.templates },
      };
    } catch (err) {
      templatesOk = false;
      notices.push(errorNotice("Could not write templates.json", err));
    }
  }

  const prayersOk = report.skippedUnsaved.length === 0 && report.failed.length === 0;
  if (plan.styles && prayersOk && templatesOk) {
    try {
      if (!(await api.replaceText(root, STYLES_PATH, stylesText, `${JSON.stringify(plan.styles, null, 2)}\n`))) {
        throw new Error(STYLES_CHANGED_MESSAGE);
      }
      report.stylesWritten = true;
      const sanitized = sanitizeStyles(plan.styles);
      catalog = {
        ...catalog,
        libraryStyles: sanitized.styles,
        styleErrors: sanitized.errors,
        libraryStylesRaw: plan.styles,
      };
    } catch (err) {
      notices.push(errorNotice("Could not write styles.json", err));
    }
  }

  return {
    state: { ...state, catalog, drafts },
    notices: [reportNotice(report), ...notices],
    report,
  };
}
