import type { Prayer, ValidationError, LibraryManifest } from "@orthodox-prayer-toolkit/core";
import type { CatalogEntry, LibraryCatalog } from "../catalog";
import type { ActiveVariant } from "../variant";
import type { DraftHistory } from "./history";

/** What the library folder watcher saw for an open prayer with local edits. */
export type DiskConflict = "changed" | "deleted";

export type SessionDraft = {
  /** Its disk took no damaged file into the Trash: it has none. */
  noTrash?: true;
  prayer: Prayer;
  errors: ValidationError[];
  /** Non-blocking findings (e.g. speaker-name-missing); never mark invalid. */
  warnings?: ValidationError[];
  visibleVariants: ActiveVariant[];
  dirty: boolean;
  history?: DraftHistory;
  /** Prayer as last read from / written to disk (dirty after undo = differs). */
  saved?: Prayer;
  /** File text as last read / written; external edits are detected against it. */
  diskText?: string;
  /** Set when the file changed under unsaved work (`conflict.ts`). */
  diskConflict?: DiskConflict;
  /** In conflict: the file text the draft was made from. */
  conflictBase?: string;
  /** Of a draft that came out of a recovery copy, until it is saved. */
  restored?: Restored;
};

export type Restored = {
  /** In conflict since the restore: the file is newer than what the work began from. */
  newer: boolean;
  /** The recovery copy's mark of the file the work began from (the next copy keeps it). */
  base: string | null;
};

export type LeaveAction =
  | { type: "close-window" }
  | { type: "reload-library" }
  | { type: "open-folder"; root: string }
  | { type: "install-update" }
  /** "New library" with unsaved work: the folder is made after the answer. */
  | { type: "create-library"; input: NewLibrary };

export type PersistResult =
  /** `text`: what the file holds now. `warning`: saved, but something beside it went wrong. */
  | { ok: true; path: string; text: string; warning?: string }
  /** `disk`: the file is not what the draft came from (`text` null: gone). */
  | { ok: false; message: string; disk?: { text: string | null } };

export type SessionNotice = {
  color: "dark" | "accent";
  title: string;
  message: string;
  autoClose?: number;
  /** A button on the toast; an app without one shows the text alone. */
  action?: { label: string; onPress: () => void };
};

/** A file a Library-wide change left out, and why. */
export type Skipped = { path: string; reason: string };

export type NewLibrary = { name: string; manifest: LibraryManifest };

export type KindRenamePlan = {
  from: string;
  to: string;
  /** Prayer files that use or declare `from` (written by the rename). */
  affectedPaths: string[];
  /** Ids of kind templates that list `from`. */
  affectedTemplates: string[];
};

/** What the library still needs from the one-time per-prayer-kinds migration. */
export type LibraryMigrationStatus = {
  /** Catalog entries whose file is in the old format (migrated in memory). */
  prayers: number;
  /** `styles.json` still has legacy `speaker` tokens. */
  legacyTokens: boolean;
  /** Ask the user ("Update N prayers to the new file format?"). */
  pending: boolean;
  /** templates.json has errors: the template of the earlier kinds is not written. */
  templatesBroken: boolean;
  /** Migration is needed but cannot run until this is fixed (null = can run). */
  blocked: string | null;
};

export type PrayerSessionState = {
  catalog: LibraryCatalog | null;
  drafts: Record<string, SessionDraft>;
  selectedPath: string | null;
  createDraft: Prayer | null;
  createVariant: ActiveVariant | null;
  /** Kind template stamped into `createDraft` (null = presets only). */
  createTemplateId: string | null;
  pendingLeave: LeaveAction | null;
  pendingDelete: (CatalogEntry & { expected?: { prayer: string; layout: string | null } }) | null;
  /** No Trash available. The next yes deletes the files as read for the question. */
  deleteForGood: boolean;
  pendingKindRename: KindRenamePlan | null;
  /** A rename that left something out: the same one may be run again to finish it. */
  unfinishedKindRename: Pick<KindRenamePlan, "from" | "to"> | null;
  /** The user declined the library migration prompt for this library. */
  migrationDismissed: boolean;
};

export type SessionOpResult = {
  state: PrayerSessionState;
  notices: SessionNotice[];
  /** Catalog paths this op removed; merge must not resurrect them. */
  dropCatalogPaths?: string[];
  /** Drafts this op moved to a new path (from → to), e.g. rename on save. */
  movedPaths?: Record<string, string>;
  /** The op was not carried out at all; a notice says why. */
  refused?: boolean;
};
