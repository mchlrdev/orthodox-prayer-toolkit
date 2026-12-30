/**
 * The text surface and everything around its Blocks: what InlineEditor.tsx
 * does with the Prayer (commit, split, merge, note, Kind, speaker, add, move,
 * delete), with the surface behind `PrayerEditorProps`.
 */
import { modalCount } from "../ui/Modal";
import { computed, cleanup, createMotion, effect, signal, Text, untracked, View, type JSX, type ViewRef, keymap } from "nsh";
import { percentFilled,
  isBlockTranslationFilled,
  isTranslationFilled,
  usesLines,
  getTranslation,
  translationEditorContent,
} from "@orthodox-prayer-toolkit/editor/prayerEdit/translations";
import { variantKey, type ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { FLUSH_EDITS_EVENT } from "@orthodox-prayer-toolkit/editor/appCommands";
import { plainProblem } from "@orthodox-prayer-toolkit/editor/plainProblem";
import {
  kindAllowsSpeaker,
  kindDisplayLabel,
  locateValidationErrors,
  type ValidationError,
  resolveSpeakerLabel,
  speakerChipLabel,
  type Block,
} from "@orthodox-prayer-toolkit/core";
import { PrayerEditor } from "../editor/PrayerEditor";
import type { PrayerSurfaceHandle } from "../editor/wiring";
import { columnLayout } from "../editor/geometry";
import { setEditorHandle } from "../editor/handle";
import { takeCaret, type PlacedCaret } from "../editor/caretPlace";
import type { CellPosition, CellRange, ContextRequest, EditorColumn, EditorHandle, EditorMatch, EditorRow, RowRect, SelectionChange } from "../editor/types";
import { editorProbe, windowShim } from "../platform/globals";
import { sendCommand } from "../platform/commands";
import { onSought, pick, prayerFinder, stillHere, type Finder } from "../app/store";
import { appearance, focusedBlock, scrollAnchor, editorApi } from "../app/ui";
import { takeWantedHit } from "../print/state";
import { chatBlocks } from "../import/ui";
import { IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Menu, PointMenu, type MenuEntry } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { PRESS, tween } from "../ui/motion";
import { isUnlimitedColumnWidth } from "@orthodox-prayer-toolkit/editor/languageFontPrefs";
import { KindPicker } from "./KindPicker";
import { blockActions, contextAtOf, lastAddedKind, type ContextMenuAt, type EditedDraft } from "./blockActions";
import { NoteButton, SpeakerPicker, type Box } from "./textChrome";
import { Pressable } from "../ui/Pressable";
import { AddTranslation, ColumnName } from "./ColumnHead";

/** Scroll anchors of the Prayers looked at (kept while the app runs). */
const scrollMemory = new Map<string, string>();
/** Where the text stands: its caret's Block if in view, else the first one shown. */
let place: (() => string | null) | null = null;
export const editorPlace = (): string | null => untracked(() => place?.() ?? null);
/** The place to take once the text is on screen again (coming from the pages). */
let returning: { path: string; blockId: string; caret: PlacedCaret | null } | null = null;
export const rememberPlace = (path: string, blockId: string, caret: PlacedCaret | null = null): void => {
  scrollMemory.set(path, blockId);
  returning = { path, blockId, caret };
};

/** An Import draft in the same editor, with its source column beside the text. */
export type ImportEditor = EditedDraft & {
  /** Where the caret or selection is now. */
  onSelection?: (at: CellRange | null) => void;
  /** A selection made only to show a word to check: no button is drawn over it. */
  shows?: (at: CellRange) => boolean;
  errors: () => ValidationError[];
  /** Room on the left of the text for the source column. */
  lead: () => number;
  /** Extra room under rows: the column longer than the text, chips, left-out rows. */
  tails: () => ReadonlyMap<string, number>;
  /** Room above a row (left-out text before the first one). */
  heads: () => ReadonlyMap<string, number>;
  /** The source column, over the text and scrolling with it. */
  layer: (rows: () => RowRect[]) => JSX.Element;
  unclear?: () => EditorMatch[];
  /** Find and replace over the draft. */
  finder: Finder;
};

export function EditorHost(props: { draft?: ImportEditor }) {
  const own = props.draft;
  let handle: EditorHandle;
  // Every visible row's box, and the row under the pointer (or its open menu).
  const rowRects = signal<RowRect[]>([]);
  const shownId = signal<string | null>(null);
  const shownRect = computed(() => rowRects().find((r) => r.blockId === shownId()) ?? null);
  const overChrome = signal(false);
  const chromeMenu = signal<"kind" | "speaker" | null>(null);
  const selection = signal<SelectionChange | null>(null);
  // The open right-click menu: where, on which cell, and the caret it left.
  const contextAt = signal<ContextMenuAt | null>(null);
  let host: ViewRef | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  // The note button follows a selection, or the note under the pointer.
  const noteHover = signal<(CellRange & { rect: Box }) | null>(null);
  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  const keepNote = () => {
    if (noteTimer) clearTimeout(noteTimer);
    noteTimer = null;
  };
  const dropNoteSoon = () => {
    keepNote();
    noteTimer = setTimeout(() => noteHover.set(null), 220);
  };
  /** The unsure word under the pointer (scans). */
  const unclearAt = signal<Box | null>(null);
  /** Caret box of the last selection, for a menu opened from the keyboard. */
  let caret: { blockId: string; rect: Box } | null = null;
  /** Whether the last selection overlaps an inline note (the menu offers to remove it). */
  let selectionOverNote = false;
  /** The note button has the pointer or the focus: its press must not clear the selection. */
  let overNoteChrome = false;
  /** The text surface has the focus (a blur to the note button keeps its selection for the press). */
  let textFocused = false;
  /** The range last shown over the note button: a press acts on it even if the selection is gone. */
  let noteTarget: (CellRange & { overNote: boolean }) | null = null;

  place = () => {
    const at = focusedBlock();
    return at && rowRects().some((r) => r.blockId === at) ? at : scrollAnchor();
  };
  cleanup(() => (place = null));

  const sessionPrayer = pick((s) => s.draft);
  const sessionVisible = pick((s) => s.visibleVariants);
  const sessionErrors = pick((s) => s.draftErrors);
  const prayer = () => (own ? own.prayer() : sessionPrayer());
  const visible = () => (own ? own.visible() : sessionVisible());
  const errors = () => (own ? own.errors() : sessionErrors());
  const styles = pick((s) => s.resolvedStyles);
  const path = pick((s) => s.selectedPath);
  const library = pick((s) => s.library?.root);
  const documentId = () => (own ? own.documentId() : `${library()}\n${path()}`);
  /** What the scroll position is kept under. */
  const at = () => (own ? own.documentId() : path());
  const actions = blockActions({
    draft: own,
    handle: () => handle as PrayerSurfaceHandle,
    onReshape: () => shownId.set(null),
    onNoteToggled: () => selection.set(null),
  });
  const finder = own?.finder ?? prayerFinder;
  const activeMatch = finder.pick((f) => (f.state.open ? f.activeIndex : -1));
  const found = finder.pick((f) => (f.state.open ? f.matches : null));

  const columns = computed<EditorColumn[]>(() => {
    const p = prayer();
    const fonts = appearance().variantFonts;
    return visible().map((col) => {
      const key = variantKey(col);
      const meta = p?.variants.find((v) => variantKey(v) === key);
      return {
        key,
        lang: col.lang,
        variant: col.variant,
        rtl: meta?.rtl === true,
        fontFamily: fonts[key]?.family,
        size: fonts[key]?.size ?? 100,
      };
    });
  });

  const issues = computed(() => {
    const p = prayer();
    const byBlock = new Map<string, { messages: string[]; columns: string[] }>();
    if (!p) return byBlock;
    for (const { error, blockId, variant } of locateValidationErrors(p, errors())) {
      if (!blockId) continue;
      const entry = byBlock.get(blockId) ?? { messages: [], columns: [] };
      const words = plainProblem(error, { prayer: p });
      if (!entry.messages.includes(words)) entry.messages.push(words);
      if (variant) entry.columns.push(variantKey(variant));
      byBlock.set(blockId, entry);
    }
    return byBlock;
  });

  // A row object is kept while nothing in it changed, so only that row updates.
  const cache = new WeakMap<Block, { key: string; row: EditorRow }>();
  const rows = computed<EditorRow[]>(() => {
    const p = prayer();
    if (!p) return [];
    const cols = visible();
    const first = cols[0];
    const problems = issues();
    const shape = `${cols.map(variantKey).join(",")}|${JSON.stringify(p.variants.map((v) => [v.lang, v.variant, v.speakers]))}|${p.kinds?.length ?? 0}`;
    const tails = own?.tails();
    const heads = own?.heads();
    const start = process.env.PRAYER_EDITOR_TIMING ? performance.now() : undefined;
    const input = p.structure.map((block) => {
      const invalid = problems.get(block.id) ?? null;
      const tail = tails?.get(block.id) ?? 0;
      const head = heads?.get(block.id) ?? 0;
      const key = `${shape}|${head}|${tail}|${invalid ? invalid.messages.join(";") + invalid.columns.join(";") : ""}`;
      const known = cache.get(block);
      if (known && known.key === key) return known.row;
      const lineMode = usesLines(block.kind);
      const chip = block.speaker !== undefined && first ? speakerChipLabel(p, first, block.speaker) : null;
      const row: EditorRow = {
        blockId: block.id,
        kind: block.kind,
        kindLabel: kindDisplayLabel(block.kind),
        lineMode,
        speakers: cols.map((_, i) => (i === 0 ? chip : null)),
        speakerName:
          block.speaker !== undefined && first ? resolveSpeakerLabel(p, first, block.speaker, "name") : null,
        cells: cols.map((col) => translationEditorContent(block.kind, getTranslation(p, block.id, col))),
        invalid,
        head,
        tail,
      };
      cache.set(block, { key, row });
      return row;
    });
    if (start !== undefined) console.log(`TIMING text-core ${(performance.now() - start).toFixed(2)} t ${Date.now()}`);
    return input;
  });

  const matches = computed(() => {
    const list = found();
    if (!list) return [];
    const current = activeMatch();
    return list.map((m, i) => ({
      blockId: m.blockId,
      column: variantKey(m.col),
      start: m.start,
      end: m.end,
      current: i === current,
    }));
  });

  // A search brings its hit into view.
  onSought(finder, (hit) => handle?.revealHit(hit.blockId, variantKey(hit.col), hit.start, hit.end));

  // Each Prayer comes back where it was left.
  effect(() => {
    const open = at();
    untracked(() => {
      shownId.set(null);
      selection.set(null);
      selectionOverNote = false;
      overNoteChrome = false;
      textFocused = false;
      noteTarget = null;
      noteHover.set(null);
      if (!returning) takeCaret();
      focusedBlock.set(null);
      const anchor = open ? scrollMemory.get(open) : undefined;
      queueMicrotask(() => {
        if (anchor) handle?.reveal(anchor, "start");
        else handle?.scrollTo(0);
      });
    });
  });

  const jumpToNextEmpty = (column: string) => {
    const p = prayer()!;
    const col = actions.columnByKey(column);
    const empty = p.structure
      .map((block, index) => ({ block, index }))
      .filter(({ block }) => !isTranslationFilled(p, block.id, col));
    if (empty.length === 0) return;
    const at = focusedBlock() ? p.structure.findIndex((b) => b.id === focusedBlock()) : -1;
    const next = empty.find(({ index }) => index > at) ?? empty[0]!;
    handle.reveal(next.block.id, "center");
    handle.flash(next.block.id);
    actions.focusSoon(next.block.id, column, -1);
  };

  /** Shift+F10 in the text: the Block's menu at the caret. */
  let unbindMenu: (() => void) | null = null;
  const menuKey = (cell: CellPosition | null) => {
    unbindMenu?.();
    unbindMenu = null;
    if (!cell) return;
    unbindMenu = keymap.bind(
      "shift+f10",
      () => {
        if (modalCount() > 0) return;
        const rect = caret?.blockId === cell.blockId ? caret.rect : null;
        const range = handle.selection();
        const own = range && range.blockId === cell.blockId && range.column === cell.column ? range : null;
        contextAt.set({
          blockId: cell.blockId,
          inText: true,
          range: own,
          overNote: own !== null && selectionOverNote,
          spelling: null,
          x: rect?.x ?? 24,
          y: rect ? rect.y + rect.height : 24,
        });
      },
      { when: "always" },
    );
  };
  cleanup(() => unbindMenu?.());

  const openContextMenu = async (at: ContextRequest) => {
    const range = handle.selection();
    const overNote = selectionOverNote;
    const still = stillHere();
    const origin = await host?.measure();
    if (!origin || still()) return;
    contextAt.set({
      ...contextAtOf(at, range, overNote),
      x: at.x - origin.pagePosition.x,
      y: at.y - origin.pagePosition.y,
    });
  };

  // ---- hover chrome ----
  const keepChrome = () => {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = null;
  };
  // Long enough to reach the bar of the first Block, which lies above the text.
  const dropChromeSoon = () => {
    keepChrome();
    hideTimer = setTimeout(() => {
      if (!overChrome() && !chromeMenu()) shownId.set(null);
    }, 300);
  };

  /** The height of the column headers above the text. An Import preview has its language in its own header. */
  const TOP = own ? 0 : 35;
  /** The bar above a Block: 24 px controls, 2 px padding on every side and its border. */
  const CHROME_HEIGHT = 30;
  /** How far the bar's top lies above the Block's row: its height and a 4 px gap. */
  const CHROME_LIFT = 34;
  // Controls above the text belong to their Block: once their place is scrolled
  // out above, they are gone with it, as in the Electron editor.
  const inView = (y: number, above: number) => y + TOP - above > -30;
  const chromeBlock = computed(() => {
    const rect = shownRect();
    // Read from the Prayer itself: a new Kind or speaker shows in the bar at once.
    if (!rect || !inView(rect.y, CHROME_LIFT)) return null;
    return prayer()?.structure.find((b) => b.id === shownId()) ?? null;
  });

  const chromeShown = computed(() => chromeBlock() !== null);

  const chromeWidth = signal(0);
  /** Where the bar is, in the text surface: it keeps the Block while the pointer goes there. */
  const chromeBar = computed(() => {
    const rect = shownRect();
    if (!chromeBlock() || !rect || chromeWidth() === 0 || chromeMenu()) return null;
    return {
      blockId: rect.blockId,
      x: Math.min(hostWidth(), rect.x + rect.width - 6) - chromeWidth(),
      y: rect.y - CHROME_LIFT,
      width: chromeWidth(),
      height: CHROME_HEIGHT,
      top: rect.top - CHROME_LIFT,
      head: 0,
      tail: 0,
    };
  });

  function Chrome(): JSX.Element {
    // Fades in where there was none; from Block to Block it just moves. Opacity
    // only: its reach is the same from the first frame.
    const appear = createMotion({ enter: "fadeIn", ...tween("fast") });
    const block = () => chromeBlock()!;
    const rect = () => shownRect()!;
    const index = () => prayer()!.structure.findIndex((b) => b.id === block().id);
    const speaks = () => block().speaker !== undefined || kindAllowsSpeaker(block().kind, prayer()!);
    const speaker = () => {
      const id = block().speaker;
      const col = visible()[0];
      return id !== undefined && col ? resolveSpeakerLabel(prayer()!, col, id, "name") : null;
    };
    const problems = () => issues().get(block().id);
    const chip = "cursor-pointer h-[22px] justify-center rounded-md bg-hover px-1.5 hover:bg-hover-strong";
    return (
      <View
        testID="block-chrome"
        class="absolute flex-row items-center gap-1 rounded-lg border border-border bg-popover p-[2px] shadow-sm"
        style={{
          opacity: appear.opacity,
          right: Math.max(0, hostWidth() - rect().x - rect().width + 6),
          top: rect().y + TOP - CHROME_LIFT,
        }}
        onLayout={({ bounds }) => chromeWidth.set(bounds.size.width)}
        onMouseEnter={() => {
          overChrome.set(true);
          keepChrome();
        }}
        onMouseLeave={() => {
          overChrome.set(false);
          dropChromeSoon();
        }}
      >
        <If when={speaks()}>
          <Menu
            align="start"
            entries={pickOne(actions.speakerMenu(block()))}
            onOpenChange={(open) => chromeMenu.set(open ? "speaker" : null)}
            trigger={
              <Pressable
                testID="speaker-trigger"
                accessibilityLabel={speaker() ? `Speaker of block ${index() + 1}: ${speaker()}` : `Set speaker of block ${index() + 1}`}
                tooltip={<Tip>{speaker() ? `Speaker: ${speaker()}` : "Set speaker"}</Tip>}
                class={speaker() ? chip : "size-[22px] items-center justify-center rounded-md hover:bg-hover"}
              >
                <If when={speaker()} else={<Icon name="user" size={13} />}>
                  <Text class="text-[11px] font-medium text-muted-foreground">{speaker()!}</Text>
                </If>
              </Pressable>
            }
          />
        </If>
        <KindPicker
          about={`block ${index() + 1}`}
          class={chip}
          value={block().kind}
          options={actions.kindsOffered()}
          onPick={(kind) => actions.changeKind(block().id, kind)}
          onMore={(group) => actions.openKinds(block().id, group)}
          scope={own?.edits.kindGroup?.(block().id) ?? null}
          onOpenChange={(open) => chromeMenu.set(open ? "kind" : null)}
        />
        <If when={problems()}>
          <View
            role="image"
            accessibilityLabel={`${problems()!.messages.length} issue${problems()!.messages.length === 1 ? "" : "s"}`}
            tooltip={<Tip>{problems()!.messages.join("\n")}</Tip>}
            class="size-[22px] items-center justify-center"
          >
            <Icon name="alert-triangle" size={14} class="tint-brand" />
          </View>
        </If>
        <View class="flex-row gap-0.5">
          <IconButton testID="bar-up" icon="arrow-up" size={24} iconSize={14} label={`Move block ${index() + 1} up`} tip="Move up" disabled={index() === 0} onPress={() => actions.move(block().id, -1)} />
          <IconButton
            testID="bar-down"
            icon="arrow-down"
            size={24}
            iconSize={14}
            label={`Move block ${index() + 1} down`}
            tip="Move down"
            disabled={index() === (prayer()?.structure.length ?? 0) - 1}
            onPress={() => actions.move(block().id, 1)}
          />
          <IconButton
            icon={own ? "circle-off" : "trash"}
            size={24}
            iconSize={14}
            testID="bar-remove"
            tint={own ? undefined : "tint-brand"}
            label={own ? `Leave out block ${index() + 1}` : `Delete block ${index() + 1}`}
            tip={own ? "Leave out" : "Delete block"}
            onPress={() => actions.remove(block().id)}
          />
        </View>
      </View>
    );
  }

  // ---- column label strip ----
  const hostWidth = signal(0);
  const maxColumn = () => {
    const { columnWidth, editorFontSize } = appearance();
    return isUnlimitedColumnWidth(columnWidth) ? 100_000 : columnWidth * editorFontSize;
  };
  const lead = () => own?.lead() ?? 0;
  const layout = computed(() => {
    const laid = columnLayout(hostWidth() - lead(), columns().length, maxColumn());
    return { ...laid, rowLeft: laid.rowLeft + lead() };
  });

  // Per Block object: after an edit only the changed Block is looked at again.
  const filledColumns = new WeakMap<Block, Map<string, boolean>>();
  const isFilled = (block: Block, col: ActiveVariant, key: string) => {
    let known = filledColumns.get(block);
    if (!known) filledColumns.set(block, (known = new Map()));
    let filled = known.get(key);
    if (filled === undefined) known.set(key, (filled = isBlockTranslationFilled(block, col)));
    return filled;
  };

  const fills = computed(() => {
    const p = prayer();
    if (!p) return [];
    return visible().map((col) => {
      const total = p.structure.length;
      const key = variantKey(col);
      let filled = 0;
      for (const b of p.structure) if (isFilled(b, col, key)) filled++;
      return { filled, total, percent: total === 0 ? 0 : percentFilled(filled, total) };
    });
  });

  function Labels(): JSX.Element {
    return (
      <View class="h-[35px] flex-row border-b border-border" style={{ paddingLeft: layout().rowLeft }}>
        <Each of={columns()} key={(c) => c.key}>
          {(col, i) => {
            const pad = () => layout().cells[i()] ?? layout().cells[0]!;
            const fill = () => fills()[i()] ?? { filled: 0, total: 0, percent: 0 };
            const missing = () => fill().total - fill().filled;
            return (
              <View
                class="flex-row items-center gap-1.5"
                style={{ width: layout().columnWidth, paddingLeft: pad().paddingLeft, paddingRight: pad().paddingRight }}
              >
                <ColumnName index={i()} />
                <View class="flex-1" />
                {/* Only while something is missing; a press goes to the next empty Block. */}
                <If when={missing() > 0}>
                  <Pressable
                    testID={`fill:${col().key}`}
                    accessibilityLabel={`${fill().percent}% filled. Jump to next empty block`}
                    tooltip={<Tip>{`${fill().filled} of ${fill().total} blocks filled`}</Tip>}
                    onPress={() => jumpToNextEmpty(col().key)}
                    class="justify-center rounded-full bg-hover px-[7px] hover:bg-hover-strong active:scale-[0.96]"
                    style={PRESS}
                  >
                    <Text class="text-[11px] font-semibold leading-[11px] text-brand">{`${fill().percent}%`}</Text>
                  </Pressable>
                </If>
                <If when={i() === columns().length - 1}>
                  <AddTranslation />
                </If>
              </View>
            );
          }}
        </Each>
      </View>
    );
  }

  function AddBlock(): JSX.Element {
    const kinds = () => actions.kindsOffered();
    const next = () => (kinds().includes(lastAddedKind()) ? lastAddedKind() : "verse");
    return (
      <View class="mt-3 flex-row self-start overflow-hidden rounded-[9px] border border-border-strong bg-popover">
        <Pressable
          testID="add-block"
          accessibilityLabel={`Add ${kindDisplayLabel(next())}`}
          onPress={() => actions.addBlock(next())}
          class="flex-row items-center gap-1.5 px-3 py-[7px] hover:bg-hover"
        >
          <Icon name="plus" size={14} />
          <Text class="text-xs font-medium text-muted-foreground">{`Add ${kindDisplayLabel(next())}`}</Text>
        </Pressable>
        <Menu
          width={180}
          entries={kinds().map((kind) => ({
            label: kindDisplayLabel(kind),
            disabled: kind === next(),
            onSelect: () => actions.addBlock(kind),
          }))}
          trigger={
            <Pressable
              accessibilityLabel="Choose block kind"
              tooltip={<Tip>Choose block kind</Tip>}
              class="flex-1 justify-center border-l border-border px-2 hover:bg-hover"
            >
              <Icon name="chevron-down" size={14} />
            </Pressable>
          }
        />
      </View>
    );
  }

  const setHandle = (next: EditorHandle) => {
    handle = next;
    editorApi.set(next);
    setEditorHandle({
      openSpeakerMenu: () => {
        const block = actions.blockOf(focusedBlock());
        if (!block || (block.speaker === undefined && !kindAllowsSpeaker(block.kind, prayer()!))) return;
        openSpeakerPicker(block.id, caret?.blockId === block.id ? caret.rect : null);
      },
      toggleNote: () => {
        const range = handle.selection();
        if (range) actions.toggleNote(range);
      },
      caret: () => handle.selection(),
    });
  };

  const speakerPicker = signal<{ blockId: string; x: number; y: number } | null>(null);
  const openSpeakerPicker = (blockId: string, at: Box | null) =>
    speakerPicker.set({
      blockId,
      x: at ? at.x : Math.max(0, hostWidth() - 260),
      y: at ? at.y + at.height + TOP : 48,
    });

  const onFlush = () => handle?.flush();
  windowShim.addEventListener(FLUSH_EDITS_EVENT, onFlush);
  cleanup(() => {
    windowShim.removeEventListener(FLUSH_EDITS_EVENT, onFlush);
    handle?.flush();
    setEditorHandle(null);
    editorApi.set(null);
  });

  const noteAt = computed(() => {
    const chosen = selection();
    if (chosen) return { ...chosen, overNote: chosen.overNote };
    const hovered = noteHover();
    return hovered ? { ...hovered, overNote: true } : null;
  });
  // What the button acts on: kept while it is shown, so a press still lands
  // after the text lost its selection to the button's own focus.
  effect(() => {
    const at = noteAt();
    if (at) noteTarget = at;
  });
  // Centred above the text it marks.
  const notePosition = () => {
    const rect = noteAt()?.rect;
    if (!rect) return { left: Math.max(0, hostWidth() / 2 - 17), bottom: 16 };
    return {
      left: Math.max(0, rect.x + rect.width / 2 - 17),
      top: rect.y + TOP - 36,
    };
  };

  return (
    <View
      testID="editor"
      ref={(node) => (host = node)}
      class="min-h-0 flex-1 bg-card"
      onLayout={({ bounds }) => hostWidth.set(bounds.size.width)}
    >
      <If when={!own}>
        <Labels />
      </If>
      <View class="min-h-0 flex-1">
        <PrayerEditor
          ref={setHandle}
          documentId={documentId()}
          columns={columns()}
          rows={rows()}
          styles={styles()}
          fontSize={appearance().editorFontSize}
          columnMaxWidth={maxColumn()}
          matches={matches()}
          activeRow={speakerPicker()?.blockId ?? (contextAt()?.blockId ?? (chromeMenu() || overChrome() ? shownId() : null))}
          bar={chromeBar()}
          footer={own ? () => own.layer(rowRects) : () => <AddBlock />}
          layer={own !== undefined}
          lead={lead()}
          unclear={own?.unclear?.() ?? []}
          onUnclearHover={(rect) => unclearAt.set(rect)}
          onCommit={actions.commit}
          onUncommittedChange={actions.uncommittedChange}
          onSplit={actions.split}
          onSpillToNext={actions.spill}
          onSpeakerClick={({ blockId, rect }) => openSpeakerPicker(blockId, rect)}
          onNoteHover={(note) => {
            if (!note) return dropNoteSoon();
            keepNote();
            noteHover.set(note);
          }}
          onMergePrevious={(cell) => actions.join(cell, true)}
          onMergeNext={(cell) => actions.join(cell, false)}
          onToggleNote={actions.toggleNote}
          onUndoRequest={() => sendCommand("undo")}
          onRedoRequest={() => sendCommand("redo")}
          onSelectionChange={(next) => {
            own?.onSelection?.(next);
            if (next?.rect) caret = { blockId: next.blockId, rect: next.rect };
            // The surface lost its focus to the note button: the selection stays for the press.
            if (overNoteChrome && !textFocused && !(next && next.start !== next.end)) {
              selectionOverNote = false;
              editorProbe.selection = "";
              return;
            }
            selectionOverNote = next?.overNote === true;
            selection.set(next && next.start !== next.end && !own?.shows?.(next) ? next : null);
            editorProbe.selection = next && next.start !== next.end ? handle.selectionText() : "";
          }}
          onFocusChange={(cell) => {
            menuKey(cell);
            if (cell) {
              textFocused = true;
              overNoteChrome = false;
              focusedBlock.set(cell.blockId);
              chatBlocks.set([cell.blockId]);
            } else {
              textFocused = false;
              if (!overNoteChrome) selection.set(null);
            }
          }}
          onHoverRow={(blockId) => {
            if (!blockId) return dropChromeSoon();
            keepChrome();
            if (!chromeMenu()) shownId.set(blockId);
          }}
          onContextMenu={(at) => void openContextMenu(at)}
          onRowRects={(rects) => {
            rowRects.set(rects);
            // The new surface has its rows now: it can scroll.
            if (returning && rects.length > 0) {
              const { path: at, blockId, caret: placed } = returning;
              returning = null;
              if (at === untracked(path)) {
                queueMicrotask(() => {
                  handle?.reveal(blockId, "start");
                  if (placed) handle?.focus(placed.blockId, placed.column, placed.start, placed.end);
                  const hit = takeWantedHit();
                  if (hit) handle?.revealHit(hit.blockId, variantKey(hit.col), hit.start, hit.end);
                });
              }
            }
          }}
          onScrollAnchor={(blockId) => {
            const open = at();
            if (open && blockId) scrollMemory.set(open, blockId);
            scrollAnchor.set(blockId);
          }}
        />
      </View>
      <If when={chromeShown()}>
        <Chrome />
      </If>
      <If when={unclearAt()}>
        <View
          class="pointer-events-none absolute rounded-md border border-border bg-popover px-2 py-1 shadow-sm"
          style={{ left: unclearAt()!.x, top: unclearAt()!.y + TOP - 30 }}
        >
          <Text class="text-xs text-popover-foreground">Unclear in the scan</Text>
        </View>
      </If>
      <If when={noteAt() && (!noteAt()!.rect || inView(noteAt()!.rect!.y, 36))}>
        <NoteButton
          style={notePosition()}
          over={noteAt()!.overNote}
          onMouseEnter={() => {
            overNoteChrome = true;
            keepNote();
          }}
          onMouseLeave={() => {
            overNoteChrome = false;
            if (!textFocused) selection.set(null);
            else if (!selection()) dropNoteSoon();
          }}
          onFocusIn={() => (overNoteChrome = true)}
          onFocusOut={() => {
            overNoteChrome = false;
            if (!textFocused) selection.set(null);
          }}
          onUnmount={() => {
            overNoteChrome = false;
          }}
          onPress={() => {
            const shown = noteAt();
            // A kept range counts only while it is still the surface's selection.
            const current = handle.selection();
            const kept =
              noteTarget &&
              current &&
              current.blockId === noteTarget.blockId &&
              current.column === noteTarget.column &&
              current.start === noteTarget.start &&
              current.end === noteTarget.end
                ? noteTarget
                : null;
            const range = shown ?? kept;
            overNoteChrome = false;
            if (!range) return;
            noteHover.set(null);
            actions.toggleNote(range);
          }}
        />
      </If>
      <If when={contextAt()}>
        <PointMenu
          x={contextAt()!.x}
          y={contextAt()!.y}
          entries={actions.contextEntries(contextAt())}
          onClose={() => contextAt.set(null)}
        />
      </If>
      <If when={speakerPicker()}>
        <SpeakerPicker
          x={speakerPicker()!.x}
          y={speakerPicker()!.y}
          entries={actions.speakerChoices(actions.blockOf(speakerPicker()!.blockId)!)}
          scope={actions.speakerScope(actions.blockOf(speakerPicker()!.blockId)!)}
          onClose={() => speakerPicker.set(null)}
        />
      </If>
    </View>
  );
}

/** Dropdown rows (not the context submenu) fill the chosen one. */
const pickOne = (entries: MenuEntry[]): MenuEntry[] =>
  entries.map((e) => ("label" in e ? { ...e, active: e.checked } : e));
