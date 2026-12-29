/**
 * The text surface behind `PrayerEditorProps` (`src/editor/types.ts`): turns
 * the rows into the kernel's input with Core's style rules, and the surface's
 * text back into `InlineContent` as `serializeEditable` does.
 */
import { effect, signal, untracked, View } from "nsh";
import { PrayerSurface, type PrayerSurfaceRef } from "prayer-editor";
import { editorCellStyle, editorSpeakerInset } from "@orthodox-prayer-toolkit/core";
import { variantName } from "@orthodox-prayer-toolkit/editor/languageName";
import { columnLayout } from "./geometry";
import { contentRuns } from "./content";
import { surfaceWiring, type WiringEvents } from "./wiring";
import type { CellRange, EditorColumn, EditorRow, PrayerEditorProps } from "./types";

const timing = !!process.env.PRAYER_EDITOR_TIMING;

export type { PrayerSurfaceHandle } from "./wiring";

/** What today's editor does beyond the first contract. */
export type PrayerSurfaceExtras = {
  onSpillToNext?: WiringEvents["onSpillToNext"];
  onSpeakerClick?: (e: { blockId: string; rect: Rect }) => void;
  /** The pointer is over an inline note (null: it left). */
  onNoteHover?: (e: (CellRange & { rect: Rect }) | null) => void;
};

type Rect = { x: number; y: number; width: number; height: number };

function rowData(row: EditorRow, columns: readonly EditorColumn[]) {
  return {
    id: row.blockId,
    kind: row.kind,
    lineMode: row.lineMode,
    label: row.kindLabel,
    speakers: row.speakers.map((label) => (label === null ? null : { label, inset: editorSpeakerInset(label) })),
    speakerName: row.speakerName,
    head: row.head ?? 0,
    tail: row.tail ?? 0,
    cells: columns.map((_, i) => contentRuns(row.cells[i] ?? "", row.lineMode)),
    invalid: columns.map((c) => row.invalid?.columns.includes(c.key) === true),
  };
}

function setupOf(columns: readonly EditorColumn[], kinds: Iterable<string>, props: PrayerEditorProps) {
  const fonts = Object.fromEntries(
    columns.map((c) => [`${c.lang}/${c.variant}`, { family: c.fontFamily, size: c.size }]),
  );
  const options = { styles: props.styles, baseSize: props.fontSize, fonts };
  return {
    columns: columns.map((c) => c.key),
    names: columns.map((column) => variantName(column, columns)),
    styles: Object.fromEntries(
      [...kinds].map((kind) => [kind, columns.map((c) => editorCellStyle(c, kind, options))]),
    ),
  };
}

