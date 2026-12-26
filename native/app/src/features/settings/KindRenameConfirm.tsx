/** A Kind rename that writes several files asks here, under the name, and on its button. */
import { cleanup, Text, View } from "nsh";
import { kindRenameConfirmMessage } from "@orthodox-prayer-toolkit/editor/session";
import { Button } from "../../ui/Button";
import { pick, session } from "../../app/store";

export function KindRenameConfirm(props: { onRenamed: () => void; onCancel: () => void }) {
  const pending = pick((s) => s.pendingKindRename);
  const busy = pick((s) => s.kindRenameBusy || s.busy);
  // Closed with the question open: nothing is renamed.
  cleanup(() => queueMicrotask(() => session().cancelKindRename()));
  const prayers = () => pending()?.affectedPaths.length ?? 0;
  return (
    <If when={pending()}>
      <View testID="rename-kind" class="gap-2 rounded-lg bg-hover p-2.5">
        <Text class="text-xs text-foreground">{kindRenameConfirmMessage(pending()!)}</Text>
        <View class="flex-row gap-2">
          <Button
            size="xs"
            variant="filled"
            testID="confirm-rename"
            loading={busy()}
            onPress={() => void session().confirmKindRename().then((done) => (done ? props.onRenamed() : props.onCancel()))}
          >
            {prayers() === 1 ? "Rename in 1 prayer" : `Rename in ${prayers()} prayers`}
          </Button>
          <Button
            size="xs"
            disabled={busy()}
            onPress={() => {
              session().cancelKindRename();
              props.onCancel();
            }}
          >
            Cancel
          </Button>
        </View>
      </View>
    </If>
  );
}
