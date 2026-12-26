/** Looking around: the app's state, the Library, search and navigation. */
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { findMatchesInPrayer } from "@orthodox-prayer-toolkit/editor/prayerEdit/findReplace";
import * as s from "../schema";
import { defineTool, READ_ONLY, ToolError, writes } from "../tool";
import { cellPlainText, findVariant, variantRef, VARIANT_HELP } from "../view";
import { errorsOf, loadPrayer, prayerId, titleOf } from "./shared";

const appStatus = defineTool({
  name: "app_status",
  title: "App status",
  description:
    "Version, the open Library, the Prayer in the editor with its columns and the user's selection, unsaved Prayers and problems. Call it to see what the user is looking at.",
  input: s.object({}),
  output: s.object(
    {
      version: s.string(),
      library: s.nullable(s.object({ name: s.string(), prayers: s.integer() }, { open: true })),
      open: s.nullable(s.object({ prayer: s.string(), columns: s.array(s.string()) }, { open: true })),
      unsaved: s.array(s.string()),
      problems: s.array(s.string()),
      import: s.optional(s.anyObject()),
    },
    { open: true },
  ),
  annotations: READ_ONLY,
  async run({ host }) {
    const library = host.library();
    const open = host.open();
    const problems = [...(library?.problems ?? [])];
    if (open) {
      const loaded = await host.load(open.id);
      if (loaded && "prayer" in loaded) {
        for (const e of errorsOf(loaded.prayer).errors) {
          problems.push(`${open.id}${e.block ? ` ${e.block}` : ""}: ${e.message}`);
        }
        if (loaded.diskConflict) problems.push(`${open.id}: the file was ${loaded.diskConflict} outside the app`);
      }
    }
    const selection = open?.selection;
    const importing = host.importing();
    return {
      version: host.appVersion,
      ...(importing
        ? { import: { draft: importing.id, blocks: importing.draft.blocks.length, sorting: importing.sorting } }
        : {}),
      library: library
        ? {
            name: library.name,
            ...(library.description ? { description: library.description } : {}),
            ...(library.defaultVariant ? { default_variant: variantRef(library.defaultVariant) } : {}),
            prayers: library.prayers.length,
          }
        : null,
      open: open
        ? {
            prayer: open.id,
            columns: open.columns.map(variantRef),
            ...(selection ? { selection: { ...selection, variant: variantRef(selection.variant) } } : {}),
          }
        : null,
      unsaved: (library?.prayers ?? []).filter((p) => p.unsaved).map((p) => p.id),
      problems,
    };
  },
});

const libraryList = defineTool({
  name: "library_list",
  title: "List prayers",
  description:
    "The Prayers of the open Library: id, title, Variants, Kinds, unsaved and invalid ones. Read it first to learn the Library's ids and conventions.",
  input: s.object({
    query: s.optional(s.string({ description: "Keep Prayers whose id or title contains this." })),
    unsaved_only: s.optional(s.boolean()),
    offset: s.optional(s.integer({ min: 0 })),
    limit: s.optional(s.integer({ min: 1, max: 500, description: "Default 100." })),
  }),
  output: s.object({ total: s.integer(), prayers: s.array(s.anyObject()), next_offset: s.optional(s.integer()) }, { open: true }),
  annotations: READ_ONLY,
  async run(context, args) {
    const query = args.query?.toLocaleLowerCase();
    const all = context
      .library()
      .prayers.filter(
        (p) =>
          (!args.unsaved_only || p.unsaved) &&
          (!query || p.id.toLocaleLowerCase().includes(query) || p.title.toLocaleLowerCase().includes(query)),
      );
    const offset = args.offset ?? 0;
    const end = offset + (args.limit ?? 100);
    return {
      total: all.length,
      prayers: all.slice(offset, end).map((p) => ({
        id: p.id,
        title: p.title,
        variants: p.variants.map(variantRef),
        kinds: p.kinds,
        ...(p.unsaved ? { unsaved: true } : {}),
        ...(p.valid ? {} : { valid: false, problem: p.problem }),
      })),
      ...(end < all.length ? { next_offset: end } : {}),
    };
  },
});

