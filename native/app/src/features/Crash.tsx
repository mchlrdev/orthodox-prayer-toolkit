/**
 * "App crashed", as ErrorBoundary.tsx shows it: the message, the stack, Try
 * again. The dialogs live in the Shell, which is gone here: those a quit or a
 * close may ask are drawn by this page, so that both still work.
 */
import { Scroll, signal, Text, View } from "nsh";
import { Button } from "../ui/Button";
import { Toaster } from "../ui/Feedback";
import { storesStarted } from "../app/store";
import { UnsavedChanges } from "./dialogs/Leave";
import { AgentQuestion } from "../agent/AgentQuestion";
import { LeaveImportDialog } from "../import/LeaveImportDialog";

export function Crash(props: { error: unknown; reset: () => void }) {
  const message = () => (props.error instanceof Error ? props.error.message : String(props.error));
  const stack = () => (props.error instanceof Error ? (props.error.stack ?? "") : "");
  const details = signal(false);
  return (
    <Scroll class="flex-1" contentClass="p-8">
      {/* The buttons are as wide as their words. */}
      <View testID="crash" class="w-full max-w-[720px] items-start gap-4">
        <View role="alert" class="gap-1 self-stretch rounded-lg bg-brand-soft p-4">
          <Text class="text-sm font-bold text-brand">App crashed</Text>
          <Text class="text-sm text-foreground">{message()}</Text>
        </View>
        <If when={stack()}>
          <Button size="compact" variant="subtle" testID="crash-details" onPress={() => details.set(!details())}>
            {details() ? "Hide details" : "Show details"}
          </Button>
          <If when={details()}>
            <View class="self-stretch rounded-md bg-hover p-2.5">
              <Text class="font-mono text-xs text-foreground">{stack()}</Text>
            </View>
          </If>
        </If>
        <Button onPress={() => props.reset()}>Try again</Button>
      </View>
      {/* A crash before the app had started has no work to ask about. */}
      <If when={storesStarted()}>
        <LeaveImportDialog />
        <UnsavedChanges />
        <AgentQuestion />
        <Toaster />
      </If>
    </Scroll>
  );
}
