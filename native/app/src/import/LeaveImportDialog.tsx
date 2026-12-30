/** "Discard this import?": asked before anything that would drop an open draft. */
import { ConfirmDialog } from "../ui/Modal";
import { leaveImport, leaving, scanRunning, stayWithImport } from "./store";

export function LeaveImportDialog() {
  const message = () => {
    const to = leaving()?.to;
    if (to === "new-import") return "A new import replaces the open one and your changes to it.";
    if (to === "new-prayer") return "A new prayer drops the open import and your changes to it.";
    if (to === "library") return "The import belongs to this Library. Switching drops it and your changes to it.";
    if (to === "quit" && scanRunning()) return "Text recognition is still running. Its result will be lost.";
    if (to === "quit") return "Quitting drops the open import and your changes to it.";
    return "Opening another prayer drops the open import and your changes to it.";
  };
  return (
    <ConfirmDialog
      open={leaving() !== null}
      rank="guard"
      title="Discard this import?"
      message={message()}
      confirmLabel="Discard"
      onClose={stayWithImport}
      onConfirm={leaveImport}
    />
  );
}
