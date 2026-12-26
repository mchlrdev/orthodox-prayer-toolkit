/**
 * The page of a PDF or scan as the Source column (PdfSourcePane.tsx): the page
 * picture with the Source paragraphs boxed on it, page by page. Pictures come
 * from the reader process.
 */
import { cleanup, computed, effect, Image, pixelRatio, Scroll, signal, Text, untracked, View, type ScrollRef } from "nsh";
import type { SourceSegment } from "@orthodox-prayer-toolkit/core";
import { pagePicture, picturesFolder } from "../platform/readers";
import { IconButton } from "../ui/Button";
import { Spinner } from "../ui/Spinner";
import { TARGET, targets } from "./handles";
import { keepPictures, type SourceFile } from "./store";

export const PAGE_WIDTH = 340;
/** A picture that takes longer leaves the card empty: a shorter wait would only flicker. */
const WAIT_MS = 150;
/** A pinch is over when the scale has stood this long. */
const REST_MS = 250;
const ZOOMS = [1, 1.5, 2, 3];
/** The widest picture the reader draws. */
const MOST_PIXELS = 3000;

type Picture = { image: string; width: number; height: number; pages: number };

/** Rendered pages by file and page. */
const pictures = new Map<string, Promise<Picture>>();
/** A folder for each file: the pictures are named by page, so two would write over each other. */
const folders = new Map<string, string>();

/** A new draft renders into folders of its own, dropped with it. */
export function resetPagePictures(): void {
  pictures.clear();
  folders.clear();
}

function picture(path: string, page: number, pixels: number): Promise<Picture> {
  const key = `${page}\n${pixels}\n${path}`;
  let known = pictures.get(key);
  if (!known) {
    let folder = folders.get(path);
    if (!folder) {
      folders.set(path, (folder = picturesFolder()));
      keepPictures(folder);
    }
    known = pagePicture(path, page, pixels, folder);
    pictures.set(key, known);
    known.catch(() => pictures.delete(key));
  }
  return known;
}

