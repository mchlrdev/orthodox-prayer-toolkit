/** App settings → About (AppSettingsModal.tsx): the version and where updates stand. */
import { Text, View } from "nsh";
import { Button } from "../ui/Button";
import { Spinner } from "../ui/Spinner";
import { checkForUpdates, updateAction, updateSnapshot, updateVersion } from "./app";
import { licenses, LicensesButton, LicensesPage } from "./Licences";
import { progressOf, statusDetail, statusText } from "./texts";
import { ProgressBar } from "./ProgressBar";

export function About() {
  return (
    <If when={licenses()} else={<Version />}>
      <LicensesPage />
    </If>
  );
}

function Version() {
  // As today: opening the pane looks for an update.
  queueMicrotask(() => checkForUpdates("settings"));
  const state = () => updateSnapshot().state;
  const checking = () => state().status === "checking";
  const progress = () => progressOf(state());
  return (
    <View class="gap-1.5">
      <Text testID="version" class="text-sm text-foreground">
        {`Version ${updateVersion()}`}
      </Text>
      <If when={statusText(state(), updateVersion())}>
        <View class="flex-row items-start gap-2">
          <If when={checking()}>
            <Spinner />
          </If>
          <Text testID="update-status" class={`min-w-0 flex-1 text-xs ${state().status === "error" ? "text-destructive" : "text-muted-foreground"}`}>
            {statusText(state(), updateVersion()) ?? ""}
          </Text>
        </View>
      </If>
      <If when={statusDetail(state())}>
        <Text class="text-xs text-muted-foreground">{statusDetail(state())}</Text>
      </If>
      <If when={progress()}>
        <ProgressBar fraction={progress()?.fraction ?? null} label={progress()?.label ?? ""} />
      </If>
      <If when={state().status !== "dev"}>
        <View class="mt-1 flex-row gap-3">
          <If when={state().status === "ready"}>
            <Button variant="filled" testID="about-restart" onPress={() => updateAction("restart")}>
              Restart now
            </Button>
          </If>
          <If when={state().status === "manual"}>
            <Button variant="filled" testID="about-download-page" onPress={() => updateAction("download-page")}>
              Open download page
            </Button>
          </If>
          <If when={state().status !== "ready"}>
            <Button
              variant="default"
              testID="about-check"
              disabled={checking() || state().status === "downloading"}
              onPress={() => checkForUpdates("settings")}
            >
              Check for updates
            </Button>
          </If>
        </View>
      </If>
      <View class="mt-2">
        <LicensesButton />
      </View>
    </View>
  );
}
