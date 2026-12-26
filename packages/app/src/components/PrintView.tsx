/**
 * Print view: the Prayer as Typst sets it for print, page by
 * page, and still editable with the same editor as the editor view.
 *
 * Typst draws the pages (SVG). Over them lies one ordinary InlineEditor for
 * the whole Prayer; each Block row sits on the cell Typst gave it, invisible
 * until it has focus. So typing, selection, Enter / Backspace across Blocks,
 * arrows, menus, undo and the Content outline are the editor's own. After the
 * editor's idle commit, Typst sets the pages again and the rows move along.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type Ref,
} from "react";
import { ActionIcon, Button, Group, Menu, Popover, Text, UnstyledButton } from "@mantine/core";
import { IconChevronDown, IconChevronRight, IconMinus, IconPlus } from "@tabler/icons-react";
import {
  addInsert,
  buildPrintBook,
  buildPrintCover,
  coverTitleHidden,
  SPINE_TEXT_MIN_MM,
  resolveCover,
  decodeDataUrl,
  INSERT_LABELS,
  moveInsert,
  newInsertId,
  lowResolutionImages,
  printBlockBefore,
  printInsertBoxes,
  removeInsert,
  setLayoutInserts,
  DEFAULT_KIND_STYLES,
  layoutFonts,
  printCells,
  printLineAt,
  printLinesBefore,
  PRINT_TOP_EDGE_EM,
  printSpreads,
  printTextLeft,
  type Prayer,
  type PrintInsert,
  type PrintCell,
  type PrintCellRect,
  type PrintLineMetrics,
  type StyleMap,
} from "@orthodox-prayer-toolkit/core";
import type { TypesetCompileResult } from "../../electron/preload";
import { getToolkitApi } from "../api";
import { groupLineBoxes } from "../lineBoxes";
import { flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import { printKindStyles, reusePrintStyles } from "../print/printKindStyles";
import { RowPlacer, type RowStyle } from "../print/rowPlacer";
import type { CoverSide, PrayerLayoutState } from "@orthodox-prayer-toolkit/editor/usePrayerLayout";
import { PRINT_IMAGE_ACCEPT, readPrintImage } from "../printImages";
import { libraryFontsReady } from "../printFonts";
import { InlineEditor, type InlineEditorHandle } from "./InlineEditor";

type EditorProps = ComponentProps<typeof InlineEditor>;

type Props = Pick<
  EditorProps,
  | "prayer"
  | "visibleVariants"
  | "styles"
  | "styleEditing"
  | "issues"
  | "onChange"
  | "onRenameKind"
  | "onDeleteKind"
  | "onSetKindSpeaker"
  | "onOpenSettings"
> & {
  /** Same handle as the editor view's InlineEditor (Content outline, issues). */
  editorRef?: Ref<InlineEditorHandle>;
  /** The Prayer's print layout (its `{id}.layout.json`), the edition shown and the picked insert. */
  layoutState: PrayerLayoutState;
  /** Its fonts folder prints too. */
  libraryRoot: string | null;
};

/** Where a Block row of the editor goes, in px inside `.print-spreads`. */
type RowPlace = {
  left: number;
  top: number;
  width: number;
  height: number;
  /**
   * Row shown on a later page piece: per column, the px of lines Typst set on
   * earlier pages (moved up and clipped); `null` when the column ended before.
   */
  linesAbove?: (number | null)[];
  /**
   * The Block goes on on the next page: show (and take clicks) only down to
   * this many px, so the rest of its text cannot cover later pages.
   */
  visibleHeight?: number;
};


/** Copies of the Prayer in the test book (development only). */
const STRESS_COPIES = 40;
/** Image files a page takes by drag and drop (PDFs go to the import). */
const DROP_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]);

/** True while an image file is dragged (its type is known during the drag in Chromium). */
function draggedImage(data: DataTransfer): boolean {
  return [...data.items].some((item) => item.kind === "file" && DROP_IMAGE_TYPES.has(item.type));
}

const PT_TO_PX = 96 / 72;
/** Depth of descenders below the baseline, em (room the surface leaves for them). */
const DESCENDER_EM = 0.22;
const MM_TO_PT = 72 / 25.4;
/** Development builds offer the test book and the (not yet preflighted) PDF/X export. */
const DEV_TOOLS = import.meta.env.DEV;

/** Book of many copies of one Prayer, to feel a long book. */
function stressPrayers(prayer: Prayer): Prayer[] {
  return Array.from({ length: STRESS_COPIES }, (_, i) =>
    i === 0 ? prayer : { ...prayer, id: `${prayer.id}~${i}` },
  );
}

/** Bytes of the book's images, by engine path (the path names the content). */
const fileBytes = new Map<string, Uint8Array>();

/**
 * Gives the engine the book's files when they changed since the last time
 * (paths name the content, so equal paths are equal files).
 */
async function sendFiles(files: Record<string, string>, sent: { current: string | null }): Promise<void> {
  const key = Object.keys(files).sort().join("|");
  if (key === sent.current) return;
  const bytes: Record<string, Uint8Array> = {};
  for (const [path, data] of Object.entries(files)) {
    let b = fileBytes.get(path);
    if (!b) {
      b = decodeDataUrl(data);
      fileBytes.set(path, b);
    }
    bytes[path] = b;
  }
  for (const path of fileBytes.keys()) if (!(path in files)) fileBytes.delete(path);
  sent.current = null;
  await getToolkitApi().typesetSetFiles(bytes);
  sent.current = key;
}

/** A Typst document to set. */
type TypstDoc = { source: string; files: Record<string, string> };

/** The cover sheet as last set: its one page and its picture. */
type SetSheet = { page: TypesetCompileResult["pages"][number]; url: string };

/**
 * Compiles the newest book (and its cover sheet, when there is one); never
 * two at once, skips stale ones. Book and sheet are set in their own engine
 * slots (`main`, `cover`): setting the sheet keeps the book's pages and
 * Typst's work for it, so the book is not set again for the sheet.
 *
 * Nothing is set until `ready` (the Prayer's layout file has been read), so
 * opening does not first set the book with the default layout.
 */
