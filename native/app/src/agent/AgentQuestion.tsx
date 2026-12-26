/** The question before an agent writes something. */
import { cleanup, effect, signal, Text, untracked, View } from "nsh";
import type { Answer, Question } from "../../../../packages/agent/src";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { pendingQuestion, questionIsUrgent } from "./question";

/** A dialog that pops up under the pointer or the Return key must not say yes. */
const ARM_MS = 400;
/** Items shown before "Show more", and added by it. */
const PAGE = 5;

export function AgentQuestion() {
  const armed = signal(false);
  // Kept while the dialog fades out.
  const shown = signal<Question | null>(null);
  const count = signal(PAGE);
  const items = () => shown()?.items ?? [];
  effect(() => {
    const pending = pendingQuestion();
    if (!pending) return;
    untracked(() => {
      shown.set(pending.question);
      count.set(PAGE);
      armed.set(false);
    });
    const timer = setTimeout(() => armed.set(true), ARM_MS);
    cleanup(() => clearTimeout(timer));
  });
  const answer = (value: Answer) => untracked(() => pendingQuestion())?.answer(value);

  return (
    <Modal
      open={pendingQuestion() !== null}
      rank={questionIsUrgent() ? "guard" : "waits"}
      title={shown()?.title ?? ""}
      size="md"
      footerGap="xs"
      onClose={() => answer("no")}
      footer={
        <>
          <If when={shown()?.allowAlways}>
            <Button variant="subtle" testID="agent-always" disabled={!armed()} onPress={() => answer("always")}>
              Allow until the app closes
            </Button>
          </If>
          <View class="flex-1" />
          <Button testID="agent-decline" onPress={() => answer("no")}>
            Decline
          </Button>
          <Button variant={shown()?.kind === "delete" ? "accent" : "filled"} testID="agent-allow" disabled={!armed()} onPress={() => answer("yes")}>
            {shown()?.confirmLabel ?? "Allow"}
          </Button>
        </>
      }
    >
      <View testID="agent-question" class="gap-2.5">
        <Text class="text-sm text-popover-foreground">{shown()?.message ?? ""}</Text>
        <If when={shown()?.items}>
          <View class="rounded-lg border border-border">
            <Each of={items().slice(0, count())}>
              {(item) => (
                <View class="flex-row items-center justify-between gap-3 px-3 py-1.5">
                  <Text class="min-w-0 flex-1 text-sm text-foreground">{item().label}</Text>
                  <Text class="text-xs text-muted-foreground">{item().detail ?? ""}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>
        <If when={items().length > count()}>
          <Button size="compact" variant="subtle" testID="agent-more" onPress={() => count.set(count() + PAGE)}>
            Show more
          </Button>
        </If>
      </View>
    </Modal>
  );
}
