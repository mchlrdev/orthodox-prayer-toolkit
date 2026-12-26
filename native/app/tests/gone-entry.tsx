/**
 * The app plus two keys (library-folder.test.tsx): every way the host writes into
 * the Library at once, and an edit of the open Prayer.
 */
import "../App";
import { keymap } from "nsh";
import { api } from "../src/platform/api";
import { session } from "../src/app/store";

keymap.bind("mod+shift+7", () => {
  const root = session().library!.root;
  const layout = "ostergebete.layout.json";
  // Who writes: a new Prayer and an import's save (createText, also into a folder),
  // Save and migration (replaceText), the layout (replace, trash, delete), rename,
  // the manifest, kind styles, templates and the Library memory.
  const writes: Record<string, () => Promise<unknown>> = {
    createText: () => api.createText(root, "new.json", "{}"),
    createInFolder: () => api.createText(root, "sub/new.json", "{}"),
    replaceText: () => api.replaceText(root, "ostergebete.json", "{}", "{}"),
    replaceNew: () => api.replaceText(root, layout, null, "{}"),
    writeText: () => api.writeText(root, "manifest.json", "{}"),
    styles: () => api.replaceText(root, ".orthodox-prayer-toolkit/styles.json", null, "{}"),
    templates: () => api.replaceText(root, ".orthodox-prayer-toolkit/templates.json", "{}", "{}"),
    memory: () => api.replaceText(root, ".orthodox-prayer-toolkit/memory.json", null, "{}"),
    renameFile: () => api.renameFile(root, "ostergebete.json", "sub/moved.json"),
    deleteFile: () => api.deleteFile(root, layout),
    deleteText: () => api.deleteText(root, layout, "{}"),
    trashText: () => api.trashText!(root, layout, "{}"),
    list: () => api.listJsonFiles(root),
  };
  void Promise.all(
    Object.entries(writes).map(async ([name, write]) => [name, await write().then(() => "done", (error: Error) => error.message)]),
  ).then((said) => localStorage.setItem("writes", JSON.stringify(said)));
});

keymap.bind("mod+shift+8", () => {
  session().updateDraft({ ...session().draft!, description: "typed while it was away" });
});
