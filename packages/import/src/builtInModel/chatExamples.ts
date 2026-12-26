/** The sentences the chat shows as examples; each one is run by tests/chatExamples.test.ts. */
export const CHAT_EXAMPLES: Record<"import" | "prayer" | "library", string> = {
  import: "For example: “2 and 10 don’t belong” or “#5 is a note”.",
  prayer: "For example: “Give the doxology the speaker Priest”.",
  library: "For example: “In every prayer, ‘Amen’ is said by the people”.",
};

/** The sentences of one of them, as a user would type them. */
export const exampleSentences = (view: keyof typeof CHAT_EXAMPLES): string[] =>
  [...CHAT_EXAMPLES[view].matchAll(/“([^“”]+)”/g)].map((m) => m[1]!);
