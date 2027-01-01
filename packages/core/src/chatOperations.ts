import { find, findWords } from "./chatTargets.js";
import { type ChatPlan, numberRanges } from "./chatPlan.js";
import {
  draftBlockContent,
  draftBlockPlainText,
  draftBlockVisible,
  leaveOutOps,
  type DraftBlock,
  type ImportDraft,
  type ImportOp,
} from "./importDraft.js";
import {
  readerKindOf,
  inlineNoteRanges,
  labelPrefixEnd,
  speakerForLabel,
  speakerLabelAt,
  speakerNameOps,
} from "./importDecisions.js";
import { keepNotes } from "./textRuns.js";
import { kindAllowsSpeaker, usesLines } from "./kinds.js";
import { kindDisplayLabel } from "./types.js";
import { speakerDisplayLabel } from "./speakers.js";

// ---------------------------------------------------------------------------
// Changes for a plan on the Import draft

export type ChatSkip = { block: string; reason: string };

/** The inline annotations of a block, lower case. */
function noteTexts(draft: ImportDraft, block: DraftBlock, key: string): string[] {
  const content = draftBlockContent(draft, block, key);
  if (!content) return [];
  const lines = "lines" in content ? content.lines : [content.text];
  return lines.flatMap((l) => (typeof l === "string" ? [] : l.filter((r) => r.t === "note").map((r) => r.v.toLowerCase())));
}

/** A printed speaker name for `speaker` ("Leser" in "Leser: …") per Variant. */
function labelCuts(draft: ImportDraft, block: DraftBlock, speaker: string | null) {
  const cuts: Array<{ variant: string; end: number; label: string; names: boolean }> = [];
  for (const key of Object.keys(block.content)) {
    const label = speakerLabelAt(draftBlockPlainText(draft, block, key));
    if (label) cuts.push({ variant: key, end: label.end, label: label.label, names: label.speaker === speaker });
  }
  return cuts;
}

/**
 * The Import operations for a plan on its blocks, and why blocks were left
 * as they were ("already Reader", "„(dreimal)“ is not in this block").
 * `editText` without a replacement needs the model's wording and is not
 * built here (see {@link editTextOps}).
 */
