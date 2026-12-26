/** A file that cannot be opened (InvalidPrayerScreen.tsx): what is wrong, and the way on. */
import { Scroll, signal, Text, View } from "nsh";
import { Button } from "../ui/Button";
import { pick, session } from "../app/store";
import { checkForUpdates } from "../updates/app";
import { plainProblem } from "@orthodox-prayer-toolkit/editor/plainProblem";
import { ShowFile } from "./ShowFile";

export function InvalidScreen() {
  const path = pick((s) => s.selectedPath ?? "");
  const errors = pick((s) => s.draftErrors);
  const details = signal(false);
  // The name without its ending: what the list shows.
  const fileName = () => (path().split("/").pop() ?? path()).replace(/\.json$/i, "");
  // Core's stable code for a formatVersion above what this app reads.
  const newer = () => errors().some((e) => e.code === "format-version-newer");
  // Each problem once; the first is the sentence on the screen.
  const problems = () => [...new Set(errors().map((e) => plainProblem(e)))];
  const more = () => (newer() ? [] : problems().slice(1));

  return (
    <View testID="invalid-prayer" class="flex-1 items-center justify-center">
      <View class="max-w-[460px] items-center gap-3 p-6">
        <Text class="line-clamp-1 text-center text-lg font-semibold text-foreground">{fileName()}</Text>
        <Text testID="invalid-problem" class="text-center text-sm text-muted-foreground">
          {newer() ? "A newer version of the app saved this prayer." : (problems()[0] ?? "This file cannot be read.")}
        </Text>
        <View class="flex-row gap-2">
          <If when={newer()}>
            <Button size="xs" variant="filled" testID="check-updates" onPress={() => checkForUpdates("menu")}>
              Check for updates
            </Button>
          </If>
          <ShowFile size="xs" path={path()} />
          <Button size="xs" testID="retry-file" onPress={() => void session().reloadFromDisk(path())}>
            Try again
          </Button>
        </View>
        <If when={more().length > 0}>
          <Button size="compact" variant="subtle" testID="invalid-details" onPress={() => details.set(!details())}>
            {details() ? "Hide details" : "Show details"}
          </Button>
          <If when={details()}>
            <Scroll class="max-h-60" contentClass="gap-1">
              <Each of={more()}>{(problem) => <Text class="text-xs text-foreground">{problem()}</Text>}</Each>
            </Scroll>
          </If>
        </If>
      </View>
    </View>
  );
}
