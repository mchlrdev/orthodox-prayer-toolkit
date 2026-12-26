/** No Library open yet (LibraryWelcome.tsx). */
import { Scroll, signal, Text, View } from "nsh";
import { recentLibraryLabel } from "@orthodox-prayer-toolkit/editor/recentLibraries";
import { Button, IconButton } from "../ui/Button";
import { createGlide, GlideFill } from "../ui/GlideHover";
import { PRESS } from "../ui/motion";
import { pick, session } from "../app/store";
import { librarySettings, newLibrary } from "../app/ui";
import { openLibrary } from "../app/commands";
import { Pressable } from "../ui/Pressable";

export function Welcome() {
  const glide = createGlide();
  const recent = pick((s) => s.recentLibraries);
  const busy = pick((s) => s.busy);

  const openRecent = (path: string) =>
    void session()
      .openRecentLibrary(path)
      .then((cleared) => {
        if (cleared) librarySettings.set(false);
      });

  return (
    <Scroll class="flex-1" contentClass="min-h-full items-center justify-center px-6 py-8">
      <View testID="welcome" class="w-full max-w-[440px] items-start">
        <Text role="header" class="text-[22px] font-semibold leading-7 tracking-tight text-foreground">
          Open a library
        </Text>
        <View class="mt-4 w-full flex-row gap-2.5">
          <Button variant="filled" icon="folder-open" disabled={busy()} onPress={openLibrary}>
            Open library…
          </Button>
          <Button icon="folder-plus" class="dark:bg-card" disabled={busy()} onPress={() => newLibrary.set(true)}>
            New library…
          </Button>
        </View>

        <If when={recent().length > 0}>
          <View accessibilityLabel="Recent libraries" class="mt-8 w-full gap-1">
            <Each of={recent()} key={(e) => e.path}>
              {(entry) => {
                const pressed = signal(false);
                return (
                  <View
                    class={`w-full flex-row items-center gap-0.5 rounded-lg border border-transparent ${pressed() ? "scale-[0.985]" : ""}`}
                    style={PRESS}
                    hitSlop={{ bottom: 4 }}
                    {...glide.row(() => entry().path)}
                  >
                    <GlideFill glide={glide} id={entry().path} class="-inset-px rounded-lg border border-border bg-hover" />
                    <Pressable
                      onPressDown={() => pressed.set(true)}
                      onPressUp={() => pressed.set(false)}
                      accessibilityLabel={`${recentLibraryLabel(entry().path)}, ${entry().path}`}
                      disabled={busy()}
                      onPress={() => openRecent(entry().path)}
                      class="min-w-0 flex-1 items-start gap-0.5 rounded-lg py-2.5 pl-3 pr-2"
                    >
                      <Text class="text-sm font-semibold text-foreground">{recentLibraryLabel(entry().path)}</Text>
                      <Text class="line-clamp-1 text-xs text-muted-foreground">{entry().path}</Text>
                    </Pressable>
                    <IconButton
                      icon="x"
                      label={`Remove ${recentLibraryLabel(entry().path)} from recent`}
                      tip="Remove from recent"
                      iconSize={14}
                      class="mr-1.5"
                      onPress={() => session().removeRecentLibrary(entry().path)}
                    />
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>
    </Scroll>
  );
}