export function chatImportOps(
  draft: ImportDraft,
  plan: ChatPlan,
  blocks: readonly string[],
  speakerName: (id: string) => string = speakerDisplayLabel,
  /** The key of the language the instruction is about: the one shown. */
  language: string = draft.variants[0]!.key,
): { ops: ImportOp[]; skipped: ChatSkip[] } {
  const ops: ImportOp[] = [];
  const skipped: ChatSkip[] = [];
  const main = draft.variants.some((v) => v.key === language) ? language : draft.variants[0]!.key;
  /** What the block says, for checks that only read: in the language shown, else in one it has. */
  const said = (b: DraftBlock) => draftBlockPlainText(draft, b, b.content[main] ? main : (Object.keys(b.content)[0] ?? main));
  const targets = blocks.map((id) => draft.blocks.find((b) => b.id === id)).filter((b): b is DraftBlock => Boolean(b));
  const skip = (block: string, reason: string) => skipped.push({ block, reason });

  // Naming a left-out section to change its kind or speaker brings it back in.
  if (plan.action === "setKind" || plan.action === "setSpeaker" || plan.action === "note") {
    const hidden = targets.filter((b) => !draftBlockVisible(draft, b));
    ops.push(...leaveOutOps(draft, hidden.map((b) => b.id), false));
  }
  // Work on one language's words, on a block that has none in it.
  const wording = plan.action === "note" || plan.action === "split" || (plan.action === "setTitle" && !plan.title);
  if (wording) {
    for (const b of targets.filter((b) => !b.content[main])) skip(b.id, "has no text in that language");
    targets.splice(0, targets.length, ...targets.filter((b) => b.content[main]));
  }
  /** The Variants quoted words are meant in. */
  const quotedIn = (quote: string): string[] => {
    const worded = targets.map((b) => ({
      text: draftBlockPlainText(draft, b, main),
      others: draft.variants.filter((v) => v.key !== main).map((v) => ({ language: v.key, text: draftBlockPlainText(draft, b, v.key) })),
    }));
    const { hits, languages } = findWords(worded, (text) => Boolean(find(text, quote)));
    return languages.length > 0 ? languages : hits.length > 0 ? [main] : [];
  };
  switch (plan.action) {
    case "setTitle": {
      const first = targets[0];
      const title = (plan.title ?? (first ? draftBlockPlainText(draft, first, main) : "")).replace(/\s+/g, " ").trim();
      if (!title) break;
      if (draft.variants.find((v) => v.key === main)!.title === title) skip(plan.title ? "" : (first?.id ?? ""), plan.title ? `the title is already „${title}“` : "is already the title");
      else ops.push({ op: "setVariantMeta", variant: main, patch: { title } });
      // The title's own line is a heading.
      if (first && !plan.title && first.kind !== "heading") ops.push({ op: "setKind", target: { block: first.id }, kind: "heading" });
      break;
    }
    case "merge": {
      const order = draft.blocks.map((b) => b.id);
      const sorted = [...targets].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      if (sorted.length < 2) {
        if (sorted[0]) skip(sorted[0].id, "needs a second block to merge with (name both, e.g. “5 und 6”)");
        break;
      }
      // A heading names what follows: it stays its own section.
      // A genre label ("Troparion, 4. Ton") names the hymn below it: it is never merged into it.
      const genre = sorted.filter((b) => readerKindOf(said(b)) === "heading");
      if (genre.length > 0 && genre.length < sorted.length) {
        for (const b of genre) skip(b.id, "is a heading naming the hymn below; it stays a block of its own");
        break;
      }
      const visible = draft.blocks.filter((b) => draftBlockVisible(draft, b)).map((b) => b.id);
      const adjacent = sorted.every((b, i) => i === 0 || visible.indexOf(b.id) === visible.indexOf(sorted[i - 1]!.id) + 1);
      if (!adjacent) {
        for (const b of sorted) skip(b.id, "is not next to the others; only neighboring blocks can be merged");
        break;
      }
      for (let i = 1; i < sorted.length; i++) ops.push({ op: "merge", block: sorted[0]!.id });
      break;
    }
    case "split": {
      let next = draft.nextBlock;
      for (const b of targets) {
        if (Object.keys(b.content).length > 1) {
          skip(b.id, "has a second language; split it with Enter in the editor");
          continue;
        }
        const text = draftBlockPlainText(draft, b, main);
        const size = text.trimEnd().length;
        // Where the wanted part starts and ends; only an own block ("eigene Überschrift") has both.
        let cuts: number[];
        let own: "whole" | "first" | "cut" = "first";
        if (plan.quote) {
          const hit = find(text, plan.quote);
          if (!hit) {
            skip(b.id, `„${plan.quote}“ is not in this block`);
            continue;
          }
          const { start: at, end } = hit;
          if (plan.kind) {
            cuts = [at, end];
            own = at > 0 ? "cut" : "first";
          } else cuts = plan.splitAfter || at === 0 ? [end] : [at];
        } else {
          const line = text.indexOf("\n");
          if (line === -1) {
            if (plan.kind) own = "whole";
            else {
              skip(b.id, "has one line; name the words where it should be cut (“vor „Herr““)");
              continue;
            }
            cuts = [];
          } else cuts = [line + 1];
        }
        cuts = cuts.filter((c) => text.slice(0, c).trim() && text.slice(c, size).trim());
        if (own !== "whole" && cuts.length === 0 && !plan.kind) {
          skip(b.id, "cannot be cut there: it needs text on both sides");
          continue;
        }
        // From the end, so the earlier offset stays valid; each cut makes the next new block.
        let lastNew: string | null = null;
        for (const at of [...cuts].reverse()) {
          ops.push({ op: "split", block: b.id, variant: main, at });
          lastNew = `b${next++}`;
        }
        // "Wir: Amen." split off: the label gives the new block its speaker, like on import.
        const label = !plan.kind && cuts.length === 1 && lastNew ? speakerLabelAt(text.slice(cuts[0]!)) : null;
        if (label && lastNew) {
          ops.push({ op: "removeText", block: lastNew, variant: main, start: 0, end: label.end });
          ops.push({ op: "setSpeaker", block: lastNew, speaker: label.speaker });
          ops.push(...speakerNameOps(draft, label.speaker, { [main]: label.label }));
        }
        if (plan.kind) {
          const block = own === "cut" && lastNew ? lastNew : b.id;
          ops.push({ op: "setKind", target: { block }, kind: plan.kind });
        }
      }
      break;
    }
    case "setKind": {
      const kind = plan.kind;
      if (!kind) break;
      for (const b of targets) {
        // "die Zeile mit dreimal ist eine Anweisung": the bracketed instruction inside a verse, not the verse.
        if (kind === "annotation" && !plan.quote && b.kind === "verse") {
          const marked = noteTexts(draft, b, main);
          if ((plan.words ?? []).some((w) => marked.some((n) => n.includes(w)))) {
            skip(b.id, `already has „${marked.find((n) => (plan.words ?? []).some((w) => n.includes(w)))}“ marked as an instruction`);
            continue;
          }
          const text = draftBlockPlainText(draft, b, main);
          const ranges = inlineNoteRanges(text).filter((r) =>
            (plan.words ?? []).some((w) => text.slice(r.start, r.end).toLowerCase().includes(w)),
          );
          if (ranges.length > 0) {
            for (const r of ranges) ops.push({ op: "setNote", block: b.id, variant: main, start: r.start, end: r.end, note: true });
            continue;
          }
        }
        // "„(dreimal)“ ist eine Anmerkung" about part of a verse: inline.
        if (kind === "annotation" && plan.quote) {
          const text = draftBlockPlainText(draft, b, main);
          const hit = find(text, plan.quote);
          if (hit && text.slice(0, hit.start).trim() + text.slice(hit.end).trim() !== "") {
            ops.push({ op: "setNote", block: b.id, variant: main, start: hit.start, end: hit.end, note: true });
            continue;
          }
        }
        if (b.kind === kind) skip(b.id, `already ${kindDisplayLabel(kind)}`);
        else ops.push({ op: "setKind", target: { block: b.id }, kind });
      }
      break;
    }
    case "setSpeaker": {
      const speaker = plan.speaker;
      if (!speaker) break;
      const named: Record<string, string> = {};
      for (const b of targets) {
        // A heading among several targets is not spoken: keep it a heading.
        if (targets.length > 1 && (b.kind === "heading" || b.kind === "subheading")) {
          skip(b.id, "is a heading; headings have no speaker");
          continue;
        }
        if (!kindAllowsSpeaker(b.kind, draft)) ops.push({ op: "setKind", target: { block: b.id }, kind: "verse" });
        const cuts = labelCuts(draft, b, speaker);
        for (const cut of cuts) {
          ops.push({ op: "removeText", block: b.id, variant: cut.variant, start: 0, end: cut.end });
          if (cut.names && !named[cut.variant]) named[cut.variant] = cut.label;
        }
        if (b.speaker === speaker) {
          if (cuts.length === 0) skip(b.id, `already has the speaker ${speakerName(speaker)}`);
          continue;
        }
        ops.push({ op: "setSpeaker", block: b.id, speaker });
      }
      if (ops.length > 0) ops.push(...speakerNameOps(draft, speaker, named));
      break;
    }
    case "removeSpeaker":
      for (const b of targets) {
        if (plan.onlySpeaker && b.speaker !== plan.onlySpeaker) continue;
        if (b.speaker === undefined) skip(b.id, "has no speaker");
        else ops.push({ op: "setSpeaker", block: b.id, speaker: null });
      }
      break;
    case "exclude":
    case "include": {
      const leave = plan.action === "exclude";
      const picked: string[] = [];
      for (const b of targets) {
        // Described, not named: spoken text is never left out on a guess.
        const text = said(b).trim();
        if (leave && !plan.explicit && draftBlockVisible(draft, b) && b.kind === "verse" && text.length > 30 && /[.!?;:…»”"]$/u.test(text)) {
          skip(b.id, "looks like prayer text; name its number to leave it out");
          continue;
        }
        if (draftBlockVisible(draft, b) === leave) picked.push(b.id);
        else skip(b.id, leave ? "is already left out" : "is already in");
      }
      ops.push(...leaveOutOps(draft, picked, leave));
      break;
    }
    case "note":
      for (const b of targets) {
        const text = draftBlockPlainText(draft, b, main);
        if (plan.quote) {
          const hit = find(text, plan.quote);
          if (!hit) {
            skip(b.id, `„${plan.quote}“ is not in this block`);
          } else if (text.slice(0, hit.start).trim() + text.slice(hit.end).trim() === "") {
            // The whole section: it is an annotation block.
            if (b.kind === "annotation") skip(b.id, "already Annotation");
            else ops.push({ op: "setKind", target: { block: b.id }, kind: "annotation" });
          } else {
            ops.push({ op: "setNote", block: b.id, variant: main, start: hit.start, end: hit.end, note: true });
          }
        } else {
          const ranges = inlineNoteRanges(text);
          if (ranges.length === 0) skip(b.id, "no bracketed instruction found; put the words in quotes");
          for (const r of ranges) ops.push({ op: "setNote", block: b.id, variant: main, start: r.start, end: r.end, note: true });
        }
      }
      break;
    case "removeText": {
      const quoted = plan.quote ? quotedIn(plan.quote) : null;
      for (const b of targets) {
        let any = false;
        for (const key of quoted ?? Object.keys(b.content)) {
          const text = draftBlockPlainText(draft, b, key);
          if (plan.quote) {
            const hit = find(text, plan.quote);
            if (!hit) continue;
            // "Leser" at the start also takes its colon and the space after it.
            let end = hit.end;
            const rest = /^:?\s*/u.exec(text.slice(end))![0];
            if (hit.start === 0 || rest.startsWith(":")) end += rest.length;
            ops.push({ op: "removeText", block: b.id, variant: key, start: hit.start, end });
            any = true;
          } else {
            const end = labelPrefixEnd(text);
            if (end === 0) continue;
            ops.push({ op: "removeText", block: b.id, variant: key, start: 0, end });
            any = true;
          }
        }
        if (!any) {
          const label = plan.quote ? speakerForLabel(plan.quote) : undefined;
          skip(
            b.id,
            label && b.speaker
              ? `has no „${plan.quote}:“ any more; it became the speaker ${speakerName(b.speaker)}`
              : plan.quote
                ? `„${plan.quote}“ is not in this block`
                : "has no label at the start",
          );
        }
        // A printed speaker label that goes still names the speaker.
        const label = speakerLabelAt(draftBlockPlainText(draft, b, main));
        if (any && label && b.speaker === undefined && (!plan.quote || find(label.label, plan.quote.replace(/:$/u, "")))) {
          if (!kindAllowsSpeaker(b.kind, draft)) ops.push({ op: "setKind", target: { block: b.id }, kind: "verse" });
          ops.push({ op: "setSpeaker", block: b.id, speaker: label.speaker });
          ops.push(...speakerNameOps(draft, label.speaker, { [main]: label.label }));
        }
      }
      break;
    }
    case "editText":
      if (plan.quote && plan.replacement !== undefined) {
        const keys = quotedIn(plan.quote);
        for (const b of targets) {
          let any = false;
          for (const key of keys) {
            const text = draftBlockPlainText(draft, b, key);
            const hit = find(text, plan.quote);
            if (!hit) continue;
            ops.push(...editTextOps(draft, b.id, key, text.slice(0, hit.start) + plan.replacement + text.slice(hit.end)));
            any = true;
          }
          if (!any) skip(b.id, `„${plan.quote}“ is not in this block`);
        }
      }
      break;
    default:
      break;
  }
  return { ops, skipped };
}

/** New wording for a block in one Variant (lines for verse). Notes on words that stay, stay. */
export function editTextOps(draft: ImportDraft, block: string, variant: string, text: string): ImportOp[] {
  const b = draft.blocks.find((x) => x.id === block);
  if (!b || text === draftBlockPlainText(draft, b, variant)) return [];
  const now = draftBlockContent(draft, b, variant);
  const current = now && ("lines" in now ? now.lines : now.text);
  return [{ op: "setText", block, variant, content: keepNotes(current ?? undefined, usesLines(b.kind) ? text.split("\n") : text) }];
}

/** The plan in one line for the user: "Speaker Reader for 12", "Inline annotation „(dreimal)“ in 3". */
export function chatPlanSummary(plan: ChatPlan, sections: readonly number[], speakerName: (id: string) => string): string {
  const where = sections.length === 0 ? "" : sections.length === 1 ? ` in block ${sections[0]}` : ` in blocks ${numberRanges(sections)}`;
  const q = plan.quote ? ` „${plan.quote}“` : "";
  switch (plan.action) {
    case "setKind":
      return `Kind ${plan.kind ? kindDisplayLabel(plan.kind) : "?"}${where}`;
    case "setSpeaker":
      return `Speaker ${plan.speaker ? speakerName(plan.speaker) : "?"}${where}`;
    case "removeSpeaker":
      return `No speaker${plan.onlySpeaker ? ` ${speakerName(plan.onlySpeaker)}` : ""}${where}`;
    case "exclude":
      return `Leave out${where.replace(" in ", " ")}`;
    case "include":
      return `Take back in${where.replace(" in ", " ")}`;
    case "note":
      return plan.quote ? `Inline annotation${q}${where}` : `Bracketed instructions as inline annotations${where}`;
    case "removeText":
      return plan.quote ? `Remove${q}${where.replace(" in ", " from ")}` : `Remove the printed label${where.replace(" in ", " from ")}`;
    case "setTitle":
      return plan.title ? `Title „${plan.title}“` : `Title from${where.replace(" in ", " ")}`;
    case "merge":
      return `Merge${where.replace(" in ", " ")}`;
    case "split":
      return plan.kind ? `${kindDisplayLabel(plan.kind)} of its own${q}${where.replace(" in ", " from ")}` : `Split${where.replace(" in ", " ")}${plan.quote ? ` ${plan.splitAfter ? "after" : "before"}${q}` : ""}`;
    case "undo":
      return "Undo the last change";
    case "editText":
      return plan.replacement !== undefined ? `Replace${q} with „${plan.replacement}“${where}` : `Change the wording${where}`;
    default:
      return "Answer";
  }
}