function useTypst(book: TypstDoc, cover: TypstDoc | null, libraryRoot: string | null, ready: boolean): {
  result: TypesetCompileResult | null;
  sheet: SetSheet | null;
  busy: boolean;
} {
  const [result, setResult] = useState<TypesetCompileResult | null>(null);
  const [sheet, setSheet] = useState<SetSheet | null>(null);
  // Re-runs the pump when a source arrived just as it was finishing.
  const [kick, setKick] = useState(0);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const pending = useRef<{ book: string; cover: string | null } | null>(null);
  const filesRef = useRef<Record<string, string>>({});
  filesRef.current = { ...book.files, ...(cover?.files ?? {}) };
  const rootRef = useRef(libraryRoot);
  rootRef.current = libraryRoot;
  /** Key of the files the engine has (null: unknown, send them). */
  const sentFiles = useRef<string | null>(null);
  /** Sources the engine set last (null: unknown, set again). */
  const setBook = useRef<string | null>(null);
  const setCover = useRef<string | null>(null);
  // Engine failures in a row (crash, timeout); the source is set again a few times.
  const failed = useRef(0);
  // The newest sources; a retry only runs while they are still the newest.
  const latest = useRef({ book: book.source, cover: cover?.source ?? null });
  latest.current = { book: book.source, cover: cover?.source ?? null };
  // The view is open; after it closes nothing may start the engine again.
  const alive = useRef(true);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      pending.current = null;
      if (retryTimer.current) clearTimeout(retryTimer.current);
    };
  }, []);
  useEffect(() => () => {
    setSheet((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return prev;
    });
  }, []);

  const pump = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      while (pending.current !== null) {
        const next = pending.current;
        pending.current = null;
        try {
          await libraryFontsReady(rootRef.current);
          await sendFiles(filesRef.current, sentFiles);
          const api = getToolkitApi();
          const bookStale = next.book !== setBook.current;
          if (next.cover === null) {
            setCover.current = null;
            setSheet((prev) => {
              if (prev) URL.revokeObjectURL(prev.url);
              return null;
            });
          } else if (next.cover !== setCover.current) {
            const compiled = await api.typesetCompile(next.cover, "cover");
            const page = compiled.ok ? compiled.pages[0] : undefined;
            if (page) {
              const svg = await api.typesetPageSvg(0, page.hash, "cover");
              const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
              if (alive.current) {
                setSheet((prev) => {
                  if (prev) URL.revokeObjectURL(prev.url);
                  return { page, url };
                });
              } else URL.revokeObjectURL(url);
            }
            setCover.current = next.cover;
          }
          if (!bookStale) continue;
          const compiled = await api.typesetCompile(next.book);
          setBook.current = next.book;
          failed.current = 0;
          // Keep the last good pages on screen while the source has an error.
          setResult((prev) =>
            compiled.ok ? compiled : { ...(prev ?? compiled), errors: compiled.errors, ok: false },
          );
        } catch (err) {
          setBook.current = null;
          setCover.current = null;
          setResult((prev) => ({
            ...(prev ?? { compileMs: 0, totalMs: 0, pages: [], anchors: [], warnings: [] }),
            ok: false,
            errors: [err instanceof Error ? err.message : String(err)],
          }));
          // The engine restarts on the next request: try these sources again
          // (not when the view closed, which also stops the engine).
          if (alive.current && failed.current++ < 3) {
            if (retryTimer.current) clearTimeout(retryTimer.current);
            retryTimer.current = setTimeout(() => {
              retryTimer.current = null;
              // An edit meanwhile brought its own compile: nothing to retry.
              const now = latest.current;
              if (!alive.current || pending.current !== null || running.current || now.book !== next.book || now.cover !== next.cover) return;
              pending.current = next;
              setKick((n) => n + 1);
            }, 1000);
          }
        }
      }
    } finally {
      running.current = false;
      setBusy(false);
      if (pending.current !== null) setKick((n) => n + 1);
    }
  }, []);

  const coverSource = cover?.source ?? null;
  useEffect(() => {
    if (!ready) return;
    pending.current = { book: book.source, cover: coverSource };
    // A new source (an edit) gets fresh retries.
    failed.current = 0;
    void pump();
  }, [book.source, coverSource, pump, ready]);
  useEffect(() => {
    if (kick > 0) void pump();
  }, [kick, pump]);

  return { result, sheet, busy: busy || !ready };
}

/**
 * Image URL per page, fetched for pages near the viewport. A page keeps its
 * last image until the new one has loaded, so re-setting never blanks it.
 */
function usePageImages(result: TypesetCompileResult | null, visible: Set<number>): Map<number, string> {
  const byHash = useRef(new Map<string, string>());
  const [shown, setShown] = useState<Map<number, string>>(() => new Map());
  const resultRef = useRef(result);
  resultRef.current = result;
  const loading = useRef(new Set<string>());
  // Bumped when a page arrived or failed, to look again.
  const [retry, setRetry] = useState(0);
  const failures = useRef(new Map<string, number>());
  // After the view closed, late page images are dropped and no retry runs.
  const alive = useRef(true);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (retryTimer.current) clearTimeout(retryTimer.current);
    };
  }, []);
  // A new compile (often after an engine restart) gets fresh tries.
  useEffect(() => failures.current.clear(), [result]);

  useEffect(() => {
    if (!result) return;
    const ready = new Map<number, string>();
    for (const index of visible) {
      const page = result.pages[index];
      if (!page) continue;
      const cached = byHash.current.get(page.hash);
      if (cached) {
        ready.set(index, cached);
        continue;
      }
      if (loading.current.has(page.hash) || (failures.current.get(page.hash) ?? 0) >= 3) continue;
      loading.current.add(page.hash);
      const hash = page.hash;
      void getToolkitApi()
        // The engine refuses ("stale page") when it has set that page anew.
        .typesetPageSvg(index, hash)
        .then((svg) => {
          loading.current.delete(hash);
          if (!alive.current) return;
          byHash.current.set(hash, URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })));
          setRetry((n) => n + 1);
        })
        .catch((err: unknown) => {
          loading.current.delete(hash);
          // A newer compile will bring a new hash; anything else (engine
          // restarting) is tried again shortly, a few times.
          if (String(err).includes("stale page")) return;
          failures.current.set(hash, (failures.current.get(hash) ?? 0) + 1);
          if (!alive.current) return;
          if (retryTimer.current) clearTimeout(retryTimer.current);
          retryTimer.current = setTimeout(() => setRetry((n) => n + 1), 500);
        });
    }
    if (ready.size === 0) return;
    setShown((prev) => {
      let changed = false;
      for (const [index, url] of ready) if (prev.get(index) !== url) changed = true;
      if (!changed) return prev;
      const next = new Map(prev);
      for (const [index, url] of ready) next.set(index, url);
      for (const index of next.keys()) if (index >= result.pages.length) next.delete(index);
      return next;
    });
  }, [result, visible, retry]);

  // Free images that no page shows and no current page has.
  useEffect(() => {
    if (!result) return;
    const keep = new Set([...result.pages.map((p) => p.hash)]);
    const inUse = new Set(shown.values());
    for (const [hash, url] of byHash.current) {
      if (!keep.has(hash) && !inUse.has(url)) {
        URL.revokeObjectURL(url);
        byHash.current.delete(hash);
      }
    }
  }, [result, shown]);

  useEffect(
    () => () => {
      for (const url of byHash.current.values()) URL.revokeObjectURL(url);
      byHash.current.clear();
    },
    [],
  );

  return shown;
}

/** Tops of the text lines of an editable, in client px, top to bottom. */
function lineTops(editable: HTMLElement): { top: number; bottom: number }[] {
  const range = document.createRange();
  range.selectNodeContents(editable);
  // Same grouping as the editor's arrow keys: notes and initials split a
  // line into several rects.
  return groupLineBoxes([...range.getClientRects()]).sort((a, b) => a.top - b.top);
}