export function PrayerEditor(props: PrayerEditorProps & PrayerSurfaceExtras) {
  const width = signal(0);
  const surface = signal<PrayerSurfaceRef | null>(null);
  const wiring = surfaceWiring({
    surface,
    documentId: () => props.documentId,
    current: (blockId, column) => {
      const at = props.columns.findIndex((c) => c.key === column);
      const row = props.rows.find((r) => r.blockId === blockId);
      return row && at >= 0 ? { content: row.cells[at] ?? "", lineMode: row.lineMode } : null;
    },
    events: () => props,
    reveal: (blockId, mode) => surface()?.reveal(blockId, mode ?? "center"),
    revealHit: (blockId, column, start, end) => surface()?.revealHit(blockId, column, start, end),
    flash: (blockId) => surface()?.flash(blockId),
    scrollTo: (y) => surface()?.scrollTo(y),
    follow: () => surface()?.follow(),
    unfollow: () => surface()?.unfollow(),
  });

  // What the surface holds, to send it only what changed.
  let sentDocument = "";
  let sentSetup = "";
  let sentGeometry = "";
  let sentOrder = "";
  const sent = new Map<string, EditorRow>();

  effect(() => {
    const target = surface();
    const w = width();
    const documentId = props.documentId;
    const columns = props.columns;
    const rows = props.rows;
    const styles = props.styles;
    const fontSize = props.fontSize;
    const maxColumn = props.columnMaxWidth;
    const lead = props.lead ?? 0;
    if (!target || w <= 0) return;
    untracked(() => {
      const update: Record<string, unknown> = {};
      if (documentId !== sentDocument) {
        // Another Prayer: the surface starts over, and so does what it holds.
        sentDocument = documentId;
        sentSetup = "";
        sentOrder = "";
        sent.clear();
        wiring.reset();
        update.prayer = documentId;
      }
      const kinds = [...new Set(rows.map((r) => r.kind))].sort();
      const setupKey = JSON.stringify([columns, kinds, styles, fontSize]);
      if (setupKey !== sentSetup) {
        sentSetup = setupKey;
        sent.clear();
        update.setup = setupOf(columns, kinds, props);
      }
      const laid = columnLayout(w - lead, columns.length, maxColumn);
      const geometry = lead ? { ...laid, rowLeft: laid.rowLeft + lead } : laid;
      const geometryKey = JSON.stringify(geometry);
      if (geometryKey !== sentGeometry) {
        sentGeometry = geometryKey;
        update.geometry = geometry;
      }
      const order = rows.map((r) => r.blockId);
      const orderKey = order.join("\n");
      if (orderKey !== sentOrder) {
        sentOrder = orderKey;
        update.order = order;
      }
      const changed = [];
      for (const row of rows) {
        const before = sent.get(row.blockId);
        if (before === row) continue;
        const data = rowData(row, columns);
        sent.set(row.blockId, row);
        // Compared only for a row sent before: the first send of a long
        // prayer then serializes it once, not twice.
        if (!before || JSON.stringify(rowData(before, columns)) !== JSON.stringify(data)) changed.push(data);
      }
      if (sent.size > rows.length) {
        const live = new Set(order);
        for (const id of sent.keys()) if (!live.has(id)) sent.delete(id);
      }
      if (changed.length > 0) update.rows = changed;
      if (Object.keys(update).length > 0) {
        const start = timing ? performance.now() : 0;
        const json = JSON.stringify(update);
        if (timing) console.log(`TIMING text-json ${(performance.now() - start).toFixed(2)} t ${Date.now()}`);
        target.update(json);
      }
    });
  });

  effect(() => {
    const matches = props.matches;
    surface()?.setMatches(JSON.stringify(matches));
  });
  effect(() => {
    const unclear = props.unclear ?? [];
    surface()?.setUnclear(JSON.stringify(unclear));
  });

  props.ref?.(wiring.handle);

  return (
    <View class="min-h-0 flex-1" onLayout={({ bounds }) => width.set(bounds.size.width)}>
      <PrayerSurface
        ref={(node: PrayerSurfaceRef) => surface.set(node)}
        activeRow={props.activeRow}
        bar={props.bar}
        layer={props.layer === true}
        onPending={wiring.onPending}
        onCommit={wiring.onCommit}
        onUncommittedChange={wiring.onUncommittedChange}
        onSplit={wiring.onSplit}
        onSpillToNext={wiring.onSpillToNext}
        onMergePrevious={wiring.onMergePrevious}
        onMergeNext={wiring.onMergeNext}
        onToggleNote={wiring.onToggleNote}
        onUndoRequest={wiring.onUndoRequest}
        onRedoRequest={wiring.onRedoRequest}
        onSelectionChange={wiring.onSelectionChange}
        onFocusChange={wiring.onFocusChange}
        onHoverRow={({ value }) => props.onHoverRow(value ?? null)}
        onSpeakerClick={({ value }) => props.onSpeakerClick?.(value)}
        onNoteHover={({ value }) => props.onNoteHover?.(value ?? null)}
        onContextMenu={({ value }) => props.onContextMenu(value)}
        onRowRects={({ value }) => props.onRowRects(value)}
        onScrollAnchor={({ value }) => props.onScrollAnchor(value ?? null)}
        onUnclearHover={({ value }) => props.onUnclearHover?.(value ?? null)}
      >
        {props.footer?.()}
      </PrayerSurface>
    </View>
  );
}
