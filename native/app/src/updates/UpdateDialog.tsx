/** The one update notice: a check's answer, "Restart now / Later", or a failed install. */
import { computed, Text, View } from "nsh";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { updateAction, updateSnapshot, updateVersion } from "./app";
import { noticeFor, noticeProgress } from "./texts";
import { ProgressBar } from "./ProgressBar";

export function UpdateDialog() {
  const notice = computed(() => noticeFor(updateSnapshot(), updateVersion()));
  const progress = () => noticeProgress(updateSnapshot());
  const close = () => {
    const buttons = notice()?.buttons;
    if (buttons) updateAction(buttons.some((b) => b.action === "later") ? "later" : "close");
  };
  return (
    <Modal
      open={notice() !== null}
      rank={updateSnapshot().asked ? "user" : "waits"}
      title={notice()?.title ?? ""}
      size="sm"
      footerGap="xs"
      footerFlush
      onClose={close}
      footer={
        <Each of={notice()?.buttons ?? []} key={(b) => b.action}>
          {(button, index) => (
            <Button
              variant={index() === (notice()?.buttons.length ?? 0) - 1 ? "filled" : "default"}
              testID={`update-${button().action}`}
              onPress={() => updateAction(button().action)}
            >
              {button().label}
            </Button>
          )}
        </Each>
      }
    >
      <View testID="update-notice" class="gap-2">
        <Text class="text-sm text-popover-foreground">{notice()?.message ?? ""}</Text>
        <If when={notice()?.detail}>
          <Text class="text-sm text-muted-foreground">{notice()?.detail}</Text>
        </If>
        <If when={progress()}>
          <ProgressBar fraction={progress()?.fraction ?? null} label={progress()?.label ?? ""} />
        </If>
      </View>
    </Modal>
  );
}
