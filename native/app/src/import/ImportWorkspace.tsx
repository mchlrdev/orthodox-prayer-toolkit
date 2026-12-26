/**
 * The open Import draft (ImportWorkspace.tsx): header, the language shown, the
 * model's progress, the normal editor with the Source beside it, and what is
 * left to check.
 */
import { findFrom } from "../editor/handle";
import { modalCount } from "../ui/Modal";
import { cleanup, computed, effect, keymap, signal, Text, untracked, View } from "nsh";
import {
  draftBlockSegments,
  draftBlockPlainText,
  draftBlockVisible,
  draftChecks,
  locateValidationErrors,
  resolveSpeakerLabel,
  unreadPagesNote,
  type ImportOp,
  type SourceSegment,
} from "@orthodox-prayer-toolkit/core";
import { importContentErrors } from "@orthodox-prayer-toolkit/import/importDraft/contentErrors";
import { segmentIndex, segmentsAbove, sourceOfVariant } from "@orthodox-prayer-toolkit/import/importDraft/sourceView";
import { changeLines } from "@orthodox-prayer-toolkit/import/builtInModel/changeLines";
import { chatSpeakerName } from "@orthodox-prayer-toolkit/import/builtInModel/chatLabels";
import { modelDeviceShort } from "@orthodox-prayer-toolkit/import/builtInModel/modelStatusText";
import { getImportApi, type ModelDeviceInfo } from "@orthodox-prayer-toolkit/import/host";
import { flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import { isUnlimitedColumnWidth } from "@orthodox-prayer-toolkit/editor/languageFontPrefs";
import { variantName } from "@orthodox-prayer-toolkit/editor/languageName";
import { variantKey, type ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { EditorHost, type ImportEditor } from "../features/EditorHost";
import { FindPanel, ReplaceAllDialog } from "../features/FindPanel";
import { appearance, editorApi, focusedBlock } from "../app/ui";
import { columnLayout } from "../editor/geometry";
import type { CellRange, EditorMatch } from "../editor/types";
import { Button, IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Menu } from "../ui/Menu";
import { ConfirmDialog } from "../ui/Modal";
import { Spinner } from "../ui/Spinner";
import { Tip } from "../ui/Tip";
import { shortcut } from "../platform/shortcut";
import { ColumnTitle } from "../features/ColumnHead";
import { DraftTitle } from "./DraftTitle";
import { discardImport, draftFinder, editLanguage, importDialogOpen, imports, moreFrom, pickImport, saveOpen, addLanguageOpen, sourceFiles } from "./store";
import { PAGE_WIDTH, PdfPane, resetPagePictures } from "./PdfPane";
import { sourceColumn, sourceGap, sourceWidth, type ChatMarks } from "./SourceColumn";
import { focusOffer, OFFER_SHORTCUT, type OfferView } from "./Offer";
import { setShownVariant } from "./ui";
import { Pressable } from "../ui/Pressable";

const UNREAD_TIP = "Scanned pages in a PDF with text are not read.";

const sameRange = (a: CellRange, b: CellRange) => a.blockId === b.blockId && a.column === b.column && a.start === b.start && a.end === b.end;

export function ImportWorkspace() {
  const draft = pickImport((s) => s.draft.draft);
  const prayer = pickImport((s) => s.draft.prayer);
  const session = pickImport((s) => s.draft.session);
  const canUndo = pickImport((s) => s.draft.canUndo);
  const canRedo = pickImport((s) => s.draft.canRedo);
  const progress = pickImport((s) => s.firstDraft.progress);
  const draftError = pickImport((s) => s.firstDraft.error);
  const stopped = pickImport((s) => s.firstDraft.stopped);
  const checking = pickImport((s) => s.firstDraft.checking);
  const chat = pickImport((s) => s.chat);

  /** The Variant the preview shows; the others are checked through the menu. */
  const shownKey = signal(untracked(draft)?.variants[0]!.key ?? "");
  const variant = () => draft()?.variants.find((v) => v.key === shownKey()) ?? draft()?.variants[0];
  const col = computed<ActiveVariant>(() => {
    const v = variant();
    return v ? { lang: v.lang, variant: v.variant } : { lang: "", variant: "" };
  });
  const visible = computed<ActiveVariant[]>(() => [col()]);
  // A language just added is the one to check first.
  let seen = untracked(draft)?.variants.length ?? 0;
  effect(() => {
    const list = draft()?.variants ?? [];
    untracked(() => {
      if (list.length > seen) shownKey.set(list[list.length - 1]!.key);
      seen = list.length;
    });
  });
  effect(() => {
    const v = variant();
    untracked(() => setShownVariant(v?.key));
  });
  cleanup(() => setShownVariant(undefined));

  /** The file or text the shown language comes from: the header, pages and boxes are its. */
  const source = computed(() => {
    const d = draft();
    const v = variant();
    return d && v ? sourceOfVariant(d, v.key) : undefined;
  });
  const pageFile = computed(() => {
    const s = source();
    return s && (s.format === "pdf" || s.format === "image") ? (sourceFiles()[s.id] ?? null) : null;
  });

  const errors = computed(() => {
    const p = prayer();
    return p ? importContentErrors(p) : [];
  });
  const problemBlocks = computed(() => {
    const p = prayer();
    if (!p || errors().length === 0) return [];
    return [...new Set(locateValidationErrors(p, errors()).flatMap((e) => (e.blockId ? [e.blockId] : [])))];
  });
  const checks = computed(() => draft() ? draftChecks(draft()!) : null);
  const doubts = () => checks()?.words ?? [];
  /** Those of the language shown, to mark in the text. */
  const unclear = computed<EditorMatch[]>(() => {
    const column = variantKey(col());
    return doubts()
      .filter((w) => w.variant === variant()?.key)
      .map((w) => ({ blockId: w.blockId, column, start: w.start, end: w.end, current: false }));
  });
  const toCheckBlocks = () => checks()?.blocks ?? [];
  const toCheck = () => {
    const what = checks()!.what;
    const n = toCheckBlocks().length;
    const noun = what.size === 1 ? [...what][0]! : "block";
    return `${n} ${noun}${n === 1 ? "" : "s"} to check`;
  };
  const unpaired = computed(() => {
    const d = draft();
    const p = prayer();
    if (!d || !p || d.variants.length < 2) return [];
    return p.structure.filter((b) => b.translations.length < d.variants.length).map((b) => b.id);
  });

  const apply = (ops: ImportOp[]) => void imports().draft.apply(ops);

  const focusColumn = () => variantKey(untracked(col));
  /**
   * What is in hand: where the caret or selection stands in the text. `whole`:
   * a Block was gone to with it, so it is the Block, also where an unclear word
   * starts it; a caret that moves, or a word gone to, is a word again.
   */
  const caret = signal<(CellRange & { whole?: true }) | null>(null);
  /** The word gone to: selected to be seen, until the selection is elsewhere. */
  let shownWord: CellRange | null = null;
  const moved = (at: CellRange) => {
    if (shownWord && !sameRange(shownWord, at)) shownWord = null;
    const held = untracked(caret);
    // The editor reports where it was put: that is no move of the user's.
    if (!(held?.whole && sameRange(held, at))) caret.set(at);
  };
  /** Takes the Block in hand, with the caret at its start. */
  const select = (blockId: string, align: "nearest" | "center" = "nearest") => {
    const column = focusColumn();
    caret.set({ blockId, column, start: 0, end: 0, whole: true });
    const api = untracked(editorApi);
    const d = untracked(draft);
    const at = d?.blocks.findIndex((b) => b.id === blockId) ?? -1;
    if (d && at >= 0 && !draftBlockVisible(d, d.blocks[at]!)) {
      // A left-out row hangs under the Block before it; no text takes the caret.
      api?.blur();
      const above = d.blocks.slice(0, at).reverse().find((b) => draftBlockVisible(d, b));
      if (above) api?.reveal(above.id, align);
      else api?.scrollTo(0);
      return;
    }
    api?.reveal(blockId, align);
    api?.focus(blockId, column, 0);
  };
  /** Go to the next of these Blocks after the one being edited (wraps). */
  const jumpToNext = (ids: readonly string[]) => {
    if (ids.length === 0) return;
    const order = untracked(draft)?.blocks.map((b) => b.id) ?? [];
    const active = untracked(focusedBlock);
    const at = active ? order.indexOf(active) : -1;
    const next = ids.find((id) => order.indexOf(id) > at) ?? ids[0]!;
    select(next, "center");
    untracked(editorApi)?.flash(next);
  };

  // --- What there is to check, one after the other -------------------------
  type Word = ReturnType<typeof doubts>[number];
  /** The unclear word in hand: the one the caret or selection is in, or was last. */
  const atWord = computed(() => {
    const at = caret();
    if (!at || at.whole || at.column !== variantKey(col())) return null;
    return (
      doubts().find((w) => w.blockId === at.blockId && w.variant === variant()?.key && at.start >= w.start && at.start <= w.end) ?? null
    );
  });
  /** Selects the word, in its language and in view. */
  const showWord = (word: Word) => {
    const select = () => {
      const api = untracked(editorApi);
      api?.reveal(word.blockId, "center");
      shownWord = { blockId: word.blockId, column: focusColumn(), start: word.start, end: word.end };
      api?.focus(word.blockId, focusColumn(), word.start, word.end);
      api?.revealHit(word.blockId, focusColumn(), word.start, word.end);
    };
    if (untracked(variant)?.key === word.variant) return select();
    shownKey.set(word.variant);
    // Once the other language stands in the column.
    setTimeout(select);
  };
  /** An unclear word, or (`start` -1) a Block with something else to check. */
  type Todo = { blockId: string; variant: string; start: number; word?: Word };
  const blockTodos = (): Todo[] => untracked(toCheckBlocks).map((blockId) => ({ blockId, variant: untracked(variant)!.key, start: -1 }));
  const wordTodos = (): Todo[] => untracked(doubts).map((word) => ({ ...word, word }));
  const everything = () => [...blockTodos(), ...wordTodos()];
  /** Goes to the next of these after the caret (wraps): the language shown is finished first. */
  const goOn = (todos: Todo[], after?: Todo) => {
    const d = untracked(draft);
    if (!d || todos.length === 0) return;
    const shown = untracked(variant)!.key;
    const rank = (t: Todo) => [
      Number(t.variant !== shown),
      d.variants.findIndex((v) => v.key === t.variant),
      d.blocks.findIndex((b) => b.id === t.blockId),
      t.start,
    ];
    const compare = (x: Todo, y: Todo) => {
      const [a, b] = [rank(x), rank(y)];
      return a.map((n, i) => n - b[i]!).find((n) => n !== 0) ?? 0;
    };
    const sorted = [...todos].sort(compare);
    // The caret counts only in the column on screen: it may be left from another language.
    const held = untracked(caret);
    const here = held && held.column === focusColumn() ? held : null;
    const from = after ?? (here ? { blockId: here.blockId, variant: shown, start: here.whole ? -1 : here.start } : undefined);
    const next = (from && sorted.find((t) => compare(t, from) > 0)) ?? sorted[0]!;
    if (next.word) return showWord(next.word);
    select(next.blockId, "center");
    untracked(editorApi)?.flash(next.blockId);
  };
  const confirmWord = () => {
    const word = untracked(atWord);
    if (!word) return;
    apply([{ op: "confirmWords", words: [word.word] }]);
    goOn(everything(), { ...word, word });
  };
  /** ✓ for what is in hand: the word, else all there is to check on the Block; on to the next. */
  const confirmHere = () => {
    if (untracked(atWord)) return confirmWord();
    const at = untracked(caret)?.blockId;
    const block = untracked(draft)?.blocks.find((b) => b.id === at);
    const check = block && untracked(checks)?.byBlock.get(block.id);
    if (!block || !check) return;
    const ops: ImportOp[] = [
      ...check.decisions.map(({ what }): ImportOp => ({ op: "confirm", block: block.id, what })),
      ...check.pairs
        .map((p): ImportOp => ({ op: "confirm", block: block.id, what: "pair", variant: p.variant })),
      ...(check.out ? [{ op: "confirm", block: block.id, what: "out" } as const] : []),
    ];
    if (ops.length === 0) return;
    apply(ops);
    goOn(everything(), { blockId: block.id, variant: untracked(variant)!.key, start: -1 });
  };
  /** The word under the ✓, as it reads. */
  const wordText = () => {
    const d = draft();
    const word = atWord();
    const block = d?.blocks.find((b) => b.id === word?.blockId);
    return d && word && block ? draftBlockPlainText(d, block, word.variant).slice(word.start, word.end) : "";
  };
  for (const [keys, run] of [
    ["mod+j", () => goOn(everything())],
    ["mod+shift+j", confirmHere],
  ] as const) {
    cleanup(
      keymap.bind(keys, () => {
        if (!importDialogOpen() && modalCount() === 0) run();
      }),
    );
  }

  // --- The chat's marks ----------------------------------------------------
  const highlight = computed(() => {
    const c = chat();
    const d = draft();
    const answer = c.messages.find((m) => m.id === c.highlighted);
    // Marked while the answer is the latest change; the next edit ends it.
    if (!d || answer?.role !== "assistant" || answer.outcome?.kind !== "import" || !c.canUndo(answer.id)) return null;
    const target = { importDraft: d, prayer: null };
    const speaker = (id: string) => chatSpeakerName(target, id);
    return { lines: new Map(changeLines(answer.outcome.changes, speaker).map((l) => [l.block, l.text])) };
  });

  // --- Where the model runs, while it sorts --------------------------------
  const device = signal<ModelDeviceInfo | null>(null);
  // computed: the effect below runs as a sorting starts, not on every count.
  const sorting = computed(() => progress() !== null);
  effect(() => {
    if (!sorting()) return;
    const api = getImportApi();
    cleanup(api.onModelDevice((next) => device.set(next)));
    void api.getModelDevice().then(
      (next) => {
        if (next) device.set(next);
      },
      () => undefined,
    );
  });

  // --- "Give Priest to 3 more" -----------------------------------------------
  const suggestion = pickImport((s) => s.draft.offer);
  const pointing = signal(false);
  const pointed = computed(() => new Set(pointing() ? suggestion()?.targets : []));
  /** The Block that had the caret when the offer appeared. */
  let home: string | null = null;
  let offeredAt = 0;
  let offered = "";
  effect(() => {
    const next = suggestion();
    untracked(() => {
      const key = next ? `${next.block}\n${next.key}` : "";
      if (key === offered) return;
      offered = key;
      offeredAt = Date.now();
      home = focusedBlock();
      pointing.set(false);
    });
  });
  // A jump elsewhere takes it away. The change itself may move the caret first.
  effect(() => {
    const at = focusedBlock();
    untracked(() => {
      const next = suggestion();
      if (!next || at === null) return;
      if (Date.now() - offeredAt < 300) home = at;
      else if (at !== next.block && at !== home) imports().draft.closeOffer();
    });
  });
  /** Back to the text after the keyboard was on the offer. */
  const backToText = () => {
    const at = untracked(focusedBlock);
    if (at) select(at);
  };
  const offer: OfferView = {
    suggestion: () => suggestion(),
    // As the speaker menus name them.
    speakerName: (id) => resolveSpeakerLabel(untracked(prayer)!, untracked(col), id, "name"),
    accept: () => {
      const chosen = untracked(suggestion);
      if (!chosen) return;
      // Typing not yet committed goes in first.
      flushPendingEdits();
      imports().draft.acceptOffer(chosen);
      backToText();
    },
    dismiss: () => {
      imports().draft.dismissOffer();
      backToText();
    },
    leave: backToText,
    point: (on) => pointing.set(on),
  };
  cleanup(
    keymap.bind(OFFER_SHORTCUT.toLowerCase(), () => {
      if (!importDialogOpen() && modalCount() === 0) focusOffer();
    }),
  );

  // --- The editor and its Source column ------------------------------------
  const marks = computed<ChatMarks | null>(() => highlight());
  const column = sourceColumn({
    draft,
    prayer,
    shown: () => variant()?.key ?? "",
    active: focusedBlock,
    held: () => (caret()?.whole ? caret()!.blockId : null),
    pending: () => progress()?.pending ?? null,
    marks,
    pages: () => pageFile() !== null,
    apply,
    pairInOrder: (op) => imports().firstDraft.pairInOrder(op),
    select,
    showWord: (blockId, key) => {
      const word = untracked(doubts).find((w) => w.blockId === blockId && w.variant === key);
      if (word) showWord(word);
    },
    offer,
    pointed,
  });
  const lead = () => (pageFile() ? 0 : sourceWidth() + sourceGap());
  const editor: ImportEditor = {
    prayer: () => prayer(),
    visible,
    documentId: () => `import\n${session()}`,
    edits: untracked(() => imports().draft.edits),
    more: {
      speakers: (blockId) => moreFrom.set({ pane: "speakers", blockId, group: false }),
      kinds: (blockId, group) => moreFrom.set({ pane: "kinds", blockId, group }),
    },
    errors,
    lead,
    finder: draftFinder,
    tails: column.tails,
    heads: column.heads,
    layer: column.layer,
    unclear,
    // Kept when the editor loses the focus (the pane's buttons): it stays in hand.
    onSelection: (at) => at && moved(at),
    shows: (at) => shownWord !== null && sameRange(shownWord, at),
  };

  // --- The pages of a PDF or scan ------------------------------------------
  resetPagePictures();
  cleanup(resetPagePictures);
  const segments = computed<SourceSegment[]>(() => source()?.segments ?? []);
  const sourceId = computed(() => source()?.id ?? "");
  /** Each file keeps the page it was left on. */
  const pages = signal<Record<string, number>>({});
  const page = () => pages()[sourceId()] ?? 1;
  const setPage = (next: number) => pages.update((all) => ({ ...all, [untracked(sourceId)]: next }));
  const range = signal<{ anchor: string; ids: Set<string> } | null>(null);
  // A selection is of the file on screen.
  effect(() => {
    sourceId();
    untracked(() => range.set(null));
  });
  const excluded = computed(() => new Set(draft()?.excluded ?? []));
  const numbers = computed(() => {
    const d = draft();
    return new Map(d ? [...segmentIndex(d)].map(([id, info]) => [id, info.n] as const) : []);
  });
  const unsureSegments = computed(() => new Set(checks()?.uncertain.flatMap((b) => draftBlockSegments(b))));
  const activeSegments = computed(() => {
    const block = draft()?.blocks.find((b) => b.id === caret()?.blockId);
    return new Set(block ? draftBlockSegments(block) : []);
  });
  /**
   * What the pane shows beside the Source the language shown has: the unclear
   * word in hand, else the Block in hand in that language.
   */
  const inHand = computed(() => {
    if (!pageFile()) return null;
    const word = atWord();
    const block = draft()?.blocks.find((b) => b.id === caret()?.blockId);
    if (!word && !block) return null;
    const spans = block?.content[variant()!.key] ?? [];
    const own = spans.flatMap((s) => ("seg" in s ? [s.seg] : []));
    const ids = word ? [word.segment] : own.length > 0 ? own : draftBlockSegments(block!);
    const segment = ids.map((id) => segments().find((s) => s.id === id)).find((s) => s?.area);
    if (!segment?.area) return null;
    const box = word?.box ?? segment.area;
    return { key: `${segment.id} ${box.x} ${box.y}`, page: segment.area.page, box, word: Boolean(word?.box) };
  });
  // Another thing in hand: its page.
  effect(() => {
    inHand()?.key;
    untracked(() => {
      const at = inHand();
      if (!at || at.page === page()) return;
      setPage(at.page);
      range.set(null);
    });
  });
  const segmentClick = (segment: string, extend: boolean) => {
    const current = untracked(range);
    const all = untracked(segments);
    if (extend && current) {
      const a = all.findIndex((s) => s.id === current.anchor);
      const b = all.findIndex((s) => s.id === segment);
      const [from, to] = a <= b ? [a, b] : [b, a];
      range.set({ anchor: current.anchor, ids: new Set(all.slice(from, to + 1).map((s) => s.id)) });
      return;
    }
    const d = untracked(draft)!;
    const block = untracked(excluded).has(segment)
      ? undefined
      : d.blocks.find((b) => draftBlockVisible(d, b) && draftBlockSegments(b).includes(segment));
    if (block) {
      range.set({ anchor: segment, ids: new Set() });
      select(block.id);
    } else range.set({ anchor: segment, ids: new Set([segment]) });
  };
  const rangeIds = () => [...(range()?.ids ?? [])];
  const applyRange = (ops: ImportOp[]) => {
    apply(ops);
    range.set(null);
  };
  /** The file's paragraphs that stand before the selection. */
  const above = () => segmentsAbove(segments(), rangeIds());
  const startHere = () => {
    const first = untracked(above);
    if (first.length === 0) return;
    applyRange([{ op: "setExcluded", segments: first, excluded: true }]);
  };

  // --- Header ---------------------------------------------------------------
  const finding = draftFinder.pick((f) => f.state.open);
  const confirmDiscard = signal(false);
  const width = signal(0);
  /** Where the text's column stands. */
  const textColumn = () => {
    const max = appearance();
    const maxColumn = isUnlimitedColumnWidth(max.columnWidth) ? 100_000 : max.columnWidth * max.editorFontSize;
    const before = pageFile() ? PAGE_WIDTH + 72 : lead();
    const layout = columnLayout(width() - before, 1, maxColumn);
    return { left: before + layout.rowLeft, width: layout.columnWidth };
  };

  const save = () => {
    flushPendingEdits();
    if (untracked(problemBlocks).length > 0) jumpToNext(untracked(problemBlocks));
    else saveOpen.set(true);
  };

  const Banner = () => (
    <If
      when={progress()}
      else={
        <If when={draftError()}>
          <View role="alert" testID="model-banner" class="mx-5 mb-2.5 flex-row items-center gap-2.5 rounded-lg bg-hover px-2.5 py-2">
            <Icon name="alert-triangle" size={12} class="tint-brand" />
            <Text class="min-w-0 flex-1 text-xs text-muted-foreground">{`Sorting stopped: ${draftError()}`}</Text>
            <Pressable testID="resume-sorting" accessibilityLabel="Try again" onPress={() => imports().firstDraft.resume()} class="">
              <Text class="text-xs font-medium text-foreground">Try again</Text>
            </Pressable>
            <IconButton icon="x" iconSize={12} size={16} label="Dismiss" onPress={() => imports().firstDraft.dismissError()} />
          </View>
        </If>
      }
    >
      <View role="status" testID="model-banner" class="mx-5 mb-2.5 flex-row items-center gap-2.5 rounded-lg bg-hover px-2.5 py-2">
        <Spinner size={12} />
        <Text class="text-xs text-foreground">
          {progress()!.total > 0 ? `Sorting ${progress()!.done} of ${progress()!.total}` : "Sorting…"}
        </Text>
        <Text class="min-w-0 flex-1 text-xs text-muted-foreground">{device() ? modelDeviceShort(device()!) : ""}</Text>
        <Pressable testID="stop-sorting" accessibilityLabel="Stop" onPress={() => imports().firstDraft.stop()} class="">
          <Text class="text-xs font-medium text-foreground">Stop</Text>
        </Pressable>
      </View>
    </If>
  );

  const StatusItem = (props: { onPress: () => void; children: unknown; testID: string; label: string }) => (
    <Pressable testID={props.testID} accessibilityLabel={props.label} onPress={() => props.onPress()} class="flex-row items-center gap-1.5">
      {props.children as never}
    </Pressable>
  );

  return (
    <View testID="import-workspace" class="min-h-0 flex-1 bg-background" onLayout={({ bounds }) => width.set(bounds.size.width)}>
      <View class="shrink-0 border-b border-border bg-glass">
        <View class="flex-row items-center justify-between gap-3 px-8 pb-2.5 pt-3">
          <View class="min-w-0 flex-1 gap-px">
            <DraftTitle of={variant} />
            <If when={source()?.name}>
              <View class="flex-row items-center gap-3">
                <Text class="line-clamp-1 min-w-0 shrink text-xs leading-4 text-muted-foreground">{source()?.name ?? ""}</Text>
                <If when={unreadPagesNote(source())}>
                  <View testID="unread-pages" class="flex-row items-center gap-1" tooltip={<Tip>{UNREAD_TIP}</Tip>}>
                    <Icon name="alert-triangle" size={11} class="tint-brand" />
                    <Text class="text-xs leading-4 text-foreground">{unreadPagesNote(source())}</Text>
                  </View>
                </If>
              </View>
            </If>
          </View>
          <View class="flex-row items-center gap-1.5">
            <IconButton icon="arrow-back-up" iconSize={15} size={26} label="Undo" tip={`Undo (${shortcut("Mod+Z")})`} disabled={!canUndo()} onPress={() => imports().draft.undo()} />
            <IconButton icon="arrow-forward-up" iconSize={15} size={26} label="Redo" tip={`Redo (${shortcut("Mod+Shift+Z")})`} disabled={!canRedo()} onPress={() => imports().draft.redo()} />
            <IconButton icon="search" iconSize={15} size={26} label="Find" tip={`Find (${shortcut("Mod+F")})`} pressed={finding()} onPress={() => draftFinder.now().toggleFind({ from: findFrom() })} />
            <View class="h-4 w-px bg-border" />
            <Button variant="subtle" size="xs" testID="discard" onPress={() => confirmDiscard.set(true)}>
              Discard
            </Button>
            <Button variant="filled" size="xs" testID="save-to-library" disabled={(prayer()?.structure.length ?? 0) === 0} onPress={save}>
              Save to Library
            </Button>
          </View>
        </View>

        <View class="h-[35px] flex-row items-center border-t border-border">
          <View class="absolute flex-row items-center gap-2" style={{ left: 36 }}>
            <Text class="text-[11px] font-semibold text-muted-foreground">Original</Text>
          </View>
          {/* As the editor's column header, over the text. */}
          <View class="absolute flex-row items-center justify-between gap-1.5 px-3" style={{ left: textColumn().left, width: textColumn().width }}>
            <Menu
              width={220}
              align="start"
              entries={[
                ...(draft()?.variants ?? []).map((v) => ({
                  label: variantName(v, draft()?.variants),
                  checked: v.key === variant()?.key,
                  onSelect: () => shownKey.set(v.key),
                })),
                { divider: true as const },
                { label: "Change language…", onSelect: () => editLanguage.set({ key: variant()!.key, what: "change" }) },
                // The first language is the text itself.
                ...(variant() && variant()!.key !== draft()!.variants[0]!.key
                  ? [{ label: `Remove ${variantName(variant()!, draft()!.variants)}…`, onSelect: () => editLanguage.set({ key: variant()!.key, what: "remove" }) }]
                  : []),
              ]}
              trigger={<ColumnTitle testID="shown-language" label="Shown language" name={variantName(col(), draft()?.variants)} />}
            />
            <Button variant="subtle" size="compact" icon="plus" testID="add-language" onPress={() => addLanguageOpen.set(true)}>
              Add translation
            </Button>
          </View>
        </View>
        <If when={finding()}>
          <FindPanel finder={draftFinder} />
        </If>
        <Banner />
      </View>

      <View class="min-h-0 flex-1 flex-row">
        <If when={pageFile()}>
          <View class="min-h-0 shrink-0 gap-2 py-3 pl-5 pr-3">
            <PdfPane
              file={pageFile()!}
              image={source()?.format === "image"}
              segments={segments()}
              page={page()}
              onPageChange={(next) => {
                setPage(next);
                range.set(null);
              }}
              excluded={excluded()}
              numbers={numbers()}
              unsure={unsureSegments()}
              active={activeSegments()}
              at={inHand()}
              selected={range()?.ids ?? new Set()}
              onSegmentClick={segmentClick}
            />
            <If when={rangeIds().length > 0}>
              <View accessibilityLabel="Selection" class="flex-row items-center self-center rounded-lg border border-border bg-popover p-[3px] shadow-sm">
                <If when={rangeIds().some((id) => !excluded().has(id))}>
                  <Button size="compact" variant="subtle" onPress={() => applyRange([{ op: "setExcluded", segments: rangeIds(), excluded: true }])}>
                    Leave out
                  </Button>
                </If>
                <If when={rangeIds().some((id) => excluded().has(id))}>
                  <Button size="compact" variant="subtle" onPress={() => applyRange([{ op: "setExcluded", segments: rangeIds(), excluded: false }])}>
                    Restore
                  </Button>
                </If>
                <Button size="compact" variant="subtle" disabled={above().length === 0} onPress={startHere}>
                  Start here
                </Button>
                <IconButton icon="x" iconSize={12} size={24} label="Clear selection" onPress={() => range.set(null)} />
              </View>
            </If>
          </View>
        </If>
        <View class="min-w-0 flex-1">
          <If when={(prayer()?.structure.length ?? 0) > 0} else={column.alone()}>
            <EditorHost draft={editor} />
          </If>
        </View>
      </View>

      <If when={stopped() || checking() || problemBlocks().length > 0 || toCheckBlocks().length > 0 || doubts().length > 0 || unpaired().length > 0}>
        <View testID="import-status" class="shrink-0 flex-row items-center gap-3.5 border-t border-border bg-popover px-6 py-2.5">
          <If when={problemBlocks().length > 0}>
            <StatusItem testID="problems" label="Problems" onPress={() => jumpToNext(problemBlocks())}>
              <Icon name="alert-triangle" size={12} class="tint-brand" />
              <Text class="text-xs text-muted-foreground">{`${problemBlocks().length} ${problemBlocks().length === 1 ? "problem" : "problems"}`}</Text>
            </StatusItem>
          </If>
          <If when={toCheckBlocks().length > 0}>
            <View tooltip={<Tip>{shortcut("Mod+J")}</Tip>}>
              <StatusItem testID="to-check" label="To check" onPress={() => goOn(blockTodos())}>
                <View class="size-[5px] rounded-full bg-warning" />
                <Text class="text-xs text-muted-foreground">{toCheck()}</Text>
              </StatusItem>
            </View>
          </If>
          <If when={doubts().length > 0}>
            <View class="flex-row items-center gap-1">
              <StatusItem testID="unclear-words" label="Unclear words" onPress={() => goOn(wordTodos())}>
                <View class="size-[5px] rounded-full bg-warning" />
                <Text class="text-xs text-muted-foreground">{`${doubts().length} unclear ${doubts().length === 1 ? "word" : "words"}`}</Text>
              </StatusItem>
              <If when={atWord()}>
                <IconButton
                  icon="check"
                  iconSize={12}
                  size={16}
                  testID="confirm-word"
                  label={`“${wordText()}” is right`}
                  tip={`Right as it is (${shortcut("Mod+Shift+J")})`}
                  onPress={confirmWord}
                />
              </If>
            </View>
          </If>
          <If when={unpaired().length > 0}>
            <StatusItem testID="unpaired" label="Unpaired" onPress={() => jumpToNext(unpaired())}>
              <Icon name="link" size={12} />
              <Text class="text-xs text-muted-foreground">{`${unpaired().length} without a match`}</Text>
            </StatusItem>
          </If>
          <If when={stopped()}>
            <View testID="sorting-stopped" class="flex-row items-center gap-1.5">
              <Text class="text-xs text-muted-foreground">Sorting stopped</Text>
              <Pressable testID="continue-sorting" accessibilityLabel="Continue sorting" onPress={() => imports().firstDraft.resume()} class="">
                <Text class="text-xs font-medium text-foreground">Continue</Text>
              </Pressable>
            </View>
          </If>
          <If when={checking()}>
            <View testID="checking-pairs" class="flex-row items-center gap-1.5">
              <Spinner size={10} />
              <Text class="text-xs text-muted-foreground">Checking pairs…</Text>
            </View>
          </If>
        </View>
      </If>

      <ReplaceAllDialog finder={draftFinder} />

      <ConfirmDialog
        open={confirmDiscard()}
        title="Discard this import?"
        message="The text and your changes to it are dropped."
        confirmLabel="Discard"
        onClose={() => confirmDiscard.set(false)}
        onConfirm={() => {
          confirmDiscard.set(false);
          discardImport();
        }}
      />
    </View>
  );
}
