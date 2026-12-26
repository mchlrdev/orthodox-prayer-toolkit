/** Reading one Prayer and checking Prayer JSON. */
import { validate } from "@orthodox-prayer-toolkit/core";
import * as s from "../schema";
import { defineTool, READ_ONLY, ToolError } from "../tool";
import { compactBlock, findVariant, problemsOf, variantRef, VARIANT_HELP } from "../view";
import { errorsOf, loadPrayer, prayerId, problem, remember } from "./shared";

const prayerRead = defineTool({
  name: "prayer_read",
  title: "Read a prayer",
  description:
    'One Prayer as the app has it now (unsaved typing included). Default "blocks": compact Blocks {id, kind, speaker?, text per "lang/variant"}; verse lines are joined with "\\n". "json" gives Prayer JSON. Keep the revision: prayers_edit needs it.',
  input: s.object({
    prayer: prayerId,
    format: s.optional(s.oneOfStrings(["blocks", "json"])),
    variants: s.optional(s.array(s.string({ description: VARIANT_HELP }), { min: 1 })),
    from: s.optional(s.string({ description: "First Block id to return." })),
    count: s.optional(s.integer({ min: 1, max: 2000, description: "Default 300." })),
  }),
  output: s.object(
    {
      prayer: s.string(),
      revision: s.string(),
      unsaved: s.boolean(),
      total_blocks: s.integer(),
      blocks: s.optional(s.array(s.anyObject())),
      json: s.optional(s.anyObject()),
      next_from: s.optional(s.string()),
      errors: s.array(problem),
      warnings: s.array(problem),
    },
    { open: true },
  ),
  annotations: READ_ONLY,
  async run(context, args) {
    const { prayer, unsaved, diskConflict } = await loadPrayer(context, args.prayer);
    const refs = args.variants && new Set(args.variants.map((ref) => variantRef(findVariant(prayer, ref))));
    const from = args.from === undefined ? 0 : prayer.structure.findIndex((b) => b.id === args.from);
    if (from === -1) throw new ToolError(`No Block "${args.from}" in "${prayer.id}"`);
    const end = from + (args.count ?? 300);
    const slice = prayer.structure.slice(from, end);
    const partial = refs !== undefined || slice.length < prayer.structure.length;
    const { id, variants, structure, ...details } = prayer;
    const meta = variants.filter((v) => !refs || refs.has(variantRef(v)));
    return {
      prayer: id,
      revision: remember(context, prayer),
      unsaved,
      ...(diskConflict ? { disk_conflict: diskConflict } : {}),
      total_blocks: structure.length,
      ...(args.format === "json"
        ? {
            ...(partial ? { partial: true } : {}),
            json: {
              ...details,
              id,
              variants: meta,
              structure: slice.map((b) =>
                refs ? { ...b, translations: b.translations.filter((t) => refs.has(variantRef(t))) } : b,
              ),
            },
          }
        : {
            details,
            variants: meta.map(({ lang, variant, ...rest }) => ({ variant: `${lang}/${variant}`, ...rest })),
            blocks: slice.map((b) => compactBlock(b, refs)),
          }),
      ...(end < structure.length ? { next_from: structure[end]!.id } : {}),
      ...errorsOf(prayer),
    };
  },
});

const prayerValidate = defineTool({
  name: "prayer_validate",
  title: "Validate",
  description:
    "Check a Prayer of the Library (prayer) or Prayer JSON you wrote (json) against the schema and rules. Give exactly one.",
  input: s.object({
    prayer: s.optional(prayerId),
    json: s.optional(s.anyObject({ description: "Prayer JSON." })),
  }),
  output: s.object({ valid: s.boolean(), errors: s.array(problem), warnings: s.array(problem) }),
  annotations: READ_ONLY,
  async run(context, args) {
    if ((args.prayer === undefined) === (args.json === undefined)) {
      throw new ToolError("Give exactly one of prayer or json");
    }
    const value: unknown = args.json ?? (await loadPrayer(context, args.prayer!)).prayer;
    const result = validate(value);
    return {
      valid: result.ok,
      errors: result.ok ? [] : problemsOf(value, result.errors),
      warnings: problemsOf(value, result.warnings),
    };
  },
});

export const readTools = [prayerRead, prayerValidate];
