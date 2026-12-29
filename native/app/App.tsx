import "./src/platform/install";
import { colorScheme, ErrorBoundary, mount, setColorScheme, signal, View } from "nsh";
import { Window } from "nsh/desktop";
import { hydrateLocalStorage } from "./src/platform/localStorage";
import { takeOverOldSettings } from "./src/platform/takeover";
import { Crash } from "./src/features/Crash";
import { Shell } from "./src/features/Shell";
import { startStores } from "./src/app/store";
import { startPrintStore } from "./src/print/state";
import { startRecovery } from "./src/recovery";
import { startImportStore } from "./src/import/store";
import { startAgentAccess } from "./src/agent/access";
import { startUpdates } from "./src/updates/app";
import { installMenu } from "./src/app/menu";
import { isMac } from "./src/platform/shortcut";
import { MAIN_WINDOW, watchLifecycle, watchQuitAnswer, windowOpen } from "./src/app/lifecycle";
import { closing } from "./src/platform/api";
import { windowShim } from "./src/platform/globals";
import { appearance } from "./src/app/ui";
import config from "./nsh.json";
import { modalCount } from "./src/ui/Modal";

const ready = signal(false);

// nsh blurs in linear light, where bright text on dark comes out brighter than
// the browser's blur of it: fade the content toward the background there.
const fade = () => (modalCount() > 0 && colorScheme() === "dark" ? 0.6 : 1);

function App() {
  return (
    // As Mantine draws on macOS: grayscale glyphs, lighter than the platform default.
    <View class="flex-1 bg-background antialiased">
      <If when={ready()}>
        <ErrorBoundary fallback={(error, reset) => <Crash error={error} reset={reset} />}>
          {/* Mantine's blurred backdrop: nsh's `backdrop-blur` turns it flat grey on macOS. */}
          <View class="flex-1" style={{ filter: modalCount() > 0 ? "blur(8px)" : "none", opacity: fade() }}>
            <Shell />
          </View>
        </ErrorBoundary>
      </If>
    </View>
  );
}

/** The app outlives its window: closing it leaves this running (lifecycle.ts). */
function Root() {
  watchLifecycle();
  return (
    <Window
      id={MAIN_WINDOW}
      // Where and how large Electron's new window opens. A reopened window takes
      // nothing from nsh.json's `window`, so the same is said here.
      title={config.window.title}
      defaultSize={config.window.defaultSize}
      minSize={config.window.minSize}
      defaultPosition="center"
      open={windowOpen()}
      onOpenChange={({ open }) => windowOpen.set(open)}
      closeOnPress={false}
      onClosePress={() => closing.pressClose()}
      // The session reads the Library again here when it cannot watch it.
      onFocusChange={({ focused }) => focused && windowShim.dispatchEvent(new Event("focus"))}
    >
      <App />
    </Window>
  );
}

mount(Root);

void hydrateLocalStorage()
  .catch((error: unknown) => console.error("Could not load the settings", error))
  .then(takeOverOldSettings)
  .then((takenOver) => {
    setColorScheme(appearance().colorScheme);
    startStores();
    startImportStore();
    startPrintStore();
    startRecovery();
    watchQuitAnswer();
    if (isMac) installMenu();
    startAgentAccess();
    ready.set(true);
    startUpdates();
    takenOver?.();
  });
