/** Text, pasted or dropped HTML, or a web address → Source, laid out by this app's browser. */

import { readImportInput as read, type ImportInput, type ReadInputResult } from "@orthodox-prayer-toolkit/import/importDraft/readInput";
import type { FetchedSource } from "@orthodox-prayer-toolkit/import/host";
import { readHtml } from "./readHtml";

export { inputUrl, type ImportInput, type ReadInputResult } from "@orthodox-prayer-toolkit/import/importDraft/readInput";

export function readImportInput(
  input: ImportInput,
  fetchSource: (url: string) => Promise<FetchedSource>,
  /** Source id (`s2` … when the draft already has a Source). */
  options: { id?: string } = {},
): Promise<ReadInputResult> {
  return read(input, { readHtml, fetchSource }, options);
}