const hit = s.object(
  { prayer: s.string(), block: s.string(), variant: s.string(), context: s.string(), offset: s.integer() },
  { open: true },
);

const librarySearch = defineTool({
  name: "library_search",
  title: "Search the Library",
  description: "Find text in all Prayers. Each hit names the Prayer, Block and Variant, with the text around it.",
  input: s.object({
    query: s.string({ minLength: 1 }),
    match_case: s.optional(s.boolean()),
    whole_word: s.optional(s.boolean()),
    variant: s.optional(s.string({ description: VARIANT_HELP })),
    offset: s.optional(s.integer({ min: 0 })),
    limit: s.optional(s.integer({ min: 1, max: 200, description: "Default 50." })),
  }),
  output: s.object(
    { total: s.integer(), hits: s.array(hit), next_offset: s.optional(s.integer()), skipped: s.array(s.string()) },
    { open: true },
  ),
  annotations: READ_ONLY,
  async run(context, args) {
    const offset = args.offset ?? 0;
    const end = offset + (args.limit ?? 50);
    const hits: s.Infer<typeof hit>[] = [];
    const skipped: string[] = [];
    let total = 0;
    for (const summary of context.library().prayers) {
      const loaded = await context.host.load(summary.id);
      if (!loaded || "invalid" in loaded) {
        skipped.push(summary.id);
        continue;
      }
      const prayer: Prayer = loaded.prayer;
      let refs = prayer.variants;
      if (args.variant !== undefined) {
        const wanted = args.variant;
        refs = refs.filter((v) => variantRef(v) === wanted || v.lang === wanted);
      }
      const matches = findMatchesInPrayer(prayer, refs, args.query, {
        matchCase: args.match_case ?? false,
        wholeWord: args.whole_word ?? false,
      });
      const blocks = new Map(prayer.structure.map((b) => [b.id, b]));
      for (const m of matches) {
        if (total >= offset && total < end) {
          const text = cellPlainText(blocks.get(m.blockId)!, m.col);
          const from = Math.max(0, m.start - 40);
          const to = Math.min(text.length, m.end + 40);
          hits.push({
            prayer: prayer.id,
            block: m.blockId,
            variant: variantRef(m.col),
            offset: m.start,
            context: `${from > 0 ? "…" : ""}${text.slice(from, to)}${to < text.length ? "…" : ""}`,
          });
        }
        total++;
      }
    }
    return { total, hits, ...(end < total ? { next_offset: end } : {}), skipped };
  },
});

const appShow = defineTool({
  name: "app_show",
  title: "Show in the app",
  description:
    "Open a Prayer in the editor for the user, choose the Variant columns and scroll to a Block, which flashes. Unsaved changes stay.",
  input: s.object({
    prayer: prayerId,
    variants: s.optional(s.array(s.string({ description: VARIANT_HELP }), { min: 1 })),
    block: s.optional(s.string({ description: "Block to scroll to." })),
  }),
  output: s.object({ shown: s.string(), title: s.string() }),
  annotations: writes({ idempotent: true }),
  async run(context, args) {
    const { prayer } = await loadPrayer(context, args.prayer);
    if (args.block !== undefined && !prayer.structure.some((b) => b.id === args.block)) {
      throw new ToolError(`No Block "${args.block}" in "${prayer.id}"`);
    }
    const variants = args.variants?.map((ref) => findVariant(prayer, ref));
    const shown = await context.host.show(prayer.id, {
      ...(variants ? { variants: variants.map(({ lang, variant }) => ({ lang, variant })) } : {}),
      ...(args.block !== undefined ? { block: args.block } : {}),
    });
    if (shown.problem) throw new ToolError(shown.problem);
    return { shown: prayer.id, title: titleOf(context, prayer) };
  },
});

export const libraryTools = [appStatus, libraryList, librarySearch, appShow];
