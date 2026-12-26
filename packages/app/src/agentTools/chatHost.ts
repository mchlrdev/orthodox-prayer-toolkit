/** The Chat pane's view of the Tool directory. */

import type { ChatHost } from "@orthodox-prayer-toolkit/import/builtInModel/chatHost";
import { callTool, type ToolHost } from "./toolDirectory";

export function chatHostOf(host: ToolHost): ChatHost {
  return {
    library: () => host.library(),
    readPrayer: (id) => host.readPrayer(id),
    importDraft: () => host.importDraft(),
    selectedPrayer: () => host.selectedPrayer(),
    selectedPath: () => host.selectedPath?.() ?? null,
    tool: (name, args) => callTool(host, name, args),
  };
}
