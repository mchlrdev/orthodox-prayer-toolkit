/** Guides and skills offered as MCP resources and a prompt. */
import type { AgentHost, DocumentName } from "./host";

export const RESOURCES: {
  uri: string;
  name: DocumentName;
  title: string;
  description: string;
  mimeType: string;
}[] = [
  {
    uri: "toolkit://skill/orthodox-prayer-toolkit",
    name: "toolkit-skill",
    title: "Skill: work in Orthodox Prayer Toolkit",
    description: "How to read, edit and save in the running app.",
    mimeType: "text/markdown",
  },
  {
    uri: "toolkit://skill/encode-prayer",
    name: "encode-prayer",
    title: "Skill: encode a prayer",
    description: "How to turn a source into Prayer JSON.",
    mimeType: "text/markdown",
  },
  {
    uri: "toolkit://guide/prayer-format",
    name: "prayer-format",
    title: "Prayer format",
    description: "The Prayer JSON format.",
    mimeType: "text/markdown",
  },
  {
    uri: "toolkit://guide/prayer-schema.json",
    name: "prayer-schema",
    title: "Prayer JSON Schema",
    description: "The schema every Prayer must satisfy.",
    mimeType: "application/schema+json",
  },
  {
    uri: "toolkit://guide/glossary",
    name: "glossary",
    title: "Glossary",
    description: "Library, Block, Kind, Variant and the other terms.",
    mimeType: "text/markdown",
  },
];

export const PROMPTS = [
  {
    name: "encode_prayer",
    title: "Encode a prayer",
    description: "Turn a source (text, web page, scan) into a Prayer in the open Library.",
    arguments: [{ name: "source", description: "The text to encode, or where to find it.", required: false }],
  },
];

export function encodePrompt(host: AgentHost, source: string | undefined) {
  const text = [
    "Encode a source into a Prayer of the Library open in Orthodox Prayer Toolkit, following the skill below.",
    "Read the Library's conventions first (library_list), check your JSON with prayer_validate, then add it with prayer_create.",
    "",
    host.document("encode-prayer"),
    "",
    source ? `Source:\n${source}` : "Ask the user for the source.",
  ].join("\n");
  return { description: PROMPTS[0]!.description, messages: [{ role: "user", content: { type: "text", text } }] };
}
