/** App settings: download, keep and delete the Built-in model (BuiltInModelSection.tsx). */
import { cleanup, Text, View } from "nsh";
import { useBuiltInModel, useModelDevice } from "@orthodox-prayer-toolkit/import/builtInModel/useBuiltInModel";
import {
  formatGb,
  modelDeviceLine,
  modelOtherGpusLine,
  modelStatusLine,
} from "@orthodox-prayer-toolkit/import/builtInModel/modelStatusText";
import { getImportApi } from "@orthodox-prayer-toolkit/import/host";
import { createHookStore } from "../../platform/react";
import { Button } from "../../ui/Button";
import { ConfirmButton } from "../../ui/ConfirmButton";
import { Tip } from "../../ui/Tip";
import { Progress } from "../../import/ChatPane";

export function BuiltInModel() {
  // Mounted only while its pane shows: the status is followed only then.
  const store = createHookStore(() => {
    const status = useBuiltInModel(true);
    const device = useModelDevice(status?.state === "installed");
    return { status, device };
  });
  cleanup(() => store.dispose());
  const status = () => store.value().status;
  const device = () => (status()?.state === "installed" ? store.value().device : null);
  const api = () => getImportApi();
  const there = () => status()?.state === "installed" || status()?.state === "stand-in";
  const line = () => (status() ? modelStatusLine(status()!) : "");
  /** Where it runs: in the tooltip of the state. */
  const where = () => {
    const d = device();
    return d ? [modelDeviceLine(d), modelOtherGpusLine(d)].filter(Boolean).join(". ") : "";
  };
  const download = () =>
    status()?.state === "paused"
      ? "Resume"
      : status()?.state === "error"
        ? "Try again"
        : status()?.local
          ? "Copy from this Mac"
          : "Download";

  return (
    <View class="gap-2">
      <Text class="text-sm font-semibold text-foreground">Built-in model</Text>
      <If when={there()}>
        <View class="flex-row items-center gap-2">
          <View class="min-w-0 flex-1 flex-row">
            <View tooltip={where() ? <Tip>{where()}</Tip> : undefined}>
              <Text testID="model-status" class="text-xs text-foreground">{line()}</Text>
            </View>
          </View>
          <If when={status()?.state === "installed"}>
            <ConfirmButton
              testID="delete-model"
              label={`Delete ${status()?.model.name ?? "model"}`}
              size="compact"
              confirm={`Delete ${formatGb(status()?.model.size ?? 0)}`}
              onConfirm={() => void api().removeModel()}
            >
              Delete
            </ConfirmButton>
          </If>
        </View>
      </If>
      <If when={status() && !there()}>
        <View class="gap-2">
          <View class="flex-row items-center gap-2.5">
            <View class="min-w-0 flex-1 gap-0.5">
              <Text class="text-sm font-medium leading-4 text-foreground">{status()?.model.name ?? ""}</Text>
              <Text testID="model-status" class={`text-xs ${status()?.state === "error" ? "text-destructive" : "text-muted-foreground"}`}>
                {line()}
              </Text>
            </View>
            <If when={status()?.state !== "verifying"}>
              <If
                when={status()?.state === "downloading"}
                else={
                  <Button size="xs" testID="download-model" onPress={() => void api().downloadModel()}>
                    {download()}
                  </Button>
                }
              >
                <Button size="xs" onPress={() => void api().cancelModelDownload()}>
                  Pause
                </Button>
              </If>
            </If>
          </View>
          <If when={(status()?.received ?? 0) > 0 && status()?.state !== "absent"}>
            <Progress value={status() ? Math.min(1, status()!.received / status()!.model.size) : 0} />
          </If>
          <If when={status()?.state === "paused" || (status()?.state === "error" && (status()?.received ?? 0) > 0)}>
            <View class="flex-row">
              <ConfirmButton
                size="compact"
                confirm={`Discard ${formatGb(status()?.received ?? 0)}`}
                onConfirm={() => void api().removeModel()}
              >
                Discard partial download
              </ConfirmButton>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
