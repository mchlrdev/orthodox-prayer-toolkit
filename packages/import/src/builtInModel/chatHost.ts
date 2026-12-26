/**
 * What the Chat pane's instructions need of the app: what is open, and the two
 * changes they may make. Changes go through the app's tools (`prayers.edit`,
 * `import.apply`), so the tools' checks and questions to the user hold.
 */

import type { ImportDraft, ImportOp, Prayer } from "@orthodox-prayer-toolkit/core";

export type ConfirmRequest = {
  title: string;
  message: string;
  confirmLabel: string;
  /** What is affected, e.g. prayers with their number of blocks. */
  items?: Array<{ label: string; count: number }>;
};

/** The Undo on an answer that changed Prayers. */
export type ChatUndo = {
  /** Still the Library it was made in. */
  stands(): boolean;
  /** `message`: what was left out, or "". */
  run(): Promise<{ undone: number; message: string }>;
};

export type ToolAnswer = { ok: true; result: unknown } | { ok: false; error: string };

export type ChatHost = {
  /** The open Library, or null when none is open. */
  library(): { entries: Array<{ id: string | null; path: string }> } | null;
  /** By path or id, unsaved edits and all. */
  readPrayer(prayer: string): Promise<Prayer | null>;
  importDraft(): ImportDraft | null;
  /** The prayer open in the editor, or null (none, or the import view). */
  selectedPrayer(): Prayer | null;
  /** Its path in the Library. */
  selectedPath?(): string | null;
  tool(name: "prayers.edit" | "import.apply", args: unknown): Promise<ToolAnswer>;
};

/**
 * The host as an instruction was sent. What is open (the Prayer and its path,
 * the Library's files, the Import draft) is taken here once; what went away
 * since is not swapped for what is open then.
 */
export function hostAtSend(host: ChatHost, sameImport: () => boolean): ChatHost {
  const prayer = host.selectedPrayer();
  const path = host.selectedPath?.() ?? null;
  const library = host.library();
  return {
    ...host,
    library: () => library,
    importDraft: () => (sameImport() ? host.importDraft() : null),
    selectedPrayer: () => prayer,
    selectedPath: () => path,
  };
}

/** What the chat changes about the app's tools while it answers. */
export type ChatOverrides = {
  /** Import changes of the chat are the model's. */
  applyImportOps: (ops: ImportOp[]) => boolean;
  /** A question to the user appears as a card in the chat. */
  confirm: (request: ConfirmRequest) => Promise<boolean>;
  /** The chat changed Prayers of the Library: how to take that back. */
  changed: (undo: ChatUndo) => void;
};
