/** The Export dialog's formats, returned or saved where the user says. */
import {
  DEFAULT_PARALLEL_SPEAKER_EXPORT,
  DEFAULT_SPEAKER_EXPORT,
  encodeBase64,
  resolveLibraryStylePrefixStem,
  tagMapFromStyles,
} from "@orthodox-prayer-toolkit/core";
import { pickExportParallelColumns, pickExportVariant } from "@orthodox-prayer-toolkit/editor/session/exportPick";
import { prayerFileText } from "@orthodox-prayer-toolkit/editor/session/prayerFileText";
import { renderExport, type ExportFormat, type RenderedExport } from "@orthodox-prayer-toolkit/editor/session/renderExport";
import * as s from "../schema";
import { defineTool, READ_ONLY, ToolError } from "../tool";
import { findVariant, VARIANT_HELP } from "../view";
import { loadPrayer, prayerId } from "./shared";

const FORMATS = ["json", "flat-json", "html", "rtf", "docx", "docx-parallel"] as const;

const prayerExport = defineTool({
  name: "prayer_export",
  title: "Export a prayer",
  description:
    'Export one Prayer as the Export dialog does: json (the Prayer file), flat-json (one Variant), html, rtf, docx (Word) or docx-parallel (two Variants side by side). Text comes back as text, Word as base64. deliver "save_dialog" lets the user choose where to save instead (best for Word).',
  input: s.object({
    prayer: prayerId,
    format: s.oneOfStrings(FORMATS),
    variant: s.optional(s.string({ description: `${VARIANT_HELP} Default: the Library's default.` })),
    second_variant: s.optional(s.string({ description: "docx-parallel: the right column." })),
    include_empty: s.optional(s.boolean({ description: "Keep Blocks without this translation." })),
    style_prefix: s.optional(s.string({ description: 'Word/RTF style name prefix; "" for bare names.' })),
    speakers: s.optional(
      s.object({
        placement: s.optional(
          s.oneOfStrings(["inline", "column", "off", "inline-left", "inline-both"], {
            description: "inline-left and inline-both are for docx-parallel.",
          }),
        ),
        form: s.optional(s.oneOfStrings(["name", "short"])),
        separator: s.optional(s.string()),
      }),
    ),
    html: s.optional(
      s.object({
        wrapper_tag: s.optional(s.string({ description: "Wrap everything in this element." })),
        wrapper_attributes: s.optional(s.string()),
        tags: s.optional(s.record(s.string(), { description: "HTML tag per Kind." })),
      }),
    ),
    deliver: s.optional(s.oneOfStrings(["return", "save_dialog"], { description: "Default return." })),
  }),
  output: s.object({
    name: s.string(),
    encoding: s.optional(s.oneOfStrings(["text", "base64"])),
    content: s.optional(s.string()),
    saved_to: s.optional(s.nullable(s.string())),
  }),
  annotations: READ_ONLY,
  waits: (args) => args.deliver === "save_dialog",
  async run(context, args) {
    const { prayer } = await loadPrayer(context, args.prayer);
    const library = context.library();
    const rendered = await render();

    if (args.deliver === "save_dialog") {
      const saved = await context.host.saveFile(rendered.name, rendered.content);
      return { name: rendered.name, saved_to: saved };
    }
    const text = typeof rendered.content === "string";
    return {
      name: rendered.name,
      encoding: text ? "text" : "base64",
      content: text ? (rendered.content as string) : encodeBase64(rendered.content as Uint8Array),
    };

    async function render(): Promise<RenderedExport> {
      const named = args.variant === undefined ? undefined : findVariant(prayer, args.variant);
      const variant = named ?? pickExportVariant(prayer, library.defaultVariant);
      if (!variant) throw new ToolError(`"${prayer.id}" has no Variant to export`);
      if (args.format === "json") return { name: `${prayer.id}.json`, content: prayerFileText(prayer) };

      const styles = context.host.styles().resolved;
      const prefixStem = args.style_prefix ?? resolveLibraryStylePrefixStem(library.stylePrefixStem);
      const form = args.speakers?.form ?? "name";
      const separator = args.speakers?.separator ?? ": ";
      const placement = args.speakers?.placement;
      const single = () => {
        if (placement === "inline-left" || placement === "inline-both") {
          throw new ToolError("speakers.placement inline-left/inline-both is for docx-parallel");
        }
        return { placement: placement ?? DEFAULT_SPEAKER_EXPORT.placement, form, separator };
      };
      const format: ExportFormat =
        args.format === "rtf" || args.format === "docx" ? "layout" : args.format;
      let columns: [typeof variant, typeof variant] | null = null;
      if (format === "docx-parallel") {
        const pair = pickExportParallelColumns(prayer, {
          libraryDefault: library.defaultVariant,
          visible: context.host.open()?.id === prayer.id ? context.host.open()!.columns : [],
        });
        const left = named ?? pair?.[0];
        const right = args.second_variant === undefined ? pair?.[1] : findVariant(prayer, args.second_variant);
        if (!left || !right) throw new ToolError("docx-parallel needs a Prayer with two Variants");
        columns = [left, right];
      }
      return renderExport(prayer, variant, format, {
        includeBlocksWithoutTranslation: args.include_empty ?? false,
        styles,
        ...(format === "html"
          ? {
              html: {
                tagMap: { ...tagMapFromStyles(styles), ...args.html?.tags },
                wrapperEnabled: args.html?.wrapper_tag !== undefined,
                wrapperTag: args.html?.wrapper_tag ?? "article",
                wrapperAttributes: args.html?.wrapper_attributes ?? "",
              },
              speakers: single(),
            }
          : {}),
        ...(format === "layout"
          ? {
              layout: {
                layoutFormat: args.format === "rtf" ? "rtf" : "docx",
                prefixStem,
                speakers: single(),
              },
            }
          : {}),
        ...(columns
          ? {
              parallel: {
                columns,
                prefixStem,
                speakers: {
                  placement: (placement === "inline" ? "inline-both" : placement) ?? DEFAULT_PARALLEL_SPEAKER_EXPORT.placement,
                  form,
                  separator,
                },
              },
            }
          : {}),
      });
    }
  },
});

export const exportTools = [prayerExport];
