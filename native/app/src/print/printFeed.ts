/**
 * What the page surface is told: Core's print input, in changes. The first call
 * for a document sends everything, later ones only what differs; unchanged
 * Block rows stay the same objects (Core's row cache), so they are not sent.
 */
import {
  DEFAULT_KIND_STYLES,
  printDocumentInput,
  type Prayer,
  type PrayerLayout,
  type PrintColumn,
  type PrintDocumentInput,
  type PrintRowCache,
  type PrintRowInput,
  type StyleMap,
} from "@orthodox-prayer-toolkit/core";
import { usesLines } from "@orthodox-prayer-toolkit/editor/prayerEdit/translations";
import { variantKey } from "@orthodox-prayer-toolkit/editor/variant";
import { variantName } from "@orthodox-prayer-toolkit/editor/languageName";

import { insertLabels } from "./inserts";

export type PrintSource = {
  /** Prayer and edition: another one starts over. */
  document: string;
  root: string;
  prayer: Prayer;
  columns: PrintColumn[];
  styles: StyleMap;
  layout: PrayerLayout;
};

const HEAD = ["title", "page", "columns", "colors", "settings", "furniture", "problems", "breaks"] as const;

/** A row without the image bytes, which are compared by themselves. */
const plain = (row: PrintRowInput): string =>
  JSON.stringify(row.image ? { ...row, image: { ...row.image, data: "" } } : row);

// Keep only Core's prepared rows across switches. Every mounted surface
// still needs its own complete first message, even for the same edition.
const cache: PrintRowCache = new Map();
let cachedDocument = "";

export function createPrintFeed() {
  let document = "";
  let order = "";
  let keys = "";
  let verse = "";
  let labels = "";
  let cover = "";
  let pictures: (string | undefined)[] = [];
  const head = new Map<string, string>();
  const sent = new Map<string, PrintRowInput>();

  return (source: PrintSource): { message: Record<string, unknown> | null; input: PrintDocumentInput } => {
    if (source.document !== cachedDocument) {
      cache.clear();
      cachedDocument = source.document;
    }
    const start = process.env.PRAYER_EDITOR_TIMING ? performance.now() : undefined;
    const input = printDocumentInput(source.prayer, {
      columns: source.columns,
      styles: { ...DEFAULT_KIND_STYLES, ...source.styles },
      layout: source.layout,
      cache,
    });
    if (start !== undefined) console.log(`TIMING pages-core ${(performance.now() - start).toFixed(2)} t ${Date.now()}`);
    const message: Record<string, unknown> = {};
    if (source.document !== document) {
      document = source.document;
      order = "";
      keys = "";
      verse = "";
      labels = "";
      cover = "";
      pictures = [];
      head.clear();
      sent.clear();
      message.document = document;
      message.root = source.root;
    }
    for (const key of HEAD) {
      const text = JSON.stringify(input[key]);
      if (head.get(key) === text) continue;
      head.set(key, text);
      message[key] = input[key];
    }
    // For typing on the pages: what the columns are and which rows hold lines.
    const columns = source.columns.map(variantKey);
    if (columns.join() !== keys) {
      keys = columns.join();
      message.keys = columns;
      message.names = source.columns.map((column) => variantName(column, source.prayer.variants));
    }
    const lines = source.prayer.structure.filter((block) => usesLines(block.kind)).map((block) => block.id);
    if (lines.join("\n") !== verse) {
      verse = lines.join("\n");
      message.verse = lines;
    }
    const names = insertLabels(source.layout.inserts);
    if (JSON.stringify(names) !== labels) {
      labels = JSON.stringify(names);
      message.labels = names;
    }
    // Its pictures can be large: compared by themselves.
    const plainCover = JSON.stringify(input.cover, (key, value: unknown) => (key === "data" ? "" : value));
    const images = [input.cover?.frontImage?.data, input.cover?.backImage?.data];
    if (plainCover !== cover || images.some((data, i) => data !== pictures[i])) {
      cover = plainCover;
      pictures = images;
      message.cover = input.cover;
    }
    const ids = input.rows.map((row) => row.id);
    const next = ids.join("\n");
    if (next !== order) {
      order = next;
      message.order = ids;
      const live = new Set(ids);
      for (const id of sent.keys()) if (!live.has(id)) sent.delete(id);
      for (const id of cache.keys()) if (!live.has(id)) cache.delete(id);
    }
    const rows = input.rows.filter((row) => {
      const before = sent.get(row.id);
      if (before === row) return false;
      sent.set(row.id, row);
      // The title and inserts are built anew each time: compared by content.
      return !before || before.image?.data !== row.image?.data || plain(before) !== plain(row);
    });
    if (rows.length > 0) message.rows = rows;
    return { message: Object.keys(message).length > 0 ? message : null, input };
  };
}
