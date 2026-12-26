/**
 * A small app around the text surface, with just enough of a session to edit
 * an example prayer: commit, split, merge, note, undo.
 */
import { computed, mount, signal, Text, View } from "nsh";
import {
  kindDisplayLabel,
  resolveSpeakerLabel,
  resolveStyles,
  speakerChipLabel,
  toggleNoteRange,
  type InlineContent,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";
import {
  applyCommittedContent,
  createBlockId,
  getTranslation,
  isBlockEmptyAcrossVariants,
  mergeBlocks,
  removeBlock,
  splitBlock,
  splitEditorContent,
  translationEditorContent,
  usesLines,
} from "@orthodox-prayer-toolkit/editor/prayerEdit";
import { PrayerEditor, type PrayerSurfaceHandle } from "../../../src/editor/PrayerEditor";
import type { CellRange, EditorColumn, EditorRow } from "../../../src/editor/types";
import example from "../../../../../examples/ostergebete.json";
import slavonic from "../../../../crates/prayer-typeset/tests/fixtures/church-slavonic.prayer.json";

const repeat = Math.max(1, Number(process.env.DEMO_REPEAT ?? 1));
/** `zeichen`: Church Slavonic with a bold heading and an italic note. */
const glyphs = process.env.DEMO_SET === "zeichen";
const source = (glyphs ? slavonic : example) as unknown as Prayer;
const start: Prayer = {
  ...source,
  structure: Array.from({ length: repeat }, (_, n) =>
    source.structure.map((b) => (n === 0 ? b : { ...b, id: `${b.id}-${n}` })),
  ).flat(),
};

const columns: EditorColumn[] = source.variants.slice(0, 2).map((v) => ({
  key: `${v.lang}::${v.variant}`,
  lang: v.lang,
  variant: v.variant,
  rtl: v.rtl === true,
  size: 100,
}));
const col = (key: string) => columns.find((c) => c.key === key)!;
const styles = resolveStyles({
  discoveredKinds: [...new Set(start.structure.map((b) => b.kind))],
  libraryOverrides: glyphs
    ? {
        heading: { fontSize: "1.125rem", color: "accent", fontWeight: "700", fontStyle: "normal" },
        annotation: { fontSize: "1rem", color: "accent", fontWeight: "400", fontStyle: "italic" },
      }
    : undefined,
});

const prayer = signal(start);
const status = signal("ready");
const history: Prayer[] = [];
const future: Prayer[] = [];
let surface: PrayerSurfaceHandle | undefined;

const change = (next: Prayer) => {
  if (next === prayer()) return;
  history.push(prayer());
  future.length = 0;
  prayer.set(next);
};
const note = (text: string) => {
  status.set(text);
  console.log(text);
};

const cache = new WeakMap<object, EditorRow>();
const rows = computed(() => {
  const p = prayer();
  return p.structure.map((block) => {
    let row = cache.get(block);
    if (!row) {
      row = {
        blockId: block.id,
        kind: block.kind,
        kindLabel: kindDisplayLabel(block.kind),
        lineMode: usesLines(block.kind),
        speakers: columns.map((c, i) =>
          i === 0 && block.speaker !== undefined ? speakerChipLabel(p, c, block.speaker) : null,
        ),
        speakerName: block.speaker ? resolveSpeakerLabel(p, columns[0]!, block.speaker, "name") : null,
        cells: columns.map((c) => translationEditorContent(block.kind, getTranslation(p, block.id, c))),
        invalid: null,
      };
      cache.set(block, row);
    }
    return row;
  });
});

const focusLater = (blockId: string, column: string, at: number) =>
  setTimeout(() => surface?.focus(blockId, column, at), 0);

function split(e: CellRange) {
  const p = prayer();
  const index = p.structure.findIndex((b) => b.id === e.blockId);
  const block = p.structure[index];
  if (!block) return;
  const content = translationEditorContent(block.kind, getTranslation(p, block.id, col(e.column)));
  const { before, after } = splitEditorContent(content, e.start, e.end, usesLines(block.kind));
  const id = createBlockId(p.structure.length);
  change(splitBlock(p, index, col(e.column), before, after, id));
  focusLater(id, e.column, after === null ? -1 : 0);
}

function merge(e: { blockId: string; column: string }, backward: boolean) {
  const p = prayer();
  const index = p.structure.findIndex((b) => b.id === e.blockId);
  if (index < 0) return;
  const neighbour = p.structure[backward ? index - 1 : index + 1];
  if (isBlockEmptyAcrossVariants(p, e.blockId)) {
    const up = backward ? index > 0 : !neighbour;
    const id = p.structure[up ? index - 1 : index + 1]?.id;
    if (!id) return;
    change(removeBlock(p, index));
    focusLater(id, e.column, up ? -1 : 0);
    return;
  }
  if (!neighbour) return;
  const merged = mergeBlocks(p, backward ? index - 1 : index, backward ? "lower" : "upper", col(e.column));
  if (!merged) return;
  change(merged.prayer);
  focusLater(merged.blockId, e.column, merged.caret);
}

function toggle(e: CellRange) {
  const p = prayer();
  const block = p.structure.find((b) => b.id === e.blockId);
  if (!block) return;
  const content = translationEditorContent(block.kind, getTranslation(p, block.id, col(e.column)));
  if (usesLines(block.kind)) {
    const lines = content as InlineContent[];
    let at = 0;
    const next = lines.map((line) => {
      const length = typeof line === "string" ? line.length : line.reduce((n, r) => n + r.v.length, 0);
      const inside = e.start >= at && e.start <= at + length;
      const result = inside ? toggleNoteRange(line, e.start - at, e.end - at) : line;
      at += length + 1;
      return result;
    });
    change(applyCommittedContent(p, block.id, col(e.column), next));
  } else {
    change(applyCommittedContent(p, block.id, col(e.column), toggleNoteRange(content as InlineContent, e.start, e.end)));
  }
}

function App() {
  return (
    <View class="flex-1 bg-background">
      <View class="flex-row items-center gap-3 border-b border-border px-4 py-2">
        {/* For driving the demo: puts the caret into the third Block. */}
        <Text testID="focus" class="text-sm text-muted-foreground underline" onPress={() => surface?.focus(start.structure[Math.min(2, start.structure.length - 1)]!.id, columns[0]!.key, 5)}>
          focus
        </Text>
        <Text testID="status" class="text-sm text-muted-foreground">
          {status()}
        </Text>
      </View>
      <PrayerEditor
        ref={(h) => (surface = h as PrayerSurfaceHandle)}
        documentId="demo"
        columns={columns}
        rows={rows()}
        styles={styles}
        fontSize={16}
        columnMaxWidth={44 * 16}
        matches={[]}
        activeRow={null}
        bar={null}
        footer={() => (
          <View class="px-4 py-3">
            <Text class="text-sm text-muted-foreground">+ Add block</Text>
          </View>
        )}
        onCommit={(e) => {
          note(`commit ${e.blockId} ${e.column}: ${JSON.stringify(e.content)}`);
          change(applyCommittedContent(prayer(), e.blockId, col(e.column), e.content));
        }}
        onUncommittedChange={(any) => note(`uncommitted ${any}`)}
        onSplit={(e) => {
          note(`split ${e.blockId} at ${e.start}-${e.end}`);
          split(e);
        }}
        onSpillToNext={(e) => note(`spill ${e.blockId} at ${e.start}`)}
        onMergePrevious={(e) => {
          note(`merge previous ${e.blockId}`);
          merge(e, true);
        }}
        onMergeNext={(e) => {
          note(`merge next ${e.blockId}`);
          merge(e, false);
        }}
        onToggleNote={(e) => {
          note(`note ${e.blockId} ${e.start}-${e.end}`);
          toggle(e);
        }}
        onUndoRequest={() => {
          const back = history.pop();
          note(`undo ${back ? "" : "(nothing)"}`);
          if (back) {
            future.push(prayer());
            prayer.set(back);
          }
        }}
        onRedoRequest={() => {
          const next = future.pop();
          note(`redo ${next ? "" : "(nothing)"}`);
          if (next) {
            history.push(prayer());
            prayer.set(next);
          }
        }}
        onSelectionChange={(e) => e && note(`selection ${e.blockId} ${e.column} ${e.start}-${e.end}`)}
        onFocusChange={(e) => note(e ? `focus ${e.blockId} ${e.column}` : "blur")}
        onHoverRow={() => {}}
        onSpeakerClick={(e) => note(`speaker ${e.blockId}`)}
        onNoteHover={(e) => e && note(`note hover ${e.blockId} ${e.start}-${e.end}`)}
        onContextMenu={(e) => note(`menu ${e.blockId} ${e.column}`)}
        onRowRects={() => {}}
        onScrollAnchor={() => {}}
      />
    </View>
  );
}

mount(App);
