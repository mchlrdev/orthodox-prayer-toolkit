/**
 * What an instruction, its answer and its turn are about. A Block id means
 * nothing without it: ids repeat from Prayer to Prayer. The conversation itself
 * belongs to one Library and one import session (`useChat` starts another), and
 * a draft never gives an id out twice (`useImportDraft`).
 */
import type { Block, ChatAction, ChatPlan, ChatTurn } from "@orthodox-prayer-toolkit/core";
import type { ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import type { DraftStep } from "../importDraft/useImportDraft";

export type ChatTargetRef = {
  /** The path of its Prayer; null: a Block of the Import draft. */
  prayer: string | null;
  block: string;
  /** In a Prayer, its wording then: an id can be given out again there. */
  wording?: string;
};

export type ChatAbout = {
  /** "import", "library" (no Prayer open) or `prayer:{path}`: where it was said. */
  place: string;
  /** The language shown when it was said. */
  language?: ActiveVariant;
  targets: ChatTargetRef[];
  /** The step of the draft's history the answer made: only this one can be taken back. */
  step?: DraftStep;
};

/** One exchange, for what comes after it. */
export type ChatRecord = {
  instruction: string;
  action: ChatAction | null;
  summary: string;
  /** The plan it carried out ("nochmal" repeats it). */
  plan?: ChatPlan;
  about: ChatAbout;
  /** It changed Prayers of the Library. */
  prayers?: boolean;
  /** Its step was taken back. */
  takenBack?: boolean;
};

/** A Prayer Block's words in every language, whichever is shown. */
export function wordingOf(block: Block): string {
  const plain = (content: unknown): string =>
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((run) => (run as { v: string }).v).join("")
        : "";
  return block.translations
    .map((t) => `${t.lang}/${t.variant}:${"lines" in t && t.lines ? t.lines.map(plain).join("\n") : plain(t.text)}`)
    .sort()
    .join("\n");
}

/** What Core's rules read of a turn: ids of what is open, and only of that. */
export function asTurn(record: ChatRecord, blocks: string[]): ChatTurn {
  const { instruction, action, summary, plan } = record;
  return { instruction, action, summary, plan, blocks, changed: Boolean(record.about.step) && !record.takenBack };
}
