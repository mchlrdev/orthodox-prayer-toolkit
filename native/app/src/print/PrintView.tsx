/**
 * The print view: the Prayer as printed, page by page (`PrintView.tsx`). Its
 * toolbar, the pages, typing on them, and what a press on them opens. The
 * settings live in `PrintPane.tsx`; what typing does to the Prayer is the text
 * surface's (`features/blockActions.ts`).
 */
import { allOfKind } from "./names";
import { toast } from "../ui/Feedback";
import { modalCount } from "../ui/Modal";
import { cleanup, computed, effect, keymap, signal, Text, untracked, View, type ViewRef } from "nsh";
import { PrintTypefaces } from "prayer-editor";
import {
  coverTitleHidden,
  DEFAULT_KIND_STYLES,
  kindDisplayLabel,
  layoutFonts,
  lowResolutionImages,
  resolveDisplayTitle,
  kindAllowsSpeaker,
  moveInsert,
  removeInsert,
  resolveCover,
  resolvePrint,
  setKindValue,
  setLayoutInserts,
  SPINE_TEXT_MIN_MM,
  type PrintDocumentInput,
} from "@orthodox-prayer-toolkit/core";
import { variantKey, variantLabel } from "@orthodox-prayer-toolkit/editor/variant";
import { FLUSH_EDITS_EVENT, flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import { api } from "../platform/api";
import { painted } from "../platform/readers";
import { onCommand, sendCommand } from "../platform/commands";
import { AddTranslation, ColumnName } from "../features/ColumnHead";
import { editorProbe, windowShim } from "../platform/globals";
import { setEditorHandle } from "../editor/handle";
import type { CellRange, SelectionChange } from "../editor/types";
import { blockActions, contextAtOf, type ContextMenuAt } from "../features/blockActions";
import { NoteButton, SpeakerPicker, type Box } from "../features/textChrome";
import { notDone, onSought, pick, pickFind, prayerFinder, session, stillHere } from "../app/store";
import { focusedBlock, prayerSettings, editorApi } from "../app/ui";
import { Button, IconButton } from "../ui/Button";
import { createGlide, GlideFill } from "../ui/GlideHover";
import { Icon } from "../ui/Icon";
import { PRESS, ROW_PRESS } from "../ui/motion";
import { Menu, PointMenu, Popover, type MenuEntry } from "../ui/Menu";
import { PrintPages, type LaidOut, type PagePick, type PagesHandle } from "./PrintPages";
import { addPrintInsert, choosePicture, DROPPED_EXTENSIONS, insertPlace, readPicture, type Picture } from "./inserts";
import type { PrintSource } from "./printFeed";
import { layoutNow, layoutState, pagesHandle, pagesSet, pagesShow, pdfWanted, pickedBlock, pictureNotAdded, printZoom, showInBook, stillOnPages, trimGuides } from "./state";
import { Pressable } from "../ui/Pressable";

type Problem = { text: string; onPick?: () => void };

/** A character by itself and by number: without a font it may show as a box here too. */
const named = (c: string) =>
  `“${/\p{M}/u.test(c) ? "◌" : ""}${c}” (U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")})`;

/** The height of the bar above the pages before it is laid out: the surface starts under it. */
const BAR = 37;

export function PrintView() {
  const problemRows = createGlide();
  const prayer = pick((s) => s.draft);
  const visible = pick((s) => s.visibleVariants);
  const styles = pick((s) => s.resolvedStyles);
  const root = pick((s) => s.library?.root ?? null);
  const path = pick((s) => s.selectedPath);
  const layout = computed(() => layoutState().layout);
  const loaded = computed(() => layoutState().loaded);

  const columns = computed(() => visible().slice(0, 2), { equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
  const activeMatch = pickFind((f) => (f.state.open ? f.activeIndex : -1));
  const found = pickFind((f) => (f.state.open ? f.matches : null));
  const source = computed<PrintSource | null>(
    () => {
      const p = prayer();
      // Nothing is set before the layout file is read, else the book is set twice.
      if (!p || !loaded()) return null;
      return {
        document: `${root()}\n${path()}\n${layout().id}`,
        root: root() ?? "",
        prayer: p,
        columns: columns(),
        styles: styles(),
        layout: layout(),
      };
    },
    {
      equals: (a, b) =>
        a?.document === b?.document &&
        a?.prayer === b?.prayer &&
        a?.columns === b?.columns &&
        a?.styles === b?.styles &&
        a?.layout === b?.layout,
    },
  );

  // ---- what the pages said ----
  const laid = signal<LaidOut | null>(null);
  const input = signal<PrintDocumentInput | null>(null, { equals: (a, b) => JSON.stringify(a?.problems) === JSON.stringify(b?.problems) });
  const families = signal<Set<string> | null>(null);
  effect(() => {
    const at = root();
    void PrintTypefaces.families(at).then((list) => {
      if (untracked(root) === at) families.set(new Set(list.map((f) => f.toLowerCase())));
    });
  });
  const message = signal<string | null>(null);

  // ---- typing ----
  let pages: PagesHandle | null = null;
  const selection = signal<SelectionChange | null>(null);
  const noteHover = signal<(CellRange & { rect: Box; room?: number | null }) | null>(null);
  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  const keepNote = () => {
    if (noteTimer) clearTimeout(noteTimer);
    noteTimer = null;
  };
  const dropNoteSoon = () => {
    keepNote();
    noteTimer = setTimeout(() => noteHover.set(null), 220);
  };
  const actions = blockActions({ handle: () => pages!, onNoteToggled: () => selection.set(null) });
  /** Caret box of the last selection, for a menu opened from the keyboard. */
  let caret: { blockId: string; rect: Box } | null = null;
  /** Whether the last selection overlaps an inline note (the menu offers to remove it). */
  let selectionOverNote = false;
  /** The note button has the pointer or the focus: its press must not clear the selection. */
  let overNoteChrome = false;
  /** The pages have the focus (a blur to the note button keeps its selection for the press). */
  let textFocused = false;
  /** The range last shown over the note button: a press acts on it even if the selection is gone. */
  let noteTarget: (CellRange & { overNote: boolean; room?: number | null }) | null = null;
  const speakerAt = signal<{ blockId: string; x: number; y: number } | null>(null);
  /** The bar's laid-out height: where the pages start. */
  const barHeight = signal(BAR);

  const setPages = (next: PagesHandle | null) => {
    if (!next) return;
    pages = next;
    pagesHandle.set(next);
    // The outline and the menu's commands act on the pages now.
    editorApi.set(next);
    setEditorHandle({
      openSpeakerMenu: () => {
        const block = actions.blockOf(focusedBlock());
        if (!block || (block.speaker === undefined && !kindAllowsSpeaker(block.kind, prayer()!))) return;
        const at = caret?.blockId === block.id ? caret.rect : null;
        speakerAt.set({ blockId: block.id, x: at?.x ?? 24, y: at ? at.y + at.height + barHeight() : 48 });
      },
      toggleNote: () => {
        const range = next.selection();
        if (range) actions.toggleNote(range);
      },
      caret: () => next.selection(),
    });
  };
  const onFlush = () => pages?.flush();
  windowShim.addEventListener(FLUSH_EDITS_EVENT, onFlush);
  cleanup(() => {
    windowShim.removeEventListener(FLUSH_EDITS_EVENT, onFlush);
    pages?.flush();
    pagesHandle.set(null);
    setEditorHandle(null);
    editorApi.set(null);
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
  onSought(prayerFinder, (hit) => pages?.revealHit(hit.blockId, variantKey(hit.col), hit.start, hit.end));

  // ---- inserts ----
  const insert = computed(() => {
    const at = layoutState().selection;
    return at?.type === "insert" ? at.id : null;
  });
  const addPicture = (read: Picture | { error: string }, after?: string | null) => {
    if ("error" in read) message.set(read.error);
    else addPrintInsert({ type: "image", ...read }, after);
  };
  const chooseAndAdd = async () => {
    message.set(null);
    const still = stillOnPages();
    const after = insertPlace();
    const read = await choosePicture();
    if (!read) return;
    const why = still();
    if (why) return pictureNotAdded(why);
    addPicture(read, after);
  };
  const insertEntries: MenuEntry[] = [
    { label: "Page break", onSelect: () => addPrintInsert({ type: "pageBreak" }) },
    { label: "Blank page", onSelect: () => addPrintInsert({ type: "blankPage" }) },
    { label: "Image…", onSelect: () => void chooseAndAdd() },
  ];
  const insertKey = (key: string) => {
    const id = untracked(insert);
    if (!id) return;
    if (key === "leave") return layoutNow().selectInsert(null);
    if (key === "delete") {
      layoutNow().update((l) => setLayoutInserts(l, removeInsert(l.inserts, id)));
      return layoutNow().selectInsert(null);
    }
    const blockIds = session().draft!.structure.map((b) => b.id);
    const step = key === "earlier" ? -1 : 1;
    layoutNow().update((l) => setLayoutInserts(l, moveInsert(l.inserts, id, step, blockIds)));
  };

  // ---- cover ----
  const side = computed(() => {
    const at = layoutState().selection;
    return at?.type === "cover" ? at.side : null;
  });
  const pickSide = (next: "front" | "back" | "spine") => () => layoutNow().select({ type: "cover", side: next }, true);

  // A picture dragged in from outside goes after the Block above the drop.
  const dropping = signal(false);
  let dropHost: ViewRef | null = null;
  const pictures = (uris: readonly string[]) =>
    uris.filter((uri) => DROPPED_EXTENSIONS.includes(uri.split(".").pop()!.toLowerCase()));
  const drop = async (uris: readonly string[], at: { x: number; y: number } | undefined) => {
    dropping.set(false);
    const uri = pictures(uris)[0];
    if (!uri || !pages) return;
    message.set(null);
    const still = stillOnPages();
    const origin = await dropHost?.measure();
    const after = at && origin ? await pages.blockBefore(at.x - origin.pagePosition.x, at.y - origin.pagePosition.y) : undefined;
    const read = await readPicture(decodeURIComponent(new URL(uri).pathname));
    const why = still();
    if (why) return pictureNotAdded(why);
    addPicture(read, after);
  };

  // ---- picking ----
  const select = (id: string | null) => {
    pickedBlock.set(id);
    // The Prayer's title has a look of its own in the pane.
    if (id === "@title") return layoutNow().select({ type: "kind", kind: id }, true);
    const block = actions.blockOf(id);
    layoutNow().select(block ? { type: "kind", kind: block.kind } : null, block !== null);
  };
  // Undo or a new Kind: the pane follows the picked Block.
  effect(() => {
    const id = pickedBlock();
    const p = prayer();
    untracked(() => {
      const block = id ? p?.structure.find((b) => b.id === id) : null;
      if (block && layoutNow().selection?.type === "kind") layoutNow().select({ type: "kind", kind: block.kind });
      else if (id && !block) pickedBlock.set(null);
    });
  });
  cleanup(
    onCommand((command) => {
      if (command === "close-find" && !prayerSettings()) select(null);
    }),
  );

  /** Page rules are the Kind's, as in the settings: every Block of it follows. */
  const ruleEntries = (kind: string): MenuEntry[] => {
    const values = resolvePrint(layout(), { ...DEFAULT_KIND_STYLES, ...styles() }).kind(kind);
    const set = (key: string, value: string | boolean) => layoutNow().update((l) => setKindValue(l, kind, key, value));
    return [
      { heading: allOfKind(kind) },
      {
        label: "Start on a new page",
        submenu: [
          { label: "No", checked: values.breakBefore === "none", onSelect: () => set("breakBefore", "none") },
          { label: "Next page", checked: values.breakBefore === "page", onSelect: () => set("breakBefore", "page") },
          { label: "Right-hand page", checked: values.breakBefore === "right", onSelect: () => set("breakBefore", "right") },
        ],
      },
      { label: "Keep with next", checked: values.keepWithNext, onSelect: () => set("keepWithNext", !values.keepWithNext) },
      { label: "Keep together", checked: values.keepTogether, onSelect: () => set("keepTogether", !values.keepTogether) },
    ];
  };

  let host: ViewRef | null = null;
  const context = signal<ContextMenuAt | null>(null);
  /** A point of the window in the view; null when another Prayer is open by then. */
  const inHost = async (x: number, y: number) => {
    const still = stillHere();
    const origin = await host?.measure();
    return still() ? null : { x: x - (origin?.pagePosition.x ?? 0), y: y - (origin?.pagePosition.y ?? 0) };
  };
  const onPick = async (at: PagePick | null) => {
    if (at?.insert) {
      pickedBlock.set(null);
      layoutNow().selectInsert(at.insert);
      return;
    }
    if (at?.cover) {
      pickedBlock.set(null);
      pickSide(at.cover)();
      return;
    }
    select(at?.blockId ?? null);
    if (!at?.speaker) return;
    const spot = await inHost(at.x, at.y + at.height);
    if (spot) speakerAt.set({ blockId: at.blockId, ...spot });
  };
  /** Shift+F10 on the pages: the Block's menu at the caret. */
  let unbindMenu: (() => void) | null = null;
  const menuKey = (blockId: string | null) => {
    unbindMenu?.();
    unbindMenu = null;
    if (!blockId) return;
    unbindMenu = keymap.bind(
      "shift+f10",
      () => {
        if (modalCount() > 0) return;
        const rect = caret?.blockId === blockId ? caret.rect : null;
        const range = pages?.selection() ?? null;
        const own = range && range.blockId === blockId ? range : null;
        context.set({
          blockId,
          inText: true,
          range: own,
          overNote: own !== null && selectionOverNote,
          spelling: null,
          x: rect?.x ?? 24,
          y: rect ? rect.y + rect.height + barHeight() : barHeight() + 24,
        });
      },
      { when: "always" },
    );
  };
  cleanup(() => unbindMenu?.());

  const onContextMenu = async (at: PagePick) => {
    const range = pages?.selection() ?? null;
    const overNote = selectionOverNote;
    select(at.blockId);
    const cell = { ...at, column: columns()[at.column] ? variantKey(columns()[at.column]!) : "" };
    const spot = await inHost(at.x, at.y);
    if (spot) context.set({ ...contextAtOf(cell, range, overNote), ...spot });
  };
  const contextEntries = (): MenuEntry[] => {
    const block = actions.blockOf(context()?.blockId);
    if (!block) return [];
    return [...actions.contextEntries(context()), { divider: true }, ...ruleEntries(block.kind)];
  };

  const pagesHeight = signal(Number.POSITIVE_INFINITY);
  // The selection's box, under the bar.
  const noteAt = computed(() => {
    const chosen = selection();
    const hovered = chosen ? null : noteHover();
    const at = chosen ?? (hovered ? { ...hovered, overNote: true } : null);
    // Its text scrolled out of view: no button for it.
    const rect = at?.rect;
    return rect && (rect.y + rect.height <= 0 || rect.y >= pagesHeight()) ? null : at;
  });
  // What the button acts on: kept while it is shown, so a press still lands
  // after the text lost its selection to the button's own focus.
  effect(() => {
    const at = noteAt();
    if (at) noteTarget = at;
  });
  const notePosition = () => {
    const { rect, room } = noteAt()!;
    if (!rect) return { left: 24, bottom: 16 };
    // Above its text; below it where only the bar or the Prayer's title is above.
    const under = Math.min(rect.y, room ?? rect.y) < 36;
    return { left: Math.max(0, rect.x + rect.width / 2 - 17), top: barHeight() + rect.y + (under ? rect.height + 4 : -36) };
  };

  // ---- problems ----
  const problems = computed<Problem[]>(() => {
    const state = layoutState();
    const out: Problem[] = [];
    const error = laid()?.error;
    // Page size and margins are what stops a book.
    if (error) out.push({ text: `Pages could not be set: ${error}`, onPick: () => showInBook("Margins") });
    if (state.readOnly) out.push({ text: `Layout not saved: ${state.readOnly}` });
    else if (state.problems.length > 0) {
      const count = state.problems.length;
      out.push({ text: `${count === 1 ? "A value" : `${count} values`} in the layout file could not be read` });
    }
    const p = prayer();
    if (!p) return out;
    for (const variant of visible().slice(2)) {
      out.push({ text: `${variantLabel(variant)} is not printed: pages hold two languages` });
    }
    const edition = layout();
    const print = resolvePrint(edition, { ...DEFAULT_KIND_STYLES, ...styles() });
    const pickInsert = (id: string) => () => layoutNow().selectInsert(id);
    for (const image of lowResolutionImages(edition, print, columns().length, p.variants[0]?.title ?? "")) {
      const cover = image.id === "cover:front" ? "front" : image.id === "cover:back" ? "back" : null;
      const what = cover ? `${cover === "front" ? "Front" : "Back"} cover image` : "Image";
      out.push({ text: `${what} may print soft (${image.dpi} dpi)`, onPick: cover ? pickSide(cover) : pickInsert(image.id) });
    }
    const title = p.variants[0]?.title ?? "";
    if (coverTitleHidden(edition, title)) out.push({ text: "Cover title is hard to read", onPick: pickSide("front") });
    const spine = laid()?.spine ?? null;
    if (spine !== null && spine < SPINE_TEXT_MIN_MM && resolveCover(edition.cover, { title }).spineText) {
      out.push({ text: "Spine too narrow for the title", onPick: pickSide("spine") });
    }
    for (const text of input()?.problems ?? []) {
      // Core names the insert concerned.
      const lost = /^Insert (\S+) lost its block/.exec(text)?.[1];
      const unset = /^Image (\S+) cannot be set/.exec(text)?.[1];
      if (lost) out.push({ text: "An insert lost its block", onPick: pickInsert(lost) });
      else out.push({ text, ...(unset ? { onPick: pickInsert(unset) } : {}) });
    }
    // Vector pictures are read by the pages: what they cannot read, they name.
    for (const id of laid()?.unread ?? []) {
      const cover = id === "cover:front" ? "front" : id === "cover:back" ? "back" : null;
      const what = cover ? `${cover === "front" ? "Front" : "Back"} cover image` : "Image";
      out.push({ text: `${what} cannot be read`, onPick: cover ? pickSide(cover) : pickInsert(id) });
    }
    const known = families();
    for (const font of known ? layoutFonts(edition) : []) {
      if (known!.has(font.toLowerCase())) continue;
      // A Kind's font picks that Kind; a language's font is in Book.
      const kind = Object.entries(edition.kinds ?? {}).find(([, k]) =>
        Object.values(k.fonts ?? {}).some((f) => f.toLowerCase() === font.toLowerCase()),
      )?.[0];
      out.push({
        text: `${font} is not on this computer`,
        onPick: () => layoutNow().select(kind ? { type: "kind", kind } : null, true),
      });
    }
    const missing = [...(laid()?.missing ?? "")];
    if (missing.length > 0) {
      out.push({ text: `Some text has no print font: ${missing.map(named).join(", ")}`, onPick: () => showInBook("Languages") });
    }
    return out;
  });
  const problemsOpen = signal(false);

  // ---- PDF ----
  const saving = signal(false);
  /** `cover`: the sheet of its own. */
  const exportPdf = async (cover = false) => {
    const stamp = (phase: string) => {
      if (process.env.PRAYER_EDITOR_TIMING) console.log(`TIMING pdf-${phase} t ${Date.now()}`);
    };
    stamp("press");
    const pages = pagesHandle();
    const p = untracked(prayer);
    if (!pages || !p) return;
    flushPendingEdits();
    message.set(null);
    saving.set(true);
    const still = stillOnPages();
    try {
      // Let the surface take the edits flushed above before freezing its pages.
      await painted();
      const why = still();
      if (why) return notDone("PDF not exported", why);
      const file = layoutNow().file;
      const title = resolveDisplayTitle(p, untracked(columns)[0] ?? null) || p.id;
      const parts = [file.editions.length > 1 ? layoutNow().layout.name : "", cover ? "cover" : ""].filter(Boolean);
      const name = parts.length > 0 ? `${title} (${parts.join(", ")})` : title;
      stamp("start");
      const bytes = await (cover ? pages.coverPdf() : pages.pdf());
      stamp("bytes");
      const changed = still();
      if (changed) return notDone("PDF not exported", changed);
      // A slash in a title is no folder.
      const saved = await api.saveExport(`${name.replace(/[/\\:]/g, "-")}.pdf`, bytes);
      stamp("saved");
      if (saved) {
        toast({ color: "dark", title: "Exported", message: saved });
        if (process.env.PRAYER_EDITOR_TIMING) void painted().then(() => stamp("notice"));
      }
    } catch (error) {
      message.set(`The PDF was not saved. ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      saving.set(false);
    }
  };

  const count = () => laid()?.pages ?? 0;
  const cannotExport = () => count() === 0 || !!laid()?.error;
  // Asked for by the Export dialog.
  effect(() => {
    const asked = pdfWanted();
    if (!asked || cannotExport()) return;
    untracked(() => {
      pdfWanted.set(null);
      const why = asked();
      if (why) notDone("PDF not exported", why);
      else void exportPdf();
    });
  });
  cleanup(() => pdfWanted.set(null));
  /** A cover sheet is a second file: the button offers both. */
  const sheet = () => (laid()?.spine ?? null) !== null;
  const zoomBy = (step: number) => printZoom.set(Math.round(Math.min(2.5, Math.max(0.5, printZoom() + step)) * 10) / 10);

  return (
    <View testID="print-view" ref={(node) => (host = node)} class="min-h-0 flex-1 bg-background">
      {/* Too narrow for one line, the page's controls take a second: none is cut off. */}
      <View
        class="shrink-0 flex-row flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-border bg-glass px-4 py-1.5"
        onLayout={({ bounds }) => barHeight.set(bounds.size.height)}
      >
        <View class="min-w-0 shrink flex-row items-center gap-1.5">
          <Menu
            width={160}
            entries={insertEntries}
            trigger={
              <Pressable
                testID="print-insert"
                accessibilityLabel="Insert"
                class="h-[26px] flex-row items-center gap-1 rounded-md border border-border-strong bg-popover px-2 hover:bg-hover"
              >
                <Icon name="plus" size={14} />
                <Text class="text-xs font-medium text-foreground">Insert</Text>
              </Pressable>
            }
          />
          <Each of={visible()} key={(c) => variantKey(c)}>
            {(_, i) => <ColumnName index={i()} />}
          </Each>
          {/* The pages print two languages. */}
          <If when={visible().length < 2}>
            <AddTranslation />
          </If>
        </View>
        <View class="ml-auto shrink-0 flex-row items-center gap-1.5">
          <Text testID="print-status" class="text-xs text-muted-foreground">
            {laid() ? `${count()} ${count() === 1 ? "page" : "pages"}` : "Setting…"}
          </Text>
          <If when={problems().length > 0}>
            <Popover
              width={280}
              class="p-1"
              open={problemsOpen()}
              onOpenChange={(open) => problemsOpen.set(open)}
              trigger={
                <Pressable testID="print-problems" class="rounded-full bg-hover px-2 py-px">
                  <Text class="text-xs font-medium text-warning">
                    {`${problems().length} ${problems().length === 1 ? "problem" : "problems"}`}
                  </Text>
                </Pressable>
              }
            >
              <Each of={problems()}>
                {(problem) => (
                  <Pressable
                    disabled={!problem().onPick}
                    accessibilityLabel={problem().text}
                    onPress={() => {
                      problemsOpen.set(false);
                      problem().onPick?.();
                    }}
                    class={`flex-row items-center justify-between gap-2 rounded-md px-2 py-1.5 ${ROW_PRESS}`}
                    style={PRESS}
                    {...problemRows.item(problem().text, !problem().onPick)}
                    onMouseLeave={problemRows.hide}
                  >
                    <GlideFill glide={problemRows} id={problem().text} class="rounded-md bg-hover" />
                    <Text class="shrink text-[13px] leading-[17.5px] text-popover-foreground">{problem().text}</Text>
                    <If when={problem().onPick}>
                      <Icon name="chevron-right" size={12} />
                    </If>
                  </Pressable>
                )}
              </Each>
            </Popover>
          </If>
          <IconButton icon="minus" iconSize={14} label="Zoom out" tip disabled={printZoom() <= 0.5} onPress={() => zoomBy(-0.1)} />
          <Text testID="print-zoom" class="w-9 text-center text-xs text-muted-foreground">{`${Math.round(printZoom() * 100)}%`}</Text>
          <IconButton icon="plus" iconSize={14} label="Zoom in" tip disabled={printZoom() >= 2.5} onPress={() => zoomBy(0.1)} />
          <Button size="xs" testID="fit-width" disabled={printZoom() === 1} onPress={() => printZoom.set(1)}>
            Fit width
          </Button>
          <If
            when={sheet()}
            else={
              <Button size="xs" variant="filled" testID="export-pdf" loading={saving()} disabled={cannotExport()} onPress={() => void exportPdf()}>
                Export PDF
              </Button>
            }
          >
            <Menu
              width={140}
              align="end"
              entries={[
                { label: "Book…", onSelect: () => void exportPdf() },
                { label: "Cover…", onSelect: () => void exportPdf(true) },
              ]}
              trigger={
                <Pressable
                  testID="export-pdf"
                  accessibilityLabel="Export PDF"
                  disabled={cannotExport() || saving()}
                  class={`h-[30px] shrink-0 flex-row items-center justify-center gap-1.5 rounded-lg border border-transparent px-3.5 active:scale-[0.97] ${cannotExport() || saving() ? "bg-disabled" : "bg-primary hover:opacity-90"}`}
                  style={PRESS}
                >
                  <Text class={`text-xs font-semibold ${cannotExport() || saving() ? "text-disabled-foreground" : "text-primary-foreground"}`}>Export PDF</Text>
                  <Icon name="chevron-down" size={14} class={cannotExport() || saving() ? "tint-disabled-foreground" : "tint-primary-foreground"} />
                </Pressable>
              }
            />
          </If>
        </View>
      </View>

      <If when={message()}>
        <View role="alert" class="mx-4 mt-3 rounded-lg bg-brand-faint px-3 py-2">
          <Text class="text-xs text-brand">{message()!}</Text>
        </View>
      </If>

      <View
        class={`min-h-0 flex-1 ${dropping() ? "bg-brand-faint" : ""}`}
        ref={(node) => (dropHost = node)}
        testID="print-drop"
        onLayout={({ bounds }) => pagesHeight.set(bounds.size.height)}
        onFileDragEnter={({ uris }) => dropping.set(pictures(uris).length > 0)}
        onFileDragLeave={() => dropping.set(false)}
        onFileDrop={({ uris, pagePosition }) => void drop(uris, pagePosition)}
      >
      {/* A drag reports no position until the drop: say where it will land. */}
      <If when={dropping()}>
        <View class="pointer-events-none absolute inset-x-0 top-3 z-10 items-center">
          <View class="rounded-full bg-popover px-3 py-1 shadow-md">
            <Text testID="drop-hint" class="text-xs font-medium text-popover-foreground">
              The picture goes after the block above where you drop it
            </Text>
          </View>
        </View>
      </If>
      <PrintPages
        ref={setPages}
        source={source()}
        zoom={printZoom()}
        insert={insert()}
        cover={side()}
        onInsertKey={insertKey}
        guides={trimGuides()}
        matches={matches()}
        onCommit={actions.commit}
        onUncommittedChange={actions.uncommittedChange}
        onSplit={actions.split}
        onSpillToNext={actions.spill}
        onMergePrevious={(cell) => actions.join(cell, true)}
        onMergeNext={(cell) => actions.join(cell, false)}
        onToggleNote={actions.toggleNote}
        onUndoRequest={() => sendCommand("undo")}
        onRedoRequest={() => sendCommand("redo")}
        onSelectionChange={(next) => {
          if (next?.rect) caret = { blockId: next.blockId, rect: next.rect };
          // The pages lost their focus to the note button: the selection stays for the press.
          if (overNoteChrome && !textFocused && !(next && next.start !== next.end)) {
            selectionOverNote = false;
            editorProbe.selection = "";
            return;
          }
          selectionOverNote = next?.overNote === true;
          selection.set(next && next.start !== next.end ? next : null);
          editorProbe.selection = next && next.start !== next.end ? (pages?.selectionText() ?? "") : "";
        }}
        onFocusChange={(cell) => {
          menuKey(cell?.blockId ?? null);
          if (!cell) {
            textFocused = false;
            if (!overNoteChrome) selection.set(null);
            return;
          }
          textFocused = true;
          overNoteChrome = false;
          focusedBlock.set(cell.blockId);
          // Into the text: no insert is picked any more.
          if (untracked(insert)) layoutNow().selectInsert(null);
        }}
        onNoteHover={(note) => {
          if (!note) return dropNoteSoon();
          keepNote();
          noteHover.set(note);
        }}
        onInput={(next) => input.set(next)}
        onLaidOut={(event) => {
          laid.set(event);
          // The pane names the spine's width by it.
          layoutNow().setBookPages(event.pages);
          if (event.pages > 0) pagesSet();
        }}
        onPick={(at) => void onPick(at)}
        onContextMenu={(at) => void onContextMenu(at)}
        onAnchor={pagesShow}
      />
      </View>

      <If when={noteAt()}>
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
            // A kept range counts only while it is still the pages' selection.
            const current = pages?.selection() ?? null;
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
      <If when={context()}>
        <PointMenu x={context()!.x} y={context()!.y} entries={contextEntries()} onClose={() => context.set(null)} />
      </If>
      <If when={speakerAt()}>
        <SpeakerPicker
          x={speakerAt()!.x}
          y={speakerAt()!.y}
          entries={actions.speakerMenu(actions.blockOf(speakerAt()!.blockId)!)}
          onClose={() => speakerAt.set(null)}
        />
      </If>
    </View>
  );
}