/** Caret into `editable` at line `line` (0-based), as near `clientX` as it gets. */
function placeCaretOnLine(editable: HTMLElement, line: number, clientX: number): void {
  const lines = lineTops(editable);
  const target = lines[Math.min(Math.max(line, 0), lines.length - 1)];
  const selection = window.getSelection();
  if (!target || !selection) return;
  const range = document.caretRangeFromPoint?.(clientX, (target.top + target.bottom) / 2);
  if (range && editable.contains(range.startContainer)) {
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

/** First baselines measured once the fonts were in (font + pitch → em); they do not change. */
const baselineCache = new Map<string, number>();

/**
 * Where the browser puts the first baseline of a line in each font, in em
 * below the top of its line box, at the given line pitch (keys are
 * `font\npitch`). All probes go in at once, so the page is laid out for
 * them once; results measured with all fonts loaded are kept.
 */
function firstBaselinesEm(keys: string[], host: HTMLElement): Map<string, number> {
  const out = new Map<string, number>();
  const probes: { key: string; box: HTMLElement; probe: HTMLElement }[] = [];
  for (const key of keys) {
    const cached = baselineCache.get(key);
    if (cached !== undefined) {
      out.set(key, cached);
      continue;
    }
    const [font, pitch] = key.split("\n") as [string, string];
    const box = document.createElement("div");
    box.style.cssText = `position:absolute;left:0;top:0;visibility:hidden;white-space:nowrap;font-size:100px;font-optical-sizing:none;line-height:${Number(pitch)};font-family:${cssString(font)},var(--opt-prayer-font)`;
    const probe = document.createElement("span");
    probe.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
    box.append(probe, "Hx");
    probes.push({ key, box, probe });
  }
  if (probes.length === 0) return out;
  host.append(...probes.map((p) => p.box));
  const loaded = !document.fonts || document.fonts.status === "loaded";
  for (const { key, box, probe } of probes) {
    const em = (probe.getBoundingClientRect().top - box.getBoundingClientRect().top) / 100;
    out.set(key, em);
    if (loaded) baselineCache.set(key, em);
  }
  for (const { box } of probes) box.remove();
  return out;
}

/** A CSS string literal (font family names). */
function cssString(value: string): string {
  return `"${value.replace(/["\\]/g, "\\$&").replace(/\n/g, "\\a ")}"`;
}

/** Print views mounted now; the engine stops only when the last one closes. */
let openPrintViews = 0;

/** Selector of a Block row in the print editor. */
function rowSelector(blockId: string): string {
  return `.inline-block[data-block-id="${CSS.escape(blockId)}"]`;
}

/**
 * The cover sheet (back · spine · front) above the book, fitted to the view's
 * width. A click picks the side under it.
 */
function CoverSheet({
  sheet,
  pageWidthPt,
  spinePt,
  zoom,
  viewWidth,
  picked,
  onPick,
}: {
  sheet: SetSheet;
  /** Width of one book page (trimmed), pt. */
  pageWidthPt: number;
  spinePt: number;
  zoom: number;
  viewWidth: number;
  picked: CoverSide | null;
  onPick: (side: CoverSide) => void;
}) {
  const { page } = sheet;
  const fullW = page.width + 2 * page.bleed;
  const fullH = page.height + 2 * page.bleed;
  const scale = zoom * Math.max(0.2, (viewWidth - 48) / fullW);
  const sides: { side: CoverSide; left: number; width: number }[] = [
    { side: "back", left: 0, width: pageWidthPt },
    { side: "spine", left: pageWidthPt, width: spinePt },
    { side: "front", left: pageWidthPt + spinePt, width: pageWidthPt },
  ];
  return (
    <div className="print-cover-sheet">
      <div className="print-page" style={{ width: fullW * scale, height: fullH * scale }}>
        <img className="print-page-img" src={sheet.url} alt="" draggable={false} />
        <div className="print-trim" style={{ inset: page.bleed * scale }} aria-hidden="true" />
        {sides.map((s) => (
          <button
            key={s.side}
            type="button"
            className="print-cover-side"
            data-selected={picked === s.side ? "true" : undefined}
            aria-label={s.side === "front" ? "Front cover" : s.side === "back" ? "Back cover" : "Spine"}
            style={{
              left: (page.bleed + s.left) * scale,
              top: page.bleed * scale,
              width: Math.max(4, s.width * scale),
              height: page.height * scale,
            }}
            onClick={() => onPick(s.side)}
          />
        ))}
      </div>
    </div>
  );
}

/** Something to fix before printing; a click shows where. */
type PrintProblemItem = { key: string; text: string; onPick?: () => void };

export function PrintView({
  prayer,
  visibleVariants,
  styles,
  styleEditing,
  issues,
  onChange,
  onRenameKind,
  onDeleteKind,
  onSetKindSpeaker,
  onOpenSettings,
  editorRef,
  layoutState,
  libraryRoot,
}: Props) {
  const {
    layout,
    file: layoutFile,
    update: updateLayout,
    selectedInsert,
    selectInsert,
    selection,
    select,
    bookPages,
    setBookPages,
  } = layoutState;
  const [scopeChoice, setScope] = useState<"prayer" | "stress">("prayer");
  const scope = DEV_TOOLS ? scopeChoice : "prayer";
  const [zoom, setZoom] = useState(1);
  const [visible, setVisible] = useState<Set<number>>(() => new Set([0, 1, 2]));
  const [outputProfile, setOutputProfile] = useState<string | null>(null);
  const [pdfMessage, setPdfMessage] = useState<string | null>(null);
  /** Which copy of the test book the editor sits on (its Prayer id). */
  const [copyId, setCopyId] = useState(prayer.id);
  useEffect(() => setCopyId(prayer.id), [prayer.id, scope]);

  const columns = useMemo(
    () => visibleVariants.slice(0, 2),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleVariants.map((v) => `${v.lang}/${v.variant}`).join(",")],
  );
  const kindStyles = useMemo(() => ({ ...DEFAULT_KIND_STYLES, ...styles }), [styles]);

  const book = useMemo(
    () =>
      buildPrintBook({
        prayers: scope === "stress" ? stressPrayers(prayer) : [prayer],
        columns,
        styles: kindStyles,
        layout:
          scope === "stress"
            ? { ...layout, page: { ...layout.page, titlePage: true, contents: true, padTo: "16" } }
            : layout,
        title: prayer.variants[0]?.title,
        subtitle: scope === "stress" ? `Test book: ${STRESS_COPIES} × this prayer` : undefined,
      }),
    [prayer, columns, kindStyles, scope, layout],
  );
  const coverMode = resolveCover(layout.cover, { title: prayer.variants[0]?.title ?? "" }).mode;
  // A cover just chosen shows: it is the first thing in the view.
  const lastCoverMode = useRef(coverMode);
  useEffect(() => {
    if (lastCoverMode.current === coverMode) return;
    lastCoverMode.current = coverMode;
    if (coverMode === "none") return;
    let scroller: HTMLElement | null = viewRef.current?.parentElement ?? null;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    scroller?.scrollTo({ top: 0 });
  }, [coverMode]);
  // The cover sheet needs the book's page count (spine): set the book first.
  const sheetOn = coverMode === "separate" && scope === "prayer" && bookPages !== null;
  const sheet = useMemo(
    () =>
      sheetOn
        ? buildPrintCover({ prayers: [prayer], columns, styles: kindStyles, layout, title: prayer.variants[0]?.title, pages: bookPages ?? 0 })
        : null,
    [sheetOn, prayer, columns, kindStyles, layout, bookPages],
  );
  const g = book.geometry;
  // Same objects while nothing changed, so unchanged editor rows skip their render.
  const printStylesRef = useRef<StyleMap | null>(null);
  const printStyles = useMemo(
    () => (printStylesRef.current = reusePrintStyles(printStylesRef.current, printKindStyles(book, kindStyles))),
    [book, kindStyles],
  );
  /** Text size and line pitch (pt) of one column of a Block, as Typst set it. */
  const kindOf = useMemo(() => new Map(prayer.structure.map((b) => [b.id, b.kind])), [prayer.structure]);
  const metricsFor = useCallback(
    (blockId: string, column = 0): PrintLineMetrics => {
      const m = book.kinds[kindOf.get(blockId) ?? ""];
      const scale = g.columns[column]?.scale ?? 1;
      return m ? { baseSize: m.size * scale, linePitch: m.linePitch * scale } : g;
    },
    [book.kinds, kindOf, g],
  );
  const { result, sheet: setSheet, busy } = useTypst(book, sheet, libraryRoot, layoutState.loaded);
  const sheetShown = sheet ? setSheet : null;
  const images = usePageImages(result, visible);
  useEffect(() => {
    if (scope === "prayer" && result?.ok) setBookPages(result.pages.length);
  }, [scope, result, setBookPages]);
  const cells = useMemo(
    () => (result ? printCells(result.anchors, g, result.pages, (_, blockId) => metricsFor(blockId)) : []),
    [result, g, metricsFor],
  );
  /** Fonts the layout names that the engine does not have (set with the fallback). */
  const missingFonts = useMemo(() => {
    const unknown = new Set(
      (result?.warnings ?? [])
        .map((w) => /unknown font family: (.+)$/i.exec(w)?.[1]?.trim().toLowerCase())
        .filter((f): f is string => Boolean(f)),
    );
    return layoutFonts(layout).filter((f) => unknown.has(f.toLowerCase()));
  }, [result, layout]);
  /** Inserts on the pages (of the layout's own Prayer: the first copy of the test book). */
  const insertBoxes = useMemo(() => (result ? printInsertBoxes(result.anchors, g) : []), [result, g]);
  const insertById = useMemo(() => new Map((layout.inserts ?? []).map((i) => [i.id, i])), [layout.inserts]);
  /** Images that would print soft (the pane says which, per image). */
  const softImages = useMemo(
    () => lowResolutionImages(layout, book.print, columns.length, prayer.variants[0]?.title ?? ""),
    [layout, book.print, columns.length, prayer.variants],
  );
  // The PDF is made from this exact source, and only when it sets cleanly.
  const canSave = Boolean(result?.ok && result.pages.length > 0 && !busy);

  // A PDF being saved; closing the view lets it finish before the engine stops.
  const savingPdf = useRef<Promise<unknown> | null>(null);
  const open = useRef(true);

  // The engine runs in its own process; end it when the print view closes so
  // its memory (a few hundred MB for a long book) goes back to the system.
  useEffect(() => {
    let live = true;
    open.current = true;
    openPrintViews++;
    void getToolkitApi()
      .typesetOutputProfile()
      .then((p) => live && setOutputProfile(p?.name ?? null))
      .catch(() => undefined);
    return () => {
      live = false;
      open.current = false;
      openPrintViews--;
      void (savingPdf.current ?? Promise.resolve())
        .catch(() => undefined)
        // A print view opened again meanwhile keeps the engine.
        .then(() => (openPrintViews === 0 ? getToolkitApi().typesetClose() : undefined))
        .catch(() => undefined);
    };
  }, []);

  // 100% = a spread fits the width of the view.
  const viewRef = useRef<HTMLDivElement | null>(null);
  const [viewWidth, setViewWidth] = useState(1000);
  useEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const fit = Math.max(0.3, (viewWidth - 48) / (2 * (g.pageWidth + 2 * g.bleed) + 2) / PT_TO_PX);
  const scale = zoom * fit * PT_TO_PX;
  const pageW = (g.pageWidth + 2 * g.bleed) * scale;
  const pageH = (g.pageHeight + 2 * g.bleed) * scale;
  const pageCount = result?.pages.length ?? 0;

  // Which pages are near the viewport (only those get an SVG).
  const observer = useRef<IntersectionObserver | null>(null);
  useEffect(() => {
    observer.current = new IntersectionObserver(
      (entries) => {
        setVisible((prev) => {
          const next = new Set(prev);
          for (const entry of entries) {
            const index = Number((entry.target as HTMLElement).dataset.page);
            if (entry.isIntersecting) next.add(index);
            else next.delete(index);
          }
          return next;
        });
      },
      { rootMargin: "800px 0px" },
    );
    return () => observer.current?.disconnect();
  }, []);

  // Page boxes inside `.print-spreads`, measured, so rows can sit on them.
  const spreadsRef = useRef<HTMLDivElement | null>(null);
  const pageEls = useRef(new Map<number, HTMLDivElement>());
  const pageRefs = useRef(new Map<number, (el: HTMLDivElement | null) => void>());
  const pageRef = useCallback((index: number) => {
    let ref = pageRefs.current.get(index);
    if (!ref) {
      ref = (el: HTMLDivElement | null) => {
        const old = pageEls.current.get(index);
        if (old && old !== el) observer.current?.unobserve(old);
        if (el) {
          pageEls.current.set(index, el);
          observer.current?.observe(el);
        } else {
          pageEls.current.delete(index);
        }
      };
      pageRefs.current.set(index, ref);
    }
    return ref;
  }, []);
  const [pageBoxes, setPageBoxes] = useState<Map<number, { left: number; top: number }>>(() => new Map());
  useLayoutEffect(() => {
    const root = spreadsRef.current;
    if (!root) return;
    const measure = () => {
      const base = root.getBoundingClientRect();
      const next = new Map<number, { left: number; top: number }>();
      for (const [index, el] of pageEls.current) {
        const box = el.getBoundingClientRect();
        next.set(index, { left: box.left - base.left, top: box.top - base.top });
      }
      setPageBoxes((prev) => {
        if (prev.size === next.size && [...next].every(([i, b]) => {
          const p = prev.get(i);
          return p && Math.abs(p.left - b.left) < 0.5 && Math.abs(p.top - b.top) < 0.5;
        })) return prev;
        return next;
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    return () => ro.disconnect();
  }, [pageCount, scale]);

  /**
   * A Block over a page break shows its editor on the piece that was clicked
   * (moved up by the lines before it, which are clipped). Null: first piece.
   */
  const [anchor, setAnchor] = useState<{ blockId: string; piece: number } | null>(null);

  /** Page pieces (pt) per Block and column of the copy the editor sits on. */
  const piecesByBlock = useMemo(() => {
    const out = new Map<string, PrintCellRect[][]>();
    for (const cell of cells) {
      if (cell.prayerId !== copyId) continue;
      const columns = out.get(cell.blockId) ?? [];
      columns[cell.column] = cell.rects;
      out.set(cell.blockId, columns);
    }
    return out;
  }, [cells, copyId]);

  /** Each Block row of the editor: on its first page piece, over all columns. */
  const rowPlaces = useMemo(() => {
    const places = new Map<string, RowPlace>();
    const firstCol = g.columns[0]!;
    const lastCol = g.columns[g.columns.length - 1]!;
    const width = (lastCol.offset + lastCol.width - firstCol.offset) * scale;
    for (const [blockId, columns] of piecesByBlock) {
      // The longest column decides where the row sits on each page.
      const pieces = columns.reduce<PrintCellRect[]>((a, c) => (c && c.length > a.length ? c : a), []);
      if (pieces.length === 0) continue;
      const k = anchor?.blockId === blockId ? Math.min(anchor.piece, pieces.length - 1) : 0;
      const piece = pieces[k]!;
      const box = pageBoxes.get(piece.page);
      if (!box) continue;
      // Widow and orphan control works per cell: each column counts its own lines.
      const linesAbove =
        k > 0
          ? g.columns.map((_, i) => {
              const own = columns[i] ?? [];
              const m = metricsFor(blockId, i);
              return k < own.length ? printLinesBefore(own, k, m) * m.linePitch * scale : null;
            })
          : undefined;
      places.set(blockId, {
        left: box.left + (g.bleed + printTextLeft(g, piece.page) + firstCol.offset) * scale,
        top: box.top + (g.bleed + piece.y) * scale,
        width,
        height: piece.h * scale,
        linesAbove,
        visibleHeight: k < pieces.length - 1 ? piece.h * scale : undefined,
      });
    }
    return places;
  }, [piecesByBlock, anchor, pageBoxes, g, scale, metricsFor]);

  /**
   * How the editor sets each Kind in each column: Typst's font, line pitch
   * (em), size factor of the language and the other print values.
   */
  const faces = useMemo(() => {
    const out: { kind: string; column: number; font: string; pitch: number; scale: number }[] = [];
    for (const kind of new Set(prayer.structure.map((b) => b.kind))) {
      const k = book.print.kind(kind);
      g.columns.forEach((col, column) => {
        out.push({ kind, column, font: book.print.kindFont(kind, col.lang), pitch: k.leading, scale: col.scale });
      });
    }
    return out;
  }, [prayer.structure, book, g.columns]);

  /** First baseline (em below the line box top) of each font and line pitch in this browser. */
  const [baselines, setBaselines] = useState<Map<string, number>>(() => new Map());
  const faceKey = (font: string, pitch: number) => `${font}\n${pitch}`;
  const facesKey = [...new Set(faces.map((f) => faceKey(f.font, f.pitch)))].sort().join("\t");
  useEffect(() => {
    let live = true;
    const measure = () => {
      const host = layerRef.current;
      if (!live || !host || facesKey === "") return;
      const next = firstBaselinesEm(facesKey.split("\t"), host);
      setBaselines((prev) => ([...next].every(([key, v]) => Math.abs(v - (prev.get(key) ?? -1)) < 0.001) ? prev : next));
    };
    measure();
    // Webfonts may still be loading: measure again once they are in.
    if (document.fonts && document.fonts.status !== "loaded") void document.fonts.ready.then(measure);
    return () => {
      live = false;
    };
  }, [facesKey, pageCount > 0]);

  /** Typst's first baseline is PRINT_TOP_EDGE_EM below the cell top; the browser's lies lower by this (em). */
  const baselineShift = useCallback(
    (font: string, pitch: number) => (baselines.get(faceKey(font, pitch)) ?? PRINT_TOP_EDGE_EM) - PRINT_TOP_EDGE_EM,
    [baselines],
  );

  /**
   * Room between a Block's ink and its surface (px), the same above, below and
   * (at most) at the sides: what the space between Blocks leaves free of ink.
   */
  const plateRoom = Math.max(
    0,
    Math.min(8, (book.print.text.spacing - DESCENDER_EM * book.print.text.size) * scale - 1),
  );

  /** Positions as one style sheet: the editor renders rows; CSS places them. */
  // Where each Block row sits on the pages, as inline styles on its row and
  // cells (see RowPlacer). Per row, not one big style sheet: a sheet with a
  // rule per Block is parsed again and matched against every row on each
  // commit, which costs seconds in a long Prayer.
  const rowStyles = useMemo(() => {
    const out = new Map<string, RowStyle>();
    let last = null as RowPlace | null;
    for (const block of prayer.structure) {
      const place = rowPlaces.get(block.id);
      // A Block Typst has not set yet (just added): below the one before.
      const at: RowPlace | null = place ?? (last ? { ...last, top: last.top + last.height + 2, height: 0, linesAbove: undefined, visibleHeight: undefined } : null);
      if (!at) continue;
      last = at;
      // The surface: from the cap height of the first line (the cell's top)
      // to the baseline of the last, with the same room above and below.
      const m = metricsFor(block.id);
      const em = m.baseSize * scale;
      const pitch = m.linePitch * scale;
      const lines = Math.max(1, Math.round((at.height - PRINT_TOP_EDGE_EM * em) / pitch) + 1);
      const lastBaseline = PRINT_TOP_EDGE_EM * em + (lines - 1) * pitch;
      const row: Record<string, string> = {
        left: `${at.left}px`,
        top: `${at.top}px`,
        width: `${at.width}px`,
        "min-height": `${at.height}px`,
        "--plate-top": `${-plateRoom}px`,
        "--plate-height": `${lastBaseline + 2 * plateRoom}px`,
      };
      // clip-path also limits where the row takes clicks.
      // Room above for tall marks (the text sits higher by the baseline shift)
      // and below for the focus ring.
      if (at.visibleHeight !== undefined) row["clip-path"] = `inset(-1em -8px calc(100% - ${at.visibleHeight + 6}px) -8px)`;
      const cells = (at.linesAbove ?? []).map((above, i): Record<string, string> => {
        // This column ended on an earlier page: keep its grid slot, show nothing.
        if (above === null) return { visibility: "hidden", "max-height": "0", overflow: "hidden" };
        // Clip where the first line on this page starts: its text sits higher
        // than its line box by the baseline shift, so keep its accents.
        const col = g.columns[i]!;
        const k = book.print.kind(block.kind);
        const shift = baselineShift(book.print.kindFont(block.kind, col.lang), k.leading) * metricsFor(block.id, i).baseSize * scale;
        // A negative margin (not a transform) so the row also ends with the text.
        return { "margin-top": `${-above}px`, "clip-path": `inset(${Math.max(0, above - shift)}px -8px -8px -8px)` };
      });
      out.set(block.id, { row, cells, key: JSON.stringify([row, cells]) });
    }
    return out;
  }, [prayer.structure, rowPlaces, g.columns, scale, book, baselineShift, metricsFor, plateRoom]);

  // Per Kind and column: the print font and text settings (few rules).
  const rowCss = useMemo(() => {
    const rules: string[] = [];
    for (const face of faces) {
      const k = book.print.kind(face.kind);
      const cell = `.print-editor .inline-block[data-kind="${CSS.escape(face.kind)}"] .split-row > .split-cell:nth-child(${face.column + 1})`;
      if (face.scale !== 1) rules.push(`${cell}{font-size:${face.scale}em !important}`);
      const shift = baselineShift(face.font, face.pitch);
      rules.push(
        // Speakers are set in the cell's font too (Ponomar in a Church Slavonic column).
        `${cell} :is(.inline-content,.speaker-chip){font-family:${cssString(face.font)},var(--opt-prayer-font);position:relative;top:${-shift}em;line-height:${face.pitch}}`,
      );
      const text = [
        `letter-spacing:${k.tracking}em`,
        `min-height:${face.pitch}em`,
        k.firstIndent ? `text-indent:${k.firstIndent}em` : "",
        k.indent ? `padding-inline-start:${k.indent * MM_TO_PT * scale}px` : "",
        k.align === "end" ? "text-align:end" : "",
        k.caps === "upper" ? "text-transform:uppercase" : k.caps === "small" ? "font-variant-caps:small-caps" : "",
      ].filter(Boolean);
      rules.push(`${cell} .inline-content{${text.join(";")}}`);
    }
    const speaker = book.print.kind("@speaker");
    rules.push(
      `.print-editor .speaker-chip{font-weight:${speaker.weight};font-style:${speaker.italic ? "italic" : "normal"};letter-spacing:${speaker.tracking}em${speaker.caps === "upper" ? ";text-transform:uppercase" : speaker.caps === "small" ? ";font-variant-caps:small-caps" : ""}}`,
    );
    return rules.join("\n");
  }, [faces, book, baselineShift, scale]);

  const gridColumns = g.columns.map((c) => `${c.width * scale}px`).join(" ");
  const columnGap = g.columns.length > 1 ? (g.columns[1]!.offset - g.columns[0]!.offset - g.columns[0]!.width) * scale : 0;

  // Hyphenation in the browser needs the language on the cell.
  const layerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    for (const cell of layerRef.current?.querySelectorAll<HTMLElement>(".split-cell[data-lang]") ?? []) {
      if (cell.lang !== cell.dataset.lang) cell.lang = cell.dataset.lang ?? "";
    }
  });

  /** Leave the text: commit and drop focus, as a click beside the text does. */
  const leaveText = useCallback(() => {
    flushPendingEdits();
    const active = document.activeElement as HTMLElement | null;
    if (active && layerRef.current?.contains(active)) active.blur();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (layerRef.current?.contains(document.activeElement)) leaveText();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leaveText]);

  /** Caret to put once the rows have moved to another copy of the test book. */
  const pendingCaret = useRef<{
    blockId: string;
    column: number;
    line: number;
    clientX: number;
    at: number;
  } | null>(null);
  // Re-renders when a click asks for a caret but the copy stays the same.
  const [, setPendingTick] = useState(0);

  /**
   * A click on the page but not on an editor row: the part of a Block on a
   * later page, a Block of another test-book copy, or empty paper.
   */
  const onPageClick = (page: number, event: React.MouseEvent<HTMLDivElement>) => {
    pointed.current = true;
    const box = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - box.left) / scale - g.bleed;
    const y = (event.clientY - box.top) / scale - g.bleed;
    let hit: { cell: PrintCell; piece: number; line: number } | null = null;
    for (const cell of cells) {
      const index = cell.rects.findIndex(
        (r) => r.page === page && x >= r.x && x <= r.x + r.w && y >= r.y - 2 && y <= r.y + r.h + 2,
      );
      if (index < 0) continue;
      // Lines Typst set on earlier pages, plus the line clicked here.
      hit = { cell, piece: index, line: printLineAt(cell, index, y, metricsFor(cell.blockId, cell.column)) };
      break;
    }
    if (!hit) {
      leaveText();
      // A cover on the first and last page: those pages are its sides.
      if (scope === "prayer" && coverMode === "pages" && (page === 0 || page === pageCount - 1)) {
        select({ type: "cover", side: page === 0 ? "front" : "back" }, true);
      } else {
        select(null);
      }
      return;
    }
    // Copies of the test book are the same Prayer: edit the clicked copy.
    const original = hit.cell.prayerId.split("~")[0];
    if (original !== prayer.id) return;
    pendingCaret.current = {
      blockId: hit.cell.blockId,
      column: hit.cell.column,
      line: hit.line,
      clientX: event.clientX,
      at: performance.now(),
    };
    setAnchor(hit.piece > 0 ? { blockId: hit.cell.blockId, piece: hit.piece } : null);
    if (hit.cell.prayerId !== copyId) setCopyId(hit.cell.prayerId);
    else setPendingTick((n) => n + 1);
  };

  // The editor follows the caret over page breaks: when it moves (arrows,
  // typing) into lines Typst set on another page piece, the Block's editor
  // moves to that piece, so the caret is never in clipped lines.
  const followRef = useRef({ piecesByBlock, anchor, metricsFor });
  followRef.current = { piecesByBlock, anchor, metricsFor };
  useEffect(() => {
    const onSelection = () => {
      const { piecesByBlock: byBlock, anchor: current, metricsFor: metrics } = followRef.current;
      const selection = window.getSelection();
      const node = selection?.focusNode;
      const layer = layerRef.current;
      if (!selection || !node || !layer || !layer.contains(node)) return;
      const element = node instanceof Element ? node : node.parentElement;
      const editable = element?.closest<HTMLElement>(".inline-content");
      const row = editable?.closest<HTMLElement>(".inline-block[data-block-id]");
      const cell = editable?.closest<HTMLElement>(".split-cell");
      if (!editable || !row || !cell?.parentElement) return;
      const blockId = row.dataset.blockId!;
      const column = [...cell.parentElement.children].indexOf(cell);
      const pieces = byBlock.get(blockId)?.[column];
      if (!pieces || pieces.length < 2 || selection.rangeCount === 0) return;
      const caret = selection.getRangeAt(0).cloneRange();
      caret.collapse(false);
      const box = caret.getClientRects()[0] ?? caret.getBoundingClientRect();
      if (!box || (box.top === 0 && box.bottom === 0)) return;
      const lines = lineTops(editable);
      const middle = (box.top + box.bottom) / 2;
      let line = lines.findIndex((l) => middle < l.bottom);
      if (line === -1) line = lines.length - 1;
      let piece = pieces.length - 1;
      for (let p = 0; p < pieces.length - 1; p++) {
        if (line < printLinesBefore(pieces, p + 1, metrics(blockId, column))) {
          piece = p;
          break;
        }
      }
      const shown = current?.blockId === blockId ? current.piece : 0;
      if (piece === shown) return;
      setAnchor(piece > 0 ? { blockId, piece } : null);
      // Once the row sits on the new page, bring the caret into view.
      requestAnimationFrame(() => {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        const at = sel.getRangeAt(0).getBoundingClientRect();
        let scroller: HTMLElement | null = layer.parentElement;
        while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
        if (!scroller) return;
        const view = scroller.getBoundingClientRect();
        if (at.top < view.top + 60) scroller.scrollTop -= view.top + 60 - at.top;
        else if (at.bottom > view.bottom - 40) scroller.scrollTop += at.bottom - (view.bottom - 40);
      });
    };
    document.addEventListener("selectionchange", onSelection);
    return () => document.removeEventListener("selectionchange", onSelection);
  }, []);

  // Back to the first piece once the caret leaves the Block.
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer || !anchor) return;
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget as HTMLElement | null;
      if (next?.closest(".inline-block")?.getAttribute("data-block-id") === anchor.blockId) return;
      setAnchor(null);
    };
    layer.addEventListener("focusout", onFocusOut);
    return () => layer.removeEventListener("focusout", onFocusOut);
  }, [anchor]);
  useEffect(() => {
    const want = pendingCaret.current;
    if (!want) return;
    // A click whose row never got placed must not grab focus much later.
    if (performance.now() - want.at > 1000) {
      pendingCaret.current = null;
      return;
    }
    if (!rowPlaces.has(want.blockId)) return;
    pendingCaret.current = null;
    const row = layerRef.current?.querySelector<HTMLElement>(rowSelector(want.blockId));
    const editable = row?.querySelectorAll<HTMLElement>(".split-cell .inline-content")[want.column];
    if (!editable) return;
    editable.focus({ preventScroll: true });
    placeCaretOnLine(editable, want.line, want.clientX);
  });

  // ── Inserts ──────────────────────────────────────────────────────────

  /** The Block the caret was in last: "Insert" puts things after it. */
  const caretBlock = useRef<string | null>(null);
  /** The next caret move came from the pointer (the pane then shows its Kind). */
  const pointed = useRef(false);
  const kindRef = useRef(kindOf);
  kindRef.current = kindOf;
  useEffect(() => {
    const onSelection = () => {
      const node = window.getSelection()?.focusNode;
      const element = node instanceof Element ? node : node?.parentElement;
      const row = element?.closest<HTMLElement>(".print-editor .inline-block[data-block-id]");
      if (!row) return;
      caretBlock.current = row.dataset.blockId ?? null;
      const kind = kindRef.current.get(caretBlock.current ?? "");
      if (kind) select({ type: "kind", kind }, pointed.current);
      pointed.current = false;
    };
    document.addEventListener("selectionchange", onSelection);
    return () => document.removeEventListener("selectionchange", onSelection);
  }, [select]);
  const blockIds = useMemo(() => prayer.structure.map((b) => b.id), [prayer.structure]);
  const insertRefs = useRef(new Map<string, HTMLButtonElement>());

  /**
   * Adds an insert after `at` (a Block id, or null: before the first), else
   * after the picked insert, the caret's Block, or at the end.
   */
  const addPrintInsert = (insert: Omit<PrintInsert, "id" | "after">, at?: string | null) => {
    const picked = selectedInsert ? insertById.get(selectedInsert) : undefined;
    const caret = caretBlock.current && blockIds.includes(caretBlock.current) ? caretBlock.current : null;
    const after = at !== undefined ? at : picked ? picked.after : (caret ?? blockIds[blockIds.length - 1] ?? null);
    const id = newInsertId(layout.inserts);
    updateLayout((l) => setLayoutInserts(l, addInsert(l.inserts, { ...insert, id, after } as PrintInsert)));
    selectInsert(id);
    focusWhenSet.current = id;
  };

  const imageInput = useRef<HTMLInputElement | null>(null);
  const addImage = async (file: File, at?: string | null) => {
    setPdfMessage(null);
    const read = await readPrintImage(file);
    if ("error" in read) setPdfMessage(read.error);
    else addPrintInsert({ type: "image", ...read }, at);
  };

  // An image dropped on a page goes in after the Block above the drop point.
  // Other files (and drops beside the pages) are left to the import.
  const [dropAt, setDropAt] = useState<{ page: number; y: number } | null>(null);
  const dropPoint = (e: React.DragEvent): { page: number; y: number } | null => {
    const el = (e.target as Element | null)?.closest<HTMLElement>(".print-page[data-page]");
    if (!el) return null;
    const box = el.getBoundingClientRect();
    return { page: Number(el.dataset.page), y: (e.clientY - box.top) / scale - g.bleed };
  };
  const onPageDrag = (e: React.DragEvent) => {
    if (scope !== "prayer" || !draggedImage(e.dataTransfer)) return;
    const point = dropPoint(e);
    if (!point) {
      setDropAt(null);
      return;
    }
    // Claimed: the window does not offer the import for this drop.
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDropAt((prev) => (prev && prev.page === point.page && Math.abs(prev.y - point.y) < 1 ? prev : point));
  };
  const onPageDrop = (e: React.DragEvent) => {
    setDropAt(null);
    const file = [...e.dataTransfer.files].find((f) => DROP_IMAGE_TYPES.has(f.type));
    const point = dropPoint(e);
    if (scope !== "prayer" || !file || !point) return;
    e.preventDefault();
    const after = printBlockBefore(cells, prayer.id, point.page, point.y);
    void addImage(file, after).catch((err: unknown) => setPdfMessage(String(err)));
  };
  /** Where a dropped image would go: the bottom of the Block it follows (px in `.print-spreads`). */
  const dropLine = useMemo(() => {
    if (!dropAt) return null;
    const after = printBlockBefore(cells, prayer.id, dropAt.page, dropAt.y);
    const own = cells.filter((c) => c.prayerId === prayer.id && c.rects.length > 0);
    let page: number;
    let y: number;
    if (after) {
      // The lowest end of its columns.
      const ends = own.filter((c) => c.blockId === after).map((c) => c.rects[c.rects.length - 1]!);
      const last = ends.sort((a, b) => b.page - a.page || b.y + b.h - (a.y + a.h))[0];
      if (!last) return null;
      page = last.page;
      y = last.y + last.h;
    } else {
      // Above the first Block.
      const first = own.map((c) => c.rects[0]!).sort((a, b) => a.page - b.page || a.y - b.y)[0];
      if (!first) return null;
      page = first.page;
      y = first.y - 3;
    }
    const at = pageBoxes.get(page);
    if (!at) return null;
    return { left: at.left + (g.bleed + printTextLeft(g, page)) * scale, top: at.top + (g.bleed + y + 1) * scale, width: (g.columns.at(-1)!.offset + g.columns.at(-1)!.width) * scale };
  }, [dropAt, cells, prayer.id, pageBoxes, g, scale]);

  const removePicked = (id: string) => {
    updateLayout((l) => setLayoutInserts(l, removeInsert(l.inserts, id)));
    selectInsert(null);
  };
  const movePicked = (id: string, direction: -1 | 1) =>
    updateLayout((l) => setLayoutInserts(l, moveInsert(l.inserts, id, direction, blockIds)));

  // Into the text: no insert is picked any more.
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const onFocus = () => selectInsert(null);
    layer.addEventListener("focusin", onFocus);
    return () => layer.removeEventListener("focusin", onFocus);
  }, [selectInsert, pageCount > 0]);

  // A new insert gets the keyboard (Delete, ⌥↑/↓) once Typst has set it.
  const focusWhenSet = useRef<string | null>(null);
  useEffect(() => {
    const el = focusWhenSet.current ? insertRefs.current.get(focusWhenSet.current) : undefined;
    if (!el) return;
    focusWhenSet.current = null;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "center", behavior: "instant" });
  }, [insertBoxes]);

  const insertLabel = (insert: PrintInsert) =>
    insert.type === "image"
      ? `${INSERT_LABELS.image}${insert.name ? ` · ${insert.name}` : ""}`
      : insert.type === "pageBreak" && insert.to === "right"
        ? `${INSERT_LABELS.pageBreak} · right-hand page`
        : INSERT_LABELS[insert.type];

  const pickProfile = async (): Promise<string | null> => {
    try {
      const picked = await getToolkitApi().typesetPickOutputProfile();
      if (picked) setOutputProfile(picked.name);
      return picked?.name ?? null;
    } catch (err) {
      setPdfMessage(err instanceof Error ? err.message : String(err));
      return null;
    }
  };

  // The source of the latest render: edits flushed below reach it first.
  const sourceRef = useRef({ book, sheet });
  sourceRef.current = { book, sheet };

  const savePdf = (pdfx: boolean, cover = false) => {
    // Known from the first moment, so closing the view waits for the save.
    const saving = (async () => {
      flushPendingEdits();
      setPdfMessage(null);
      // PDF/X needs the printer's output profile: ask for it the first time.
      if (pdfx && !outputProfile && !(await pickProfile())) return;
      // Let the flushed edits render, so the source includes them.
      await new Promise((resolve) => setTimeout(resolve, 0));
      try {
        const doc = cover ? sourceRef.current.sheet : sourceRef.current.book;
        if (!doc) return;
        const title = prayer.variants[0]?.title ?? prayer.id;
        const parts = [layoutFile.editions.length > 1 ? layout.name : "", cover ? "cover" : ""].filter(Boolean);
        const name = parts.length > 0 ? `${title} (${parts.join(", ")})` : title;
        await getToolkitApi().typesetSavePdf(doc.source, name, pdfx, doc.slug, cover ? "cover" : "main");
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // The view may have closed meanwhile: say it anyway.
        if (open.current) setPdfMessage(message);
        else window.alert(`The PDF was not saved. ${message}`);
      }
    })();
    savingPdf.current = saving;
    void saving.finally(() => {
      if (savingPdf.current === saving) savingPdf.current = null;
    });
    return saving;
  };

  /** What to fix before printing, in one list (the status bar counts it). */
  const problems = useMemo(() => {
    if (scope !== "prayer") return [];
    const out: PrintProblemItem[] = [];
    if (result && !result.ok && result.errors.length > 0) {
      out.push({ key: "set", text: `Pages could not be set: ${result.errors[0]}` });
    }
    if (layoutState.readOnly) out.push({ key: "read-only", text: `Layout not saved: ${layoutState.readOnly}` });
    else if (layoutState.problems.length > 0) {
      out.push({ key: "unread", text: `${layoutState.problems.length === 1 ? "A value" : `${layoutState.problems.length} values`} in the layout file could not be read` });
    }
    const title = prayer.variants[0]?.title ?? "";
    for (const image of softImages) {
      const cover = image.id.startsWith("cover:") ? (image.id.slice(6) as CoverSide) : null;
      out.push({
        key: `soft:${image.id}`,
        text: `${cover ? (cover === "front" ? "Front cover image" : "Back cover image") : "Image"} may print soft (${image.dpi} dpi)`,
        onPick: () => (cover ? select({ type: "cover", side: cover }, true) : selectInsert(image.id)),
      });
    }
    for (const id of book.orphans) {
      out.push({ key: `orphan:${id}`, text: "An insert lost its block", onPick: () => selectInsert(id) });
    }
    if (coverTitleHidden(layout, title)) {
      out.push({ key: "cover-title", text: "Cover title is hard to read", onPick: () => select({ type: "cover", side: "front" }, true) });
    }
    if (sheet && resolveCover(layout.cover, { title }).spineText && sheet.spine < SPINE_TEXT_MIN_MM) {
      out.push({ key: "spine", text: "Spine too narrow for the title", onPick: () => select({ type: "cover", side: "spine" }, true) });
    }
    for (const font of missingFonts) {
      // A Kind's font picks that Kind; a language's font is in Book.
      const kind = Object.entries(layout.kinds ?? {}).find(([, k]) =>
        Object.values(k.fonts ?? {}).some((f) => f.toLowerCase() === font.toLowerCase()),
      )?.[0];
      out.push({
        key: `font:${font}`,
        text: `${font} is not on this computer`,
        onPick: () => (kind ? select({ type: "kind", kind }, true) : select(null)),
      });
    }
    if (result?.ok && result.warnings.some((w) => w.startsWith("No print font"))) {
      out.push({ key: "no-font", text: "Some text has no print font", onPick: () => select(null) });
    }
    return out;
  }, [scope, prayer.variants, softImages, book.orphans, layout, sheet, missingFonts, result, select, selectInsert, layoutState.readOnly, layoutState.problems]);

  return (
    <div className="print-view" ref={viewRef} style={{ "--print-scale": scale } as CSSProperties}>
      <div className="print-toolbar" data-sticky-header>
        <Group gap={6} wrap="nowrap">
          {/* Focus goes to the new insert, not back to this button. */}
          <Menu position="bottom-start" withinPortal shadow="md" returnFocus={false}>
            <Menu.Target>
              <Button size="compact-sm" variant="default" leftSection={<IconPlus size={14} />} disabled={scope !== "prayer"}>
                Insert
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item onClick={() => addPrintInsert({ type: "pageBreak" })}>Page break</Menu.Item>
              <Menu.Item onClick={() => addPrintInsert({ type: "blankPage" })}>Blank page</Menu.Item>
              <Menu.Item onClick={() => imageInput.current?.click()}>Image…</Menu.Item>
            </Menu.Dropdown>
          </Menu>
          <input
            ref={imageInput}
            type="file"
            hidden
            accept={PRINT_IMAGE_ACCEPT}
            onChange={(e) => {
              const picked = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (picked) void addImage(picked).catch((err: unknown) => setPdfMessage(String(err)));
            }}
          />
        </Group>
        <Group gap={6} wrap="nowrap">
          <Text size="xs" c="dimmed" className="print-status" data-busy={busy ? "true" : undefined}>
            {result ? `${pageCount} ${pageCount === 1 ? "page" : "pages"}` : "Setting…"}
          </Text>
          {problems.length > 0 ? (
            <Popover position="bottom-end" withinPortal shadow="md" width={280}>
              <Popover.Target>
                <UnstyledButton className="print-problems-button">
                  {problems.length} {problems.length === 1 ? "problem" : "problems"}
                </UnstyledButton>
              </Popover.Target>
              <Popover.Dropdown p={4}>
                {problems.map((problem) =>
                  problem.onPick ? (
                    <UnstyledButton key={problem.key} className="print-problem" onClick={problem.onPick}>
                      <span>{problem.text}</span>
                      <IconChevronRight size={12} />
                    </UnstyledButton>
                  ) : (
                    <div key={problem.key} className="print-problem">
                      {problem.text}
                    </div>
                  ),
                )}
              </Popover.Dropdown>
            </Popover>
          ) : null}
          <ActionIcon size="sm" variant="subtle" color="gray" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.5, z - 0.1))}>
            <IconMinus size={14} />
          </ActionIcon>
          <ActionIcon size="sm" variant="subtle" color="gray" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(2.5, z + 0.1))}>
            <IconPlus size={14} />
          </ActionIcon>
          {sheet || DEV_TOOLS ? (
            <Menu position="bottom-end" withinPortal shadow="md">
              <Menu.Target>
                <Button size="compact-sm" variant="filled" disabled={!canSave} rightSection={<IconChevronDown size={14} />}>
                  Export PDF
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item onClick={() => void savePdf(false)}>{sheet ? "Book…" : "PDF…"}</Menu.Item>
                {sheet ? (
                  <Menu.Item disabled={!setSheet} onClick={() => void savePdf(false, true)}>
                    Cover…
                  </Menu.Item>
                ) : null}
                {/* Development only: PDF/X-4 until checked with a preflight tool, and the test book. */}
                {DEV_TOOLS ? (
                  <>
                    <Menu.Divider />
                    <Menu.Label>Development</Menu.Label>
                    <Menu.Item onClick={() => void savePdf(true)}>PDF/X-4…</Menu.Item>
                    <Menu.Item onClick={() => void pickProfile()}>
                      {outputProfile ? `Output profile: ${outputProfile}` : "Choose output profile…"}
                    </Menu.Item>
                    <Menu.Item onClick={() => setScope(scope === "prayer" ? "stress" : "prayer")}>
                      {scope === "prayer" ? `Show test book (${STRESS_COPIES}×)` : "Show this prayer"}
                    </Menu.Item>
                  </>
                ) : null}
              </Menu.Dropdown>
            </Menu>
          ) : (
            <Button size="compact-sm" variant="filled" disabled={!canSave} onClick={() => void savePdf(false)}>
              Export PDF
            </Button>
          )}
        </Group>
      </div>

      {pdfMessage ? (
        <div className="print-errors" role="alert">
          {pdfMessage}
        </div>
      ) : null}

      {sheetShown && sheet ? (
        <CoverSheet
          sheet={sheetShown}
          pageWidthPt={book.print.page.width * MM_TO_PT}
          spinePt={sheet.spine * MM_TO_PT}
          zoom={zoom}
          viewWidth={viewWidth}
          picked={selection?.type === "cover" ? selection.side : null}
          onPick={(side) => {
            leaveText();
            select({ type: "cover", side }, true);
          }}
        />
      ) : null}
      <div
        className="print-spreads"
        ref={spreadsRef}
        onDragEnter={onPageDrag}
        onDragOver={onPageDrag}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt(null);
        }}
        onDrop={onPageDrop}
      >
        {dropLine ? <div className="print-drop-line" style={dropLine} aria-hidden="true" /> : null}
        {printSpreads(pageCount).map((row, r) => (
          <div className="print-spread" key={r}>
            {row.map((page, side) =>
              page === null ? (
                <div key={`empty-${side}`} className="print-page-slot" style={{ width: pageW, height: pageH }} />
              ) : (
                <div
                  key={page}
                  ref={pageRef(page)}
                  data-page={page}
                  className="print-page"
                  role="img"
                  aria-label={`Page ${page + 1}`}
                  style={{ width: pageW, height: pageH }}
                  // Keep focus where it is; onClick decides what the click means.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => onPageClick(page, e)}
                >
                  {images.get(page) ? (
                    // The text is read from the editor over the page.
                    <img className="print-page-img" src={images.get(page)} alt="" draggable={false} />
                  ) : null}
                  <div className="print-trim" style={{ inset: g.bleed * scale }} aria-hidden="true" />
                </div>
              ),
            )}
          </div>
        ))}

        {pageCount > 0 ? (
          <div
            ref={layerRef}
            className="print-editor"
            // A click into the text: the pane shows the Kind of its Block.
            onMouseDownCapture={() => {
              pointed.current = true;
            }}
            style={
              {
                // The editor sizes its text from this variable.
                "--opt-editor-font-size": `${g.baseSize * scale}px`,
                // Core's line pitch (em), so the editor breaks lines where Typst does.
                "--print-line-pitch": g.linePitch / g.baseSize,
                "--print-grid": gridColumns,
                "--print-gap": `${columnGap}px`,
              } as CSSProperties
            }
          >
            <style>{rowCss}</style>
            <RowPlacer host={layerRef} styles={rowStyles} />
            <InlineEditor
              ref={editorRef}
              prayer={prayer}
              visibleVariants={columns}
              speakerInEveryColumn
              styles={printStyles}
              styleEditing={styleEditing}
              issues={issues}
              onChange={onChange}
              onRenameKind={onRenameKind}
              onDeleteKind={onDeleteKind}
              onSetKindSpeaker={onSetKindSpeaker}
              onOpenSettings={onOpenSettings}
            />
          </div>
        ) : null}

        {insertBoxes.map((box) => {
          const at = pageBoxes.get(box.page);
          const insert = insertById.get(box.id);
          if (!at || !insert) return null;
          const label = insertLabel(insert);
          return (
            <button
              key={box.id}
              ref={(el) => {
                if (el) insertRefs.current.set(box.id, el);
                else insertRefs.current.delete(box.id);
              }}
              type="button"
              className="print-insert"
              data-shape={box.shape}
              data-selected={selectedInsert === box.id ? "true" : undefined}
              aria-label={label}
              style={{
                left: at.left + (g.bleed + box.x) * scale,
                top: at.top + (g.bleed + box.y) * scale,
                width: box.w * scale,
                height: box.h * scale,
              }}
              onClick={() => selectInsert(box.id)}
              onKeyDown={(e) => {
                if (e.key === "Delete" || e.key === "Backspace") {
                  e.preventDefault();
                  removePicked(box.id);
                } else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                  e.preventDefault();
                  movePicked(box.id, e.key === "ArrowUp" ? -1 : 1);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  selectInsert(null);
                  e.currentTarget.blur();
                }
              }}
            >
              <span className="print-insert-label">{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
