/**
 * The app plus keys for what a test cannot time (recovery-cases.test.tsx): hold
 * the reads of the open Library, restore, open another Library, let them go.
 */
import "../App";
import { keymap } from "nsh";
import { session } from "../src/app/store";
import { api } from "../src/platform/api";
import { restore, undecided } from "../src/recovery";
import { toast } from "../src/ui/Feedback";

let held: string | undefined;
let release = (): void => {};
const gate = new Promise<void>((resolve) => (release = resolve));
const read = api.readText;
api.readText = async (root: string, path: string) => {
  if (root === held) {
    toast({ color: "dark", title: "Held", message: "A read waits." });
    await gate;
  }
  return read(root, path);
};

keymap.bind("mod+shift+6", () => void (held = session().library?.root));
keymap.bind("mod+shift+7", () => void restore(new Set(undecided().map((row) => row.key))));
keymap.bind("mod+shift+8", () => void session().openFolder());
keymap.bind("mod+shift+9", () => {
  held = undefined;
  release();
});
