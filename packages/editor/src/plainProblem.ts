/**
 * A validator's message in words: where it is and what is wrong there. Every
 * problem the app shows goes through here, so no schema or parser wording does.
 */
import { resolveSpeakerLabel, type Prayer } from "@orthodox-prayer-toolkit/core";
import { variantName } from "./languageName";

export type Problem = { path: string; message: string };

export type ProblemContext = {
  /** The Prayer the path points into: languages and speakers get their names. */
  prayer?: Prayer;
  /** The Kind templates, for paths into their file. */
  templates?: readonly { label?: string }[];
};

const PARTS: Record<string, string> = {
  variants: "Language",
  structure: "Block",
  translations: "Translation",
  kinds: "Kind",
  templates: "Template",
  hints: "Hint",
  examples: "Correction",
};

const nameOf = (lang: string, variant: string, context: ProblemContext): string =>
  variantName({ lang, variant }, context.prayer?.variants);

/** "/structure/3/translations/0" → "Block 4, German". */
function place(path: string, context: ProblemContext): string {
  const { prayer, templates } = context;
  const parts = path.split("/").filter(Boolean);
  const out: string[] = [];
  parts.forEach((part, i) => {
    const what = PARTS[part];
    const next = parts[i + 1];
    if (!what || next === undefined || !/^\d+$/.test(next)) return;
    const index = Number(next);
    const variant =
      part === "variants"
        ? prayer?.variants?.[index]
        : part === "translations"
          ? prayer?.structure?.[Number(parts[i - 1])]?.translations?.[index]
          : undefined;
    const label = part === "templates" ? templates?.[index]?.label : undefined;
    out.push(variant?.lang ? nameOf(variant.lang, variant.variant, context) : label ? `“${label}”` : `${what} ${index + 1}`);
  });
  return out.join(", ");
}

const MISSING: Record<string, string> = {
  variants: "This prayer has no languages.",
  structure: "This prayer has no text.",
};

/** What is wrong, for the messages that stand on their own. */
function sentence(error: Problem, context: ProblemContext): string | null {
  const { message, path } = error;
  let m: RegExpExecArray | null;
  if (/invalid json|not valid json/i.test(message)) return "The file is incomplete or has a typing error.";
  if ((m = /^\/variants\/(\d+)\/title$/.exec(path)) && /title is empty|fewer than 1/i.test(message)) {
    const v = context.prayer?.variants[Number(m[1])];
    return v ? `The ${nameOf(v.lang, v.variant, context)} title is empty.` : "A title is empty.";
  }
  if (/requires a newer app/i.test(message)) return "A newer version of the app saved this prayer.";
  if ((m = /^Preset kind "(.*)" must not be listed/.exec(message))) return `“${m[1]}” is built in and cannot be added.`;
  if ((m = /^Duplicate kind "(.*)"$/.exec(message))) return `The kind “${m[1]}” is listed twice.`;
  if ((m = /^Duplicate template id "(.*)"$/.exec(message))) return `The template “${m[1]}” is listed twice.`;
  if (/^Duplicate block id/.test(message)) return "Two blocks have the same ID.";
  if ((m = /^Kind "(.*)" is not declared/.exec(message))) return `The kind “${m[1]}” is not set up in this prayer.`;
  if ((m = /^Kind "(.*)" does not take a speaker/.exec(message))) return `The kind “${m[1]}” takes no speaker.`;
  if ((m = /^Duplicate translation for lang="(.*)" variant="(.*)"$/.exec(message))) return `${nameOf(m[1]!, m[2]!, context)} appears twice.`;
  if ((m = /^Duplicate variant lang="(.*)" variant="(.*)"$/.exec(message))) return `${nameOf(m[1]!, m[2]!, context)} is listed twice.`;
  if (/either text or lines/.test(message)) return "The text is stored twice, as one piece and as lines.";
  if ((m = /^Speaker “(.*)” has no name in (.*) \/ (.*)$/.exec(message))) {
    const id = /\/speakers\/([^/]+)$/.exec(path)?.[1];
    const first = context.prayer?.variants[0];
    const speaker = id && first ? resolveSpeakerLabel(context.prayer!, first, id, "name") : m[1]!;
    return `No name for ${speaker} in ${nameOf(m[2]!, m[3]!, context)}.`;
  }
  if (message === "Invalid inline content") return "Some formatting cannot be read.";
  if (message === "Inline runs must not be empty") return "A piece of formatting has no text.";
  if (message === "invalid kind name") return `“${path.slice(1)}” cannot be used as a kind name.`;
  if (/allowlisted HTML tag/.test(message)) return "This HTML tag cannot be used.";
  // Wrapper attributes of the HTML export.
  if ((m = /^unexpected token "(.*)"$/.exec(message))) return `“${m[1]}” cannot be read.`;
  if ((m = /^invalid attribute name "(.*)"$/.exec(message))) return `“${m[1]}” is not an attribute name.`;
  if ((m = /^(?:event handler )?attribute "(.*)" is not allowed$/.exec(message))) return `“${m[1]}” is not allowed.`;
  // A sentence of the app's own, said already.
  if (/^[A-Z].*\.$/.test(message) && !/required property|^Unexpected property/i.test(message)) return message;
  return null;
}

export function plainProblem(error: Problem, context: ProblemContext = {}): string {
  const own = sentence(error, context);
  const at = place(error.path, context);
  // Not where the sentence names the place itself.
  if (own) return at && !own.includes(at) && !own.startsWith("No name") ? `${at}: ${own}` : own;
  const missing = /^Missing required property ['"](.*)['"]$|required property ['"]([^'"]+)['"]/.exec(error.message);
  if (missing) {
    const field = (missing[1] ?? missing[2])!;
    const whole = !at && MISSING[field];
    if (whole) return whole;
    return at ? `${at}: “${field}” is missing.` : `“${field}” is missing.`;
  }
  const unknown = /^(?:Unexpected property "(.*)"|unknown style field)$/.exec(error.message);
  const field = unknown?.[1] ?? error.path.split("/").filter(Boolean).pop();
  const named = field && !/^\d+$/.test(field) && !PARTS[field] ? `“${field}”` : null;
  const what = unknown ? "is not a known field" : "cannot be read";
  const text = named ? `${named} ${what}.` : "This entry cannot be read.";
  return at ? `${at}: ${text}` : text;
}
