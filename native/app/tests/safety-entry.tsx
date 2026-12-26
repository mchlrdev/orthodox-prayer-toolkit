/**
 * The app plus keys that act as an agent does (safety.test.tsx): the same host
 * calls the tools make, without a server.
 */
import "../App";
import { keymap } from "nsh";
import { createHost } from "../src/agent/host";
import { session } from "../src/app/store";
import { imports } from "../src/import/store";

const host = createHost();

keymap.bind("mod+shift+7", () => {
  void host.edit([{ id: "ostergebete", apply: (p) => ({ ...p, description: "from the agent" }) }]);
});
keymap.bind("mod+shift+8", () => {
  void host.ask({ kind: "delete", title: "Delete this prayer?", message: "An agent asks.", confirmLabel: "Delete", allowAlways: false });
});
// Another Library, whatever is on screen.
keymap.bind("mod+shift+5", () => void session().openFolder());
// What an agent is told about a Prayer.
keymap.bind("mod+shift+6", () => {
  void host.load("ostergebete").then((loaded) => {
    const listed = host.library()?.prayers.find((p) => p.id === "ostergebete");
    localStorage.setItem("agent-unsaved", JSON.stringify([loaded && "unsaved" in loaded && loaded.unsaved, listed?.unsaved]));
  });
});
// An agent starts a new import over an open one; the user writes in it while the source is read.
keymap.bind("mod+shift+4", () => {
  const source = { from: { html: "<p>Vom Agenten.</p>" }, lang: "de", variant: "standard", add: false };
  if (!imports().draft.currentDraft()) return void host.importSource(source);
  const done = host.importSource(source);
  setTimeout(() => imports().draft.apply([{ op: "setVariantMeta", variant: "v1", patch: { title: "Meine Arbeit" } }]), 0);
  void done.then((written) => localStorage.setItem("agent-import", written.problem ?? "replaced"));
});
// The agent's "undo": what it is told when it cannot is kept for the test.
keymap.bind("mod+shift+9", () => {
  void host.step("ostergebete", "undo").then(
    () => localStorage.setItem("agent-undo", "done"),
    (error: Error) => localStorage.setItem("agent-undo", error.message),
  );
});