export function PdfPane(props: {
  file: SourceFile;
  /** An image file: one page, its size from the scan. */
  image: boolean;
  segments: readonly SourceSegment[];
  page: number;
  onPageChange: (page: number) => void;
  excluded: ReadonlySet<string>;
  numbers: ReadonlyMap<string, number>;
  unsure: ReadonlySet<string>;
  active: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  /** What is in hand, on the page of its file: zoomed in, the pane goes there; a word is marked. */
  at: { key: string; page: number; box: { x: number; y: number; width: number; height: number }; word: boolean } | null;
  onSegmentClick: (segment: string, extend: boolean) => void;
}) {
  /** The picture on screen, with the file and page it is of: the boxes are of that page. */
  const shown = signal<(Picture & { path: string; page: number }) | null>(null);
  /** The last picture's size and page count: held while the next one is waited for. */
  const last = signal({ path: "", width: PAGE_WIDTH, height: 480, pages: 1 });
  const waiting = signal(false);
  /** 1: the page as wide as the pane. Kept from page to page. */
  const zoom = signal(1);
  let view: ScrollRef | null = null;
  const failed = signal<string | null>(null);
  /** As many as the page is shown with: the zoom and the screen's own. */
  const pixels = computed(() => Math.min(MOST_PIXELS, Math.round(PAGE_WIDTH * zoom() * pixelRatio())));

  const show = (next: Picture, path: string, page: number) => {
    last.set({ path, width: next.width, height: next.height, pages: next.pages });
    waiting.set(false);
    shown.set({ ...next, path, page });
  };
  effect(() => {
    const file = props.file;
    const page = props.page;
    const image = props.image;
    const width = image ? 0 : pixels();
    /** False once another page is asked for: what comes late, or fails late, is dropped. */
    let wanted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    cleanup(() => {
      wanted = false;
      clearTimeout(timer);
    });
    untracked(() => {
      failed.set(null);
      // Another file's picture is never under these boxes.
      if (shown() && shown()!.path !== file.path) shown.set(null);
      if (image) {
        return show({ image: file.path, width: file.size?.width ?? 1, height: file.size?.height ?? 1, pages: 1 }, file.path, 1);
      }
      waiting.set(false);
      /** The same page, only drawn finer or coarser: what is there stays until the new one is. */
      const again = shown()?.page === page && shown()?.path === file.path;
      if (!again) {
        timer = setTimeout(() => {
          shown.set(null);
          waiting.set(true);
        }, WAIT_MS);
      }
      void picture(file.path, page, width).then(
        async (next) => {
          // Decoded before it takes the other's place: no empty page between them.
          if (again) await Image.prefetch(next.image).catch(() => undefined);
          if (!wanted) return;
          clearTimeout(timer);
          show(next, file.path, page);
        },
        (error: unknown) => {
          // A sharper picture that cannot be had leaves the one there is.
          if (!wanted || again) return;
          clearTimeout(timer);
          waiting.set(false);
          shown.set(null);
          failed.set(error instanceof Error ? error.message : String(error));
        },
      );
    });
  });

  const pageCount = computed(() => (last().path === props.file.path ? last().pages : 1));
  const onPage = computed(() => {
    const of = shown();
    return of && of.path === props.file.path ? props.segments.filter((s) => s.area?.page === of.page) : [];
  });
  /** The page and the gutters of its targets share the pane's width. */
  const laid = computed(() => {
    const natural = shown()?.width ?? last().width;
    const at = (width: number) => {
      const scale = width / natural;
      const boxes = onPage().map((s) => ({
        id: s.id,
        x: (s.area!.x - 2) * scale,
        y: (s.area!.y - 2) * scale,
        width: (s.area!.width + 4) * scale,
        height: (s.area!.height + 4) * scale,
      }));
      return { width, scale, boxes, ...targets(boxes, { width, height: (shown()?.height ?? 0) * scale }, TARGET / zoom()) };
    };
    // A narrower page brings the lines closer: again, until the gutters stay.
    let next = at(PAGE_WIDTH);
    for (let i = 0; i < 4 && next.width + next.left + next.right > PAGE_WIDTH + 0.5; i++) {
      next = at(Math.max(PAGE_WIDTH / 2, PAGE_WIDTH - next.left - next.right));
    }
    return next;
  });
  const scale = () => laid().scale;
  const beside = computed(() => laid().targets);

  /** What is in hand, if it stands on the page on screen. */
  const here = () => (props.at && shown()?.page === props.at.page && shown()?.path === props.file.path ? props.at : null);
  /** Zooms to `next` with `box` (of the page) in the middle. By the command alone: `zoomScale` beside it would zoom twice. */
  const centre = (next: number, box: { x: number; y: number; width: number; height: number } | undefined) =>
    view?.zoomTo({
      scale: next,
      ...(box ? { x: laid().left + (box.x + box.width / 2) * scale(), y: (box.y + box.height / 2) * scale() } : {}),
    });
  /** Zoomed in, another thing in hand is brought to the middle. */
  effect(() => {
    const key = here()?.key;
    untracked(() => {
      if (key === undefined || zoom() === 1) return;
      // Once the page stands at its size.
      setTimeout(() => centre(untracked(zoom), untracked(here)?.box));
    });
  });

  /** Zooms about what is in hand, which so stays in view. */
  const zoomTo = (next: number) => {
    zoom.set(next);
    centre(next, onPage().find((s) => props.selected.has(s.id))?.area ?? here()?.box);
  };
  const step = (by: 1 | -1) => zoomTo((by > 0 ? ZOOMS.find((z) => z > zoom()) : ZOOMS.findLast((z) => z < zoom())) ?? zoom());
  /** A pinch zooms the view by itself: once it rests, the page is drawn that fine. */
  let resting: ReturnType<typeof setTimeout> | undefined;
  const zoomed = (scale: number) => {
    clearTimeout(resting);
    resting = setTimeout(() => zoom.set(Math.min(ZOOMS[ZOOMS.length - 1]!, Math.max(1, Math.round(scale * 100) / 100))), REST_MS);
  };
  cleanup(() => clearTimeout(resting));

  return (
    // Zoomed, there is more to see than the page's own height: the window's.
    <View testID="pdf-pane" class={`min-h-0 gap-2 rounded-lg border border-border bg-card px-2.5 pb-2.5 pt-2 ${zoom() > 1 ? "flex-1" : "shrink"}`}>
      <View class="flex-row items-center justify-center gap-1">
        <If when={pageCount() > 1}>
          <IconButton icon="chevron-left" iconSize={14} label="Previous page" disabled={props.page <= 1} onPress={() => props.onPageChange(props.page - 1)} />
          {/* The number changes with the picture: never a new one over the old page's boxes. */}
          <Text testID="pdf-page-number" class="text-[11px] text-muted-foreground">{`Page ${shown()?.page ?? props.page} of ${pageCount()}`}</Text>
          <IconButton icon="chevron-right" iconSize={14} label="Next page" disabled={props.page >= pageCount()} onPress={() => props.onPageChange(props.page + 1)} />
          <View class="mx-1 h-4 w-px bg-border" />
        </If>
        <IconButton icon="minus" iconSize={14} label="Zoom out" disabled={zoom() <= ZOOMS[0]!} onPress={() => step(-1)} />
        <Text testID="pdf-zoom" class="w-10 text-center text-[11px] text-muted-foreground">{`${Math.round(zoom() * 100)}%`}</Text>
        <IconButton icon="plus" iconSize={14} label="Zoom in" disabled={zoom() >= ZOOMS[ZOOMS.length - 1]!} onPress={() => step(1)} />
      </View>
      <Scroll
        ref={(node: ScrollRef) => (view = node)}
        class={`min-h-0 ${zoom() > 1 ? "flex-1" : "shrink"}`}
        minimumZoomScale={1}
        maximumZoomScale={ZOOMS[ZOOMS.length - 1]}
        onScroll={(e) => zoomed(e.zoomScale)}
      >
        <View class="self-center flex-row items-start">
        <View style={{ width: laid().left }} />
        <View
          class="border border-border bg-card"
          style={{ width: laid().width + 2, height: (shown()?.height ?? last().height) * scale() + 2 }}
        >
          <If when={shown()}>
            <Image
              testID={`pdf-picture:${shown()!.image}`}
              src={shown()!.image}
              accessibilityLabel={props.image ? "Scanned page" : `PDF page ${shown()?.page ?? props.page}`}
              style={{ width: laid().width, height: shown()!.height * scale() }}
            />
          </If>
          <If when={waiting()}>
            <View testID="pdf-waiting" class="items-center pt-8">
              <Spinner size={14} />
            </View>
          </If>
          <If when={failed()}>
            <Text testID="pdf-failed" class="p-4 text-xs text-brand">{failed()!}</Text>
          </If>
          <If when={shown()}>
            <Each of={onPage()} key={(s) => s.id}>
              {(segment) => {
                const area = () => segment().area!;
                const id = () => segment().id;
                const excluded = () => props.excluded.has(id());
                const tone = () =>
                  props.selected.has(id())
                    ? "border-[1.5px] border-page-warn bg-page-warn-soft"
                    : props.active.has(id())
                      ? "border-[1.5px] border-page-mark bg-page-mark-faint"
                      : props.unsure.has(id())
                        ? "border-[1.5px] border-dotted border-page-warn"
                        : excluded()
                          ? "border border-dashed border-page-border bg-page-veil opacity-70"
                          : "border border-page-border hover:bg-page-hover";
                return (
                  <View
                    accessible
                    focusable
                    role="button"
                    testID={`pdf-segment:${id()}`}
                    accessibilityLabel={`Paragraph ${props.numbers.get(id()) ?? ""}: ${segment().text.slice(0, 80)}`}
                    // A View, not the base Button: Shift+click needs the modifiers.
                    onPress={(e) => props.onSegmentClick(id(), e.modifiers.shift === true)}
                    class={`cursor-pointer absolute rounded-[3px] focus-visible:ring-2 focus-visible:ring-ring ${tone()}`}
                    style={{
                      left: (area().x - 2) * scale(),
                      top: (area().y - 2) * scale(),
                      width: (area().width + 4) * scale(),
                      height: (area().height + 4) * scale(),
                    }}
                  >
                    <If when={!beside().some((t) => t.id === id())}>
                      <Text class={`absolute right-full top-0 mr-[3px] text-[9px] leading-3 ${props.active.has(id()) ? "text-page-mark" : "text-page-faint"}`}>
                        {String(props.numbers.get(id()) ?? "")}
                      </Text>
                    </If>
                  </View>
                );
              }}
            </Each>
            <Each
              of={onPage().flatMap((s) => (s.uncertain ?? []).flatMap((u) => (u.box ? [u.box] : [])))}
              key={(b) => `${b.x}:${b.y}`}
            >
              {(box) => (
                <View
                  class="pointer-events-none absolute border-b border-dotted border-page-warn"
                  style={{ left: box().x * scale(), top: (box().y + box().height) * scale(), width: box().width * scale() }}
                />
              )}
            </Each>
            <If when={here()}>
              <View
                testID={here()!.word ? "pdf-word" : "pdf-target"}
                // A ring around it: the zoom thickens a border, which must not cover the word.
                class={`pointer-events-none absolute ${here()!.word ? "rounded-[2px] border border-page-warn" : ""}`}
                style={{
                  left: here()!.box.x * scale() - 2,
                  top: here()!.box.y * scale() - 2,
                  width: here()!.box.width * scale() + 4,
                  height: here()!.box.height * scale() + 4,
                }}
              />
            </If>
          </If>
        </View>
        <View style={{ width: laid().right }} />
        {/* Over the page and its gutters: each low paragraph's number, with a line to it. */}
        <If when={shown()}>
          <Each of={beside()} key={(t) => t.id}>
            {(target) => {
              const box = () => laid().boxes.find((b) => b.id === target().id)!;
              const lit = () => props.active.has(target().id) || props.selected.has(target().id);
              /** From the chip to the near edge of its box, at the box's height. */
              const line = () => {
                const chip = laid().left + target().x + target().width / 2;
                const edge = laid().left + 1 + (target().right ? box().x + box().width : box().x);
                return { left: Math.min(chip, edge), width: Math.abs(edge - chip), top: box().y + box().height / 2 };
              };
              return (
                <>
                  {/* It runs over the pane and the page: grey reads on both. */}
                  <View class={`pointer-events-none absolute h-px ${lit() ? "bg-page-mark" : "bg-page-line"}`} style={line()} />
                  {/* For the pointer alone: the box is the control for keyboard and screen readers. */}
                  <View
                    testID={`pdf-target:${target().id}`}
                    onPress={(e) => props.onSegmentClick(target().id, e.modifiers.shift === true)}
                    class="absolute cursor-pointer items-center justify-center rounded-md hover:bg-hover"
                    style={{ left: laid().left + target().x, top: target().y, width: target().width, height: target().height }}
                  >
                    <View class={`rounded border bg-popover px-[3px] ${lit() ? "border-brand" : "border-border-strong"}`}>
                      <Text class={`text-[9px] leading-3 ${lit() ? "text-brand" : "text-muted-foreground"}`}>
                        {String(props.numbers.get(target().id) ?? "")}
                      </Text>
                    </View>
                  </View>
                </>
              );
            }}
          </Each>
        </If>
        </View>
      </Scroll>
    </View>
  );
}
