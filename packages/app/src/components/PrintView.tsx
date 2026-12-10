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
import { ActionIcon, Group, Menu, SegmentedControl, Switch, Text, Tooltip } from "@mantine/core";
import { IconFileTypePdf, IconMinus, IconPlus } from "@tabler/icons-react";
import {
  buildPrintBook,
  DEFAULT_KIND_STYLES,
  printCells,
  printLineAt,
  printLinesBefore,
  PRINT_TOP_EDGE_EM,
  printSpreads,
  printTextLeft,
  type Prayer,
  type PrintCell,
  type PrintCellRect,
} from "@orthodox-prayer-toolkit/core";
import type { TypesetCompileResult } from "../../electron/preload";
import { getToolkitApi } from "../api";
import { groupLineBoxes } from "../lineBoxes";
import { flushPendingEdits } from "../appCommands";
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
const PT_TO_PX = 96 / 72;
/** Development builds offer the test book and the (not yet preflighted) PDF/X export. */
const DEV_TOOLS = import.meta.env.DEV;

/** Book of many copies of one Prayer, to feel a long book. */
function stressPrayers(prayer: Prayer): Prayer[] {
  return Array.from({ length: STRESS_COPIES }, (_, i) =>
    i === 0 ? prayer : { ...prayer, id: `${prayer.id}~${i}` },
  );
}

