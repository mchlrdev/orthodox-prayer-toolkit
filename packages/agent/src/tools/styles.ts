/** The Library's Kind styles. */
import { kindDisplayLabel, isValidKindId, validateStyles, type KindStyle, normalizeStyleColor } from "@orthodox-prayer-toolkit/core";
import { FONT_SIZE_OPTIONS, isBoldWeight } from "@orthodox-prayer-toolkit/editor/kindFontSize";
import { patchKindStyle } from "@orthodox-prayer-toolkit/editor/prayerEdit/kindLists";
import * as s from "../schema";
import { defineTool, READ_ONLY, ToolError, writes } from "../tool";

const stylesRead = defineTool({
  name: "styles_read",
  title: "Read Kind styles",
  description: "How each Kind looks in this Library (defaults plus the Library's overrides in styles.json).",
  input: s.object({}),
  output: s.object({ kinds: s.record(s.anyObject()), problems: s.array(s.string()) }),
  annotations: READ_ONLY,
  async run(context) {
    context.library();
    const { resolved, overrides, problems } = context.host.styles();
    return {
      kinds: Object.fromEntries(
        Object.entries(resolved).map(([kind, style]) => [
          kind,
          { style, overridden: Object.keys(overrides[kind] ?? {}) },
        ]),
      ),
      problems,
    };
  },
});

const fields = s.object({
  fontSize: s.optional(s.string({ description: 'CSS length, e.g. "1.25rem".' })),
  color: s.optional(s.string({ description: '"base" (the usual text colour) or "accent".' })),
  fontWeight: s.optional(s.string()),
  fontStyle: s.optional(s.oneOfStrings(["normal", "italic", "oblique"])),
  textAlign: s.optional(s.oneOfStrings(["left", "center", "justify"])),
  htmlTag: s.optional(s.string({ description: 'HTML export tag; "" removes it.' })),
  dir: s.optional(s.string({ description: '"rtl", "ltr" or "" to inherit the Variant.' })),
  initialCap: s.optional(s.oneOfStrings(["true", "false"])),
  indicate: s.optional(s.oneOfStrings(["true", "false"])),
});

/** A style setting as Library settings name it (`KindStyle.tsx`). */
function settingName(field: string, value: string): string {
  const onOff = (label: string, on: boolean) => `${label} ${on ? "on" : "off"}`;
  switch (field) {
    case "fontSize":
      return `Size ${FONT_SIZE_OPTIONS.find((o) => o.value === value)?.label ?? (value || "default")}`;
    case "color":
      // As it will be stored: an old hex becomes one of the two.
      return `Color ${normalizeStyleColor(value) === "accent" ? "Accent" : "Default"}`;
    case "fontWeight":
      return onOff("Bold", isBoldWeight(value));
    case "fontStyle":
      return onOff("Italic", value === "italic");
    case "textAlign":
      return `Align ${value === "justify" ? "Justified" : value === "center" ? "Center" : "Left"}`;
    case "dir":
      return `Direction ${value === "rtl" ? "Right to left" : value === "ltr" ? "Left to right" : "Automatic"}`;
    case "htmlTag":
      return `HTML tag ${value || "div"}`;
    case "initialCap":
      return onOff("Colored first letter", value === "true");
    default:
      return onOff("Show dot", value === "true");
  }
}

const stylesEdit = defineTool({
  name: "styles_edit",
  title: "Change a Kind style",
  description:
    "Change fields of one Kind's style for the whole Library, or reset it to the default. Written at once; asks the user.",
  input: s.object({
    kind: s.string({ minLength: 1 }),
    set: s.optional(fields),
    reset: s.optional(s.boolean({ description: "Drop the Library's override of this Kind." })),
  }),
  output: s.object({ kind: s.string(), style: s.nullable(s.anyObject()) }),
  annotations: writes({ destructive: true, idempotent: true }),
  waits: true,
  async run(context, args) {
    context.library();
    if (!isValidKindId(args.kind)) throw new ToolError(`"${args.kind}" is not a Kind id`);
    if ((args.set === undefined) === (args.reset !== true)) throw new ToolError("Give either set or reset: true");
    const { resolved, overrides } = context.host.styles();
    const current = resolved[args.kind];
    if (!current) {
      throw new ToolError(`No Kind "${args.kind}" in the Library. Kinds: ${Object.keys(resolved).join(", ")}`);
    }
    if (args.reset && !overrides[args.kind]) return { kind: args.kind, style: current };
    if (args.set) {
      const checked = validateStyles({ [args.kind]: patchKindStyle(current, args.set as Partial<KindStyle>) });
      if (!checked.ok) throw new ToolError(checked.errors.map((e) => `${e.path} ${e.message}`).join("; "));
    }
    const changed = args.set
      ? Object.entries(args.set).map(([k, v]) => settingName(k, v as string)).join(", ")
      : "back to the default";
    await context.confirm({
      kind: "styles",
      title: `Change the style of ${kindDisplayLabel(args.kind)}?`,
      message: `An agent wants to change how “${kindDisplayLabel(args.kind)}” looks in the whole Library: ${changed}.`,
      confirmLabel: "Change",
    });
    const written = args.set
      ? await context.host.setStyle(args.kind, args.set as Partial<KindStyle>)
      : await context.host.resetStyle(args.kind);
    if (written.problem) throw new ToolError(written.problem);
    context.host.notify(`Agent changed the style of ${args.kind}`);
    return { kind: args.kind, style: context.host.styles().resolved[args.kind] ?? null };
  },
});

export const styleTools = [stylesRead, stylesEdit];
