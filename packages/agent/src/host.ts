/**
 * Everything the tools can touch. The app implements it over the live
 * session (`native/app/src/agent/host.ts`), the tests with a fake. Prayers are
 * named by id; file paths never cross this interface.
 */
import type { ImportDraft, ImportOp, KindStyle, Prayer, StyleMap, ValidationError } from "@orthodox-prayer-toolkit/core";

export type VariantRef = { lang: string; variant: string };

export type PrayerSummary = {
  id: string;
  title: string;
  variants: VariantRef[];
  kinds: string[];
  unsaved: boolean;
  valid: boolean;
  /** Why the file is not a usable Prayer. */
  problem?: string;
};

export type LibraryInfo = {
  /** Changes when another Library is opened; never shown to agents. */
  key: string;
  name: string;
  description?: string;
  defaultVariant?: VariantRef;
  stylePrefixStem?: string;
  /** Duplicate ids, broken library files. */
  problems: string[];
  prayers: PrayerSummary[];
};

export type LoadedPrayer =
  | {
      /** As the app has it now: the unsaved draft, else the file. */
      prayer: Prayer;
      unsaved: boolean;
      /** The file changed outside the app under unsaved edits. */
      diskConflict?: "changed" | "deleted";
    }
  | { invalid: ValidationError[] };

export type Selection = { block: string; variant: VariantRef; start: number; end: number; text: string };

export type OpenState = {
  /** The Prayer in the editor. */
  id: string;
  columns: VariantRef[];
  selection: Selection | null;
  /**
   * An agent opened it, not the user. Changing the open Prayer needs no question
   * only because the user opened it. Kept by the app, for every agent and across
   * turning Agent access off and on.
   */
  openedByAgent?: boolean;
};

/** "import" (replacing a draft, choosing a file, saving it) is asked every time, as "delete". */
export type QuestionKind = "save" | "create" | "edit" | "styles" | "delete" | "import";

export type Question = {
  kind: QuestionKind;
  title: string;
  message: string;
  confirmLabel: string;
  items?: { label: string; detail?: string }[];
  /** Offer "Allow until the app closes". */
  allowAlways: boolean;
};

export type Answer = "yes" | "always" | "no";

/** Outcome of a write: `problem` says why nothing was written. */
export type Written = { problem?: string };

export type DocumentName =
  | "prayer-format"
  | "prayer-schema"
  | "glossary"
  | "encode-prayer"
  | "toolkit-skill";

/** The open Import draft. */
export type AgentImport = {
  /** Another for every new draft. */
  id: string;
  draft: ImportDraft;
  /** The app's first draft of it is still being made. */
  sorting: boolean;
  /** What saving now would leave open, in a line. */
    unfinished?: string;
};

export type ImportRequest = {
  lang: string;
  variant: string;
  origin?: string;
  /** A further language of the open draft. */
  add: boolean;
  /** Text handed over by the agent, a file the user picks now, or a column of the draft's Source. */
  from: { text: string } | { html: string } | { file: true } | { column: number };
};

export interface AgentHost {
  appVersion: string;
  /** The open Library, or null. */
  library(): LibraryInfo | null;
  /** Library paths of the files with this id; writes are refused when there are two. */
  files(id: string): string[];
  /** The Prayer with this id, pending typing included; null when there is none. */
  load(id: string): Promise<LoadedPrayer | null>;
  /** Null while an Import draft covers it. */
  open(): OpenState | null;
  importing(): AgentImport | null;
  /** Writes into the draft what is typed in a field or cell and not yet there. */
  flush(): void;
  /** A dialog is open in the app: nothing else may open over it. */
  busy(): boolean;
  /** Read the Source and start the draft, or add it as a language; the first draft starts. */
  importSource(request: ImportRequest): Promise<Written>;
  /** Apply to the draft as one undo step (origin "agent"); `undo` takes it back while nothing came after. */
  applyImport(ops: ImportOp[]): Written & { undo?: () => void };
  /** Set the metadata, write the draft as a new Prayer and close it. */
  saveImport(ops: ImportOp[]): Promise<Written>;
  /**
   * Change prayers as unsaved edits, one undo step each. `apply` gets the
   * prayer as it is at that moment; if one throws, none changes.
   */
  edit(changes: { id: string; apply: (current: Prayer) => Prayer }[]): Promise<{ id: string; prayer: Prayer }[]>;
  /**
   * Undo or redo the prayer's last step. `outside`: what Undo took back was a
   * change from outside the app.
   */
  step(id: string, direction: "undo" | "redo"): Promise<void | { outside: true }>;
  save(ids: string[]): Promise<Written>;
  /** Write `{id}.json` and open it; never overwrites. */
  create(prayer: Prayer): Promise<Written>;
  remove(id: string): Promise<Written>;
  styles(): { resolved: StyleMap; overrides: StyleMap; problems: string[] };
  /** Change fields of a Kind's Library style. */
  setStyle(kind: string, style: Partial<KindStyle>): Promise<Written>;
  /** Drop the Library's override of a Kind. */
  resetStyle(kind: string): Promise<Written>;
  /** Open a Prayer, choose the columns, reveal and flash a Block. */
  show(id: string, options: { variants?: VariantRef[]; block?: string }): Promise<Written>;
  /** The user agreed to changes of these: they count as opened by the user. */
  accept(ids: string[]): void;
  /** Ask the user in the app. */
  ask(question: Question): Promise<Answer>;
  /** The user picks where to save; null when they cancel. */
  saveFile(name: string, content: string | Uint8Array): Promise<string | null>;
  /** A guide or skill the app ships. */
  document(name: DocumentName): string;
  /** Tell the user what an agent changed, with Undo when given. */
  notify(message: string, undo?: () => void): void;
}