/** Compiles the newest source; never two at once, skips stale ones. */
function useTypst(source: string): {
  result: TypesetCompileResult | null;
  busy: boolean;
} {
  const [result, setResult] = useState<TypesetCompileResult | null>(null);
  // Re-runs the pump when a source arrived just as it was finishing.
  const [kick, setKick] = useState(0);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const pending = useRef<string | null>(null);
  // Engine failures in a row (crash, timeout); the source is set again a few times.
  const failed = useRef(0);
  // The newest source; a retry only runs while it is still the newest.
  const latest = useRef(source);
  latest.current = source;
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

  const pump = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      while (pending.current !== null) {
        const next = pending.current;
        pending.current = null;
        try {
          const compiled = await getToolkitApi().typesetCompile(next);
          failed.current = 0;
          // Keep the last good pages on screen while the source has an error.
          setResult((prev) =>
            compiled.ok ? compiled : { ...(prev ?? compiled), errors: compiled.errors, ok: false },
          );
        } catch (err) {
          setResult((prev) => ({
            ...(prev ?? { compileMs: 0, totalMs: 0, pages: [], anchors: [], warnings: [] }),
            ok: false,
            errors: [err instanceof Error ? err.message : String(err)],
          }));
          // The engine restarts on the next request: try this source again
          // (not when the view closed, which also stops the engine).
          if (alive.current && failed.current++ < 3) {
            if (retryTimer.current) clearTimeout(retryTimer.current);
            retryTimer.current = setTimeout(() => {
              retryTimer.current = null;
              // An edit meanwhile brought its own compile: nothing to retry.
              if (!alive.current || pending.current !== null || running.current || latest.current !== next) return;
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

  useEffect(() => {
    pending.current = source;
    // A new source (an edit) gets fresh retries.
    failed.current = 0;
    void pump();
  }, [source, pump]);
  useEffect(() => {
    if (kick > 0) void pump();
  }, [kick, pump]);

  return { result, busy };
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

/**
 * Where the browser puts the first baseline of a line in `font`, in em below
 * the top of its line box, at the print view's line pitch.
 */
function firstBaselineEm(font: string, host: HTMLElement): number {
  const box = document.createElement("div");
  box.style.cssText = `position:absolute;left:0;top:0;visibility:hidden;white-space:nowrap;font-size:100px;font-optical-sizing:none;line-height:var(--print-line-pitch);font-family:${cssString(font)},var(--opt-prayer-font)`;
  const probe = document.createElement("span");
  probe.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
  box.append(probe, "Hx");
  host.append(box);
  const em = (probe.getBoundingClientRect().top - box.getBoundingClientRect().top) / 100;
  box.remove();
  return em;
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
}: Props) {
  const [scopeChoice, setScope] = useState<"prayer" | "stress">("prayer");
  const scope = DEV_TOOLS ? scopeChoice : "prayer";
  const [zoom, setZoom] = useState(1);
  const [visible, setVisible] = useState<Set<number>>(() => new Set([0, 1, 2]));
  /** Red as a spot colour (own plate) or mixed from CMYK. */
  const [spotColors, setSpotColors] = useState(true);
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
  const printStyles = useMemo(() => ({ ...DEFAULT_KIND_STYLES, ...styles }), [styles]);

  const book = useMemo(
    () =>
      buildPrintBook({
        prayers: scope === "stress" ? stressPrayers(prayer) : [prayer],
        columns,
        styles: printStyles,
        frontMatter: scope === "stress",
        title: prayer.variants[0]?.title,
        subtitle: scope === "stress" ? `Test book: ${STRESS_COPIES} × this prayer` : undefined,
        padPagesTo: scope === "stress" ? 16 : null,
        spotColors,
      }),
    [prayer, columns, printStyles, scope, spotColors],
  );
  const g = book.geometry;
  const { result, busy } = useTypst(book.source);
  const images = usePageImages(result, visible);
  const cells = useMemo(() => (result ? printCells(result.anchors, g, result.pages) : []), [result, g]);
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
  const linePx = g.linePitch * scale;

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
              return k < own.length ? printLinesBefore(own, k, g) * linePx : null;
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
  }, [piecesByBlock, anchor, pageBoxes, g, scale, linePx]);

  /** First baseline (em below the line box top) of each column font in this browser. */
  const [baselines, setBaselines] = useState<number[]>([]);
  const fontsKey = g.columns.map((c) => c.font).join("\n");
  useEffect(() => {
    let live = true;
    const measure = () => {
      const host = layerRef.current;
      if (!live || !host) return;
      setBaselines((prev) => {
        const next = fontsKey.split("\n").map((font) => firstBaselineEm(font, host));
        return next.every((v, i) => Math.abs(v - (prev[i] ?? -1)) < 0.001) ? prev : next;
      });
    };
    measure();
    // Webfonts may still be loading: measure again once they are in.
    void document.fonts?.ready.then(measure);
    return () => {
      live = false;
    };
  }, [fontsKey, pageCount > 0]);

  /** Positions as one style sheet: the editor renders rows; CSS places them. */
  const rowCss = useMemo(() => {
    const rules: string[] = [];
    let last = null as RowPlace | null;
    for (const block of prayer.structure) {
      const place = rowPlaces.get(block.id);
      // A Block Typst has not set yet (just added): below the one before.
      const at: RowPlace | null = place ?? (last ? { ...last, top: last.top + last.height + 2, height: 0, linesAbove: undefined, visibleHeight: undefined } : null);
      if (!at) continue;
      last = at;
      // clip-path also limits where the row takes clicks.
      // Room above for tall marks (the text sits higher by the baseline shift)
      // and below for the focus ring.
      const cut = at.visibleHeight !== undefined ? `;clip-path:inset(-1em -8px calc(100% - ${at.visibleHeight + 6}px) -8px)` : "";
      rules.push(
        `.print-editor ${rowSelector(block.id)}{left:${at.left}px;top:${at.top}px;width:${at.width}px;min-height:${at.height}px${cut}}`,
      );
      at.linesAbove?.forEach((above, i) => {
        const cell = `.print-editor ${rowSelector(block.id)} .split-row > .split-cell:nth-child(${i + 1})`;
        if (above === null) {
          // This column ended on an earlier page: keep its grid slot, show nothing.
          rules.push(`${cell}{visibility:hidden;max-height:0;overflow:hidden}`);
          return;
        }
        // Clip where the first line on this page starts: its text sits higher
        // than its line box by the baseline shift, so keep its accents.
        const shift = ((baselines[i] ?? PRINT_TOP_EDGE_EM) - PRINT_TOP_EDGE_EM) * g.baseSize * scale;
        rules.push(
          // A negative margin (not a transform) so the row also ends with the text.
          `${cell}{margin-top:${-above}px;clip-path:inset(${Math.max(0, above - shift)}px -8px -8px -8px)}`,
        );
      });
    }
    g.columns.forEach((col, i) => {
      // Typst's first baseline is PRINT_TOP_EDGE_EM below the cell top; the
      // browser puts it lower (half the leading plus the font's ascent).
      const shift = (baselines[i] ?? PRINT_TOP_EDGE_EM) - PRINT_TOP_EDGE_EM;
      rules.push(
        // Speakers are set in the cell's font too (Ponomar in a Church Slavonic column).
        `.print-editor .split-row > .split-cell:nth-child(${i + 1}) :is(.inline-content,.speaker-chip){font-family:${cssString(col.font)},var(--opt-prayer-font);position:relative;top:${-shift}em}`,
      );
    });
    return rules.join("\n");
  }, [prayer.structure, rowPlaces, g.columns, g.baseSize, scale, baselines]);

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
      hit = { cell, piece: index, line: printLineAt(cell, index, y, g) };
      break;
    }
    if (!hit) {
      leaveText();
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
  const followRef = useRef({ piecesByBlock, anchor, g });
  followRef.current = { piecesByBlock, anchor, g };
  useEffect(() => {
    const onSelection = () => {
      const { piecesByBlock: byBlock, anchor: current, g: geo } = followRef.current;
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
        if (line < printLinesBefore(pieces, p + 1, geo)) {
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
  const sourceRef = useRef(book.source);
  sourceRef.current = book.source;

  const savePdf = (pdfx: boolean) => {
    // Known from the first moment, so closing the view waits for the save.
    const saving = (async () => {
      flushPendingEdits();
      setPdfMessage(null);
      // PDF/X needs the printer's output profile: ask for it the first time.
      if (pdfx && !outputProfile && !(await pickProfile())) return;
      // Let the flushed edits render, so the source includes them.
      await new Promise((resolve) => setTimeout(resolve, 0));
      try {
        await getToolkitApi().typesetSavePdf(sourceRef.current, prayer.variants[0]?.title ?? prayer.id, pdfx);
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

  return (
    <div className="print-view" ref={viewRef} style={{ "--print-scale": scale } as CSSProperties}>
      <div className="print-toolbar" data-sticky-header>
        <Group gap="xs" wrap="nowrap">
          {DEV_TOOLS ? (
            <SegmentedControl
              size="xs"
              value={scope}
              onChange={(v) => setScope(v as "prayer" | "stress")}
              data={[
                { value: "prayer", label: "This prayer" },
                { value: "stress", label: `Test book (${STRESS_COPIES}×)` },
              ]}
            />
          ) : null}
          <ActionIcon size="sm" variant="subtle" color="gray" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.5, z - 0.1))}>
            <IconMinus size={14} />
          </ActionIcon>
          <Text size="xs" c="dimmed" w={36} ta="center">
            {Math.round(zoom * 100)}%
          </Text>
          <ActionIcon size="sm" variant="subtle" color="gray" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(2.5, z + 0.1))}>
            <IconPlus size={14} />
          </ActionIcon>
        </Group>
        <Group gap="xs" wrap="nowrap">
          <Text size="xs" c="dimmed" className="print-status" data-busy={busy ? "true" : undefined}>
            {result
              ? `${pageCount} ${pageCount === 1 ? "page" : "pages"} · set in ${Math.round(result.compileMs)} ms`
              : "Setting pages…"}
          </Text>
          <Switch
            size="xs"
            label="Spot red"
            checked={spotColors}
            onChange={(e) => setSpotColors(e.currentTarget.checked)}
            title="On: red is its own plate (spot colour). Off: red is mixed from CMYK."
          />
          <Menu position="bottom-end" withinPortal shadow="md">
            <Menu.Target>
              <Tooltip label="Save PDF" withArrow openDelay={300}>
                <ActionIcon size="sm" variant="subtle" color="gray" aria-label="Save PDF" disabled={!canSave}>
                  <IconFileTypePdf size={16} />
                </ActionIcon>
              </Tooltip>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item onClick={() => void savePdf(false)}>Save print PDF…</Menu.Item>
              {/* PDF/X-4: shown in development until checked with a preflight tool. */}
              {DEV_TOOLS ? (
                <>
                  <Menu.Item onClick={() => void savePdf(true)}>Save PDF/X-4…</Menu.Item>
                  <Menu.Divider />
                  <Menu.Label>{outputProfile ? `Output profile: ${outputProfile}` : "No output profile chosen"}</Menu.Label>
                  <Menu.Item onClick={() => void pickProfile()}>Choose output profile (.icc)…</Menu.Item>
                </>
              ) : null}
            </Menu.Dropdown>
          </Menu>
        </Group>
      </div>

      {pdfMessage ? (
        <div className="print-errors" role="alert">
          {pdfMessage}
        </div>
      ) : null}
      {result && !result.ok && result.errors.length > 0 ? (
        <div className="print-errors" role="alert">
          <div>The pages could not be set again; they show the last good version. Saving a PDF is off until this is fixed.</div>
          <details>
            <summary>Details</summary>
            {result.errors.slice(0, 3).map((e, i) => (
              <div key={i}>{e}</div>
            ))}
          </details>
        </div>
      ) : null}

      {result && result.ok && result.warnings.length > 0 ? (
        <div className="print-errors print-warnings" role="status">
          {result.warnings.some((w) => w.startsWith("No print font")) ? (
            <div>Some text has no print font and would print blank. Check the Variants in other scripts.</div>
          ) : (
            <div>The pages were set with warnings.</div>
          )}
          <details>
            <summary>Details</summary>
            {result.warnings.slice(0, 5).map((w, i) => (
              <div key={i}>{w}</div>
            ))}
          </details>
        </div>
      ) : null}

      <div className="print-spreads" ref={spreadsRef}>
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
      </div>
    </div>
  );
}
