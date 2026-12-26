/**
 * App.tsx with a key that puts the crash page in the Shell's place, as its error
 * boundary does, and ones that edit the open Prayer (library-items.test.tsx, print-typing.test.tsx).
 */
import "../src/platform/install";
import { keymap, mount, setColorScheme, signal, View } from "nsh";
import { Window } from "nsh/desktop";
import { hydrateLocalStorage } from "../src/platform/localStorage";
import { Crash } from "../src/features/Crash";
import { Shell } from "../src/features/Shell";
import { session, startStores } from "../src/app/store";
import { startPrintStore } from "../src/print/state";
import { startImportStore } from "../src/import/store";
import { MAIN_WINDOW, watchLifecycle, watchQuitAnswer, windowOpen } from "../src/app/lifecycle";
import { closing } from "../src/platform/api";
import { appearance } from "../src/app/ui";

const ready = signal(false);
const crashed = signal(false);

keymap.bind("mod+shift+7", () => session().updateDraft({ ...session().draft!, description: "before the crash" }));
// As an agent's tool does it (`agent/host.ts`).
keymap.bind("mod+shift+6", () => {
  void session().editPrayersAt([{ path: session().selectedPath!, edit: (p) => ({ ...p, description: "by an agent" }) }]);
});
// A change far down the second Block: its last line.
keymap.bind("mod+shift+5", () => {
  void session().editPrayersAt([
    {
      path: session().selectedPath!,
      edit: (p) => {
        const next = structuredClone(p);
        const lines = (next.structure[1]!.translations.find((t) => t.lang === "de") as { lines: string[] }).lines;
        lines[lines.length - 1] = "Ende";
        return next;
      },
    },
  ]);
});
keymap.bind("mod+shift+8", () => crashed.set(true));

mount(() => {
  watchLifecycle();
  return (
    <Window id={MAIN_WINDOW} open={windowOpen()} closeOnPress={false} onClosePress={() => closing.pressClose()}>
      <View class="flex-1 bg-background">
        <If when={ready()}>
          <If when={crashed()} else={<Shell />}>
            <Crash error={new Error("kaputt")} reset={() => crashed.set(false)} />
          </If>
        </If>
      </View>
    </Window>
  );
});

void hydrateLocalStorage().then(() => {
  setColorScheme(appearance().colorScheme);
  startStores();
  startImportStore();
  startPrintStore();
  watchQuitAnswer();
  ready.set(true);
});
