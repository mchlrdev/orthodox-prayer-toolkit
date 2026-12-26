/** App settings → Agent access. */
import { Clipboard, signal, Text, View } from "nsh";
import type { CallRecord } from "../../../../packages/agent/src";
import { AccordionItem } from "../ui/Accordion";
import { Button } from "../ui/Button";
import { Switch } from "../ui/Choice";
import { ConfirmButton } from "../ui/ConfirmButton";
import { Alert, toast } from "../ui/Feedback";
import { accessState, agentPrefs, newKey, recentCalls, setAgentAccess, useAnotherPort } from "./access";
import { claudeCommand, clientJson, endpoint, SERVER_NAME } from "./clientConfig";
import { saveSkills } from "./skillFiles";

const heading = "text-sm font-semibold text-foreground";

const OUTCOME: Record<CallRecord["outcome"], string> = {
  ok: "done",
  error: "failed",
  declined: "declined",
  waiting: "waiting for you",
};

function copy(text: string, what: string): void {
  void Clipboard.writeText(text).then((result) =>
    toast(
      result === "failed"
        ? { color: "accent", title: "Could not copy", message: what }
        : { color: "dark", title: "Copied", message: what },
    ),
  );
}

function replaceKey(): void {
  newKey();
  toast({ color: "dark", title: "New key", message: `Connect agents again. In Claude Code, first: claude mcp remove ${SERVER_NAME}`, autoClose: 10_000 });
}

/** The connection (while the app listens) and the skill that teaches it. */
function Setup(props: { port: number | null }) {
  const key = () => agentPrefs().key;
  const open = signal(false);
  return (
    <AccordionItem
      name="Set up an agent"
      testID="agent-setup"
      open={open()}
      onToggle={() => open.set(!open())}
      header={<Text class={heading}>Set up an agent</Text>}
    >
      <View class="gap-2">
        <If when={props.port !== null}>
          <Text testID="agent-address" class="font-mono text-xs text-muted-foreground">
            {props.port !== null ? endpoint(props.port) : ""}
          </Text>
          <View class="flex-row flex-wrap gap-2">
            <Button size="xs" icon="copy" testID="agent-copy-claude" onPress={() => copy(claudeCommand(props.port!, key()), "Claude Code command")}>
              Claude Code command
            </Button>
            <Button size="xs" icon="copy" testID="agent-copy-json" onPress={() => copy(clientJson(props.port!, key()), "Configuration for Cursor and others")}>
              Cursor and others (JSON)
            </Button>
            <Button size="xs" icon="copy" testID="agent-copy-key" onPress={() => copy(key(), "Key")}>
              Key
            </Button>
            <ConfirmButton size="xs" variant="subtle" icon="refresh" testID="agent-new-key" confirm="Disconnect all agents" onConfirm={replaceKey}>
              New key
            </ConfirmButton>
          </View>
        </If>
        <View class="flex-row">
          <Button size="xs" icon="download" testID="agent-save-skill" onPress={saveSkills}>
            Save skill…
          </Button>
        </View>
      </View>
    </AccordionItem>
  );
}

function Calls() {
  return (
    <If when={recentCalls().length > 0}>
      <View class="gap-1.5">
        <Text class={heading}>Recent calls</Text>
        <View testID="agent-calls" class="gap-1">
          <Each of={recentCalls()}>
            {(call) => (
              <View class="flex-row gap-3">
                <Text class="min-w-0 flex-1 font-mono text-xs text-foreground">{call().tool}</Text>
                <Text class={`text-xs ${call().outcome === "ok" ? "text-muted-foreground" : "text-brand"}`}>
                  {OUTCOME[call().outcome]}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </View>
    </If>
  );
}

export function AgentPane() {
  const listening = () => {
    const now = accessState();
    return now.kind === "listening" ? now.port : null;
  };
  const failure = () => {
    const now = accessState();
    return now.kind === "error" ? now : null;
  };
  return (
    <View class="gap-5">
      <View class="gap-2.5">
        <Switch
          label="Allow agents on this computer"
          description="Agents can read and change the open Library, and ask you before they save, delete or change what you do not see."
          checked={agentPrefs().enabled}
          testID="agent-enabled"
          onChange={setAgentAccess}
        />
        <If when={failure()}>
          <Alert title={failure()?.message ?? ""} icon="alert-triangle">
            <If when={failure()?.portTaken}>
              <View class="flex-row">
                <Button size="xs" testID="agent-other-port" onPress={useAnotherPort}>
                  Use another port
                </Button>
              </View>
            </If>
          </Alert>
        </If>
      </View>
      <Setup port={listening()} />
      <Calls />
    </View>
  );
}
