/**
 * The assistant mode of the left sidebar (ChatPane.tsx): instructions in plain
 * words, run by the Built-in model. Changes show as a card with Undo;
 * Library-wide changes ask first with a confirm card.
 */
import { cleanup, computed, effect, Scroll, signal, Text, untracked, View, type ScrollRef } from "nsh";
import { Input } from "nsh/base";
import {
  groupSkips,
  hintCase,
  hintForChanges,
  hintSuggestions,
  type ChatView,
  type MemorySuggestion,
} from "@orthodox-prayer-toolkit/core";
import { CHAT_EXAMPLES } from "@orthodox-prayer-toolkit/import/builtInModel/chatExamples";
import type { ChatChip, ChatMessage } from "@orthodox-prayer-toolkit/import/builtInModel/useChat";
import { changeLines, changeReceipt, changedWording, changeSummary } from "@orthodox-prayer-toolkit/import/builtInModel/changeLines";
import { chatBlockLabel, chatBlockNumber, chatSpeakerName } from "@orthodox-prayer-toolkit/import/builtInModel/chatLabels";
import { formatGb, timeLeft } from "@orthodox-prayer-toolkit/import/builtInModel/modelStatusText";
import { useBuiltInModel } from "@orthodox-prayer-toolkit/import/builtInModel/useBuiltInModel";
import { getImportApi, type ModelStatus } from "@orthodox-prayer-toolkit/import/host";
import { createHookStore } from "../platform/react";
import { pick, session as appSession } from "../app/store";
import { Button, IconButton } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";
import { PRESS } from "../ui/motion";
import { dismissSuggestion, imports, keepHint, pickImport } from "./store";
import { chatBlocks, shownVariant } from "./ui";
import { Pressable } from "../ui/Pressable";

type Reply = Extract<ChatMessage, { role: "assistant" }>;

/** The unsent instruction stays when the sidebar shows the Library for a moment. */
const text = signal("");
/** The Library the unsent text was typed in: it goes with that Library. */
let textRoot: string | null = null;

export function ChatPane() {
  const draft = pickImport((s) => s.draft.draft);
  const prayer = pick((s) => s.draft);
  const prayerTitle = pick((s) => s.sidebarEntries.find((e) => e.path === s.selectedPath)?.title ?? s.selectedPath ?? "Prayer");
  const folderLabel = pick((s) => s.folderLabel);
  const root = pick((s) => s.library?.root ?? null);
  effect(() => {
    const now = root();
    untracked(() => {
      if (textRoot !== null && now !== textRoot) text.set("");
      textRoot = now;
    });
  });
  const chat = pickImport((s) => s.chat);
  const memory = pickImport((s) => s.memory);
  const model = createHookStore(() => useBuiltInModel(true));
  cleanup(() => model.dispose());

  /** The language on screen: the import's shown one, else the Prayer's first column. */
  const language = () => {
    const open = draft();
    if (!open) return appSession().visibleVariants[0];
    const shown = open.variants.find((v) => v.key === shownVariant()) ?? open.variants[0]!;
    return { lang: shown.lang, variant: shown.variant };
  };
  const view = (): ChatView => (draft() ? "import" : prayer() ? "prayer" : "library");
  const target = () => ({ importDraft: draft(), prayer: draft() ? null : prayer(), shown: language() });
  const title = () =>
    draft() ? draft()!.variants[0]?.title || "Import draft" : prayer() ? prayerTitle() : (folderLabel() ?? "Library");
  const chips = computed<ChatChip[]>(() => {
    const on = target();
    const key = shownVariant();
    return chatBlocks().flatMap((block) => {
      const label = chatBlockLabel(on, block, key);
      return label ? [{ block, label }] : [];
    });
  });
  const hints = () => memory().memory.hints.map((h) => h.text);
  const session = pickImport((s) => s.draft);
  const suggestion = (): MemorySuggestion | null => {
    if (memory().errors.length > 0 || quiet(session())) return null;
    // One offer at a time: a rule offered under an answer comes first.
    const answer = latestChange(chat().messages);
    if (answer && answerHint(answer, hints())) return null;
    const next = hintSuggestions(memory().memory)[0];
    return next && !hints().includes(next.text) ? next : null;
  };

  const send = () => {
    const instruction = untracked(text);
    if (untracked(chat).running || !instruction.trim()) return;
    void imports().chat.send(instruction, untracked(view), untracked(chips), untracked(language));
    text.set("");
    chatBlocks.set([]);
  };

  let thread: ScrollRef | undefined;
  const messages = computed(() => chat().messages);
  // The newest message is the one to read.
  effect(() => {
    messages();
    queueMicrotask(() => requestAnimationFrame(() => thread?.scrollToEnd({ animated: false })));
  });

  const needsDownload = () => {
    const status = model.value();
    return status !== null && status.state !== "installed" && status.state !== "stand-in";
  };

  return (
    <View testID="chat-pane" class="min-h-0 flex-1">
      <View class="shrink-0 px-1 pt-0.5">
        <Text class="line-clamp-1 text-[13px] font-semibold leading-4 text-foreground">{title()}</Text>
      </View>

      <Scroll
        ref={(node: ScrollRef) => (thread = node)}
        testID="chat-thread"
        class="min-h-0 flex-1"
      >
        <View class="gap-4 px-0.5 py-3.5">
          <If when={messages().length === 0}>
            <Text class="px-1 text-xs leading-[17px] text-muted-foreground">{CHAT_EXAMPLES[view()]}</Text>
          </If>
          <Each of={messages()} key={(m) => m.id}>
            {(m) => <Message message={m} target={target} />}
          </Each>
          <If when={suggestion()}>
            <Remember
              text={suggestion()?.text ?? ""}
              forCase={suggestion() ? hintCase(suggestion()!) : ""}
              onKeep={() => keepHint(untracked(suggestion)!)}
              onDismiss={() => turnDown(untracked(suggestion)!.key)}
            />
          </If>
        </View>
      </Scroll>

      <View class="shrink-0 px-0.5 pb-0.5">
        <If
          when={needsDownload()}
          else={
            <Composer
              chips={chips()}
              running={chat().running}
              onSend={send}
              onRemoveChip={(block) => chatBlocks.set(untracked(chatBlocks).filter((b) => b !== block))}
            />
          }
        >
          <ModelDownloadCard model={model.value()!} />
        </If>
      </View>
    </View>
  );
}

function Composer(props: {
  chips: ChatChip[];
  running: boolean;
  onSend: () => void;
  onRemoveChip: (block: string) => void;
}) {
  const focused = signal(false);
  const height = signal(19);
  const ready = () => text().trim() !== "";
  return (
    <View class={`gap-2 rounded-xl border bg-popover pb-2 pl-3 pr-2.5 pt-2.5 ${focused() ? "border-brand" : "border-input"}`}>
      <If when={props.chips.length > 0}>
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={props.chips} key={(c) => c.block}>
            {(chip) => (
              <View class="h-6 flex-row items-center rounded-md bg-hover-strong pl-[7px]">
                <Text class="text-[11px] leading-[14px] text-foreground">{chip().label}</Text>
                <Pressable
                  accessibilityLabel={`Remove ${chip().label}`}
                  onPress={() => props.onRemoveChip(chip().block)}
                  class="size-6 items-center justify-center"
                >
                  <Icon name="x" size={10} />
                </Pressable>
              </View>
            )}
          </Each>
        </View>
      </If>
      <View class="flex-row items-end gap-2">
        <View class="min-w-0 flex-1 cursor-text justify-center py-[3px]">
          <Input
            testID="instruction"
            accessibilityLabel="Instruction"
            placeholder="What should change?"
            multiline
            // Enter sends; Shift+Enter breaks the line.
            submitBehavior="submit"
            autoCorrect={false}
            value={text()}
            onChange={({ value }) => text.set(value)}
            onSubmit={() => props.onSend()}
            onContentSizeChange={({ size }) => height.set(Math.min(160, Math.max(19, size.height)))}
            onFocus={() => focused.set(true)}
            onBlur={() => focused.set(false)}
            class="text-[13px] leading-[19px] text-foreground placeholder:text-muted-foreground"
            style={{ height: height() }}
          />
        </View>
        <Pressable
          testID="send"
          accessibilityLabel={props.running ? "Stop" : "Send"}
          disabled={!props.running && !ready()}
          onPress={() => (props.running ? imports().chat.stop() : props.onSend())}
          class={`size-[26px] shrink-0 items-center justify-center rounded-full ${props.running || ready() ? "bg-foreground" : "bg-hover-strong"}`}
          style={PRESS}
        >
          <Icon
            name={props.running ? "player-stop" : "arrow-up"}
            size={props.running ? 11 : 13}
            class={props.running || ready() ? "tint-popover" : "tint-muted-foreground"}
          />
        </Pressable>
      </View>
    </View>
  );
}

/** The chat's small buttons: the main one inverted (text colour as fill), as Electron's. */
function ChatButton(props: {
  children: string;
  tone?: "primary" | "soft";
  icon?: IconName;
  testID?: string;
  onPress: () => void;
}) {
  const box = () =>
    props.tone === "primary"
      ? "h-6 px-2.5 bg-foreground hover:opacity-90"
      : props.tone === "soft"
        ? "h-6 px-2 bg-hover-strong hover:opacity-80"
        : "h-6 px-[9px] hover:bg-hover";
  const ink = () =>
    props.tone === "primary" ? "font-medium text-popover" : props.tone === "soft" ? "text-foreground" : "text-muted-foreground";
  return (
    <Pressable
      testID={props.testID}
      accessibilityLabel={props.children}
      onPress={() => props.onPress()}
      class={`flex-row items-center gap-1 shrink-0 rounded-md active:scale-[0.97] ${box()}`}
      style={PRESS}
    >
      <If when={props.icon}>
        <Icon name={props.icon!} size={12} class="tint-foreground" />
      </If>
      <Text class={`text-xs leading-4 ${ink()}`}>{props.children}</Text>
    </Pressable>
  );
}

/** What the button that fetches the model says. */
export function downloadLabel(model: ModelStatus): string {
  if (model.state === "paused") return "Resume";
  if (model.state === "error") return "Try again";
  return model.local ? "Copy from this Mac" : "Download";
}

/** In place of the input while the model is missing: one button, then progress. */
function ModelDownloadCard(props: { model: ModelStatus }) {
  const api = () => getImportApi();
  const size = () => formatGb(props.model.model.size);
  const state = () => props.model.state;
  const loading = () => state() === "downloading" || state() === "verifying";
  const progress = () => (props.model.model.size > 0 ? Math.min(1, props.model.received / props.model.model.size) : 0);
  const line = () => {
    if (state() === "error") return props.model.message ?? "The download failed.";
    if (state() === "verifying") return "Checking the download…";
    if (state() === "downloading") {
      const left = timeLeft(props.model);
      return `${formatGb(props.model.received)} of ${size()}${left ? `, ${left}` : ""}`;
    }
    return props.model.local ? "The assistant runs on this computer." : `The assistant needs a ${size()} download.`;
  };
  return (
    <View testID="model-download" class="gap-2.5 rounded-xl border border-input bg-popover p-3">
      <Text class="text-xs leading-[17px] text-foreground">{line()}</Text>
      <If when={loading() || state() === "paused"}>
        <Progress value={progress()} />
      </If>
      <If when={state() !== "verifying"}>
        <View class="flex-row">
          <If
            when={state() === "downloading"}
            else={
              <ChatButton tone="primary" testID="download-model" onPress={() => void api().downloadModel()}>
                {downloadLabel(props.model)}
              </ChatButton>
            }
          >
            <ChatButton onPress={() => void api().cancelModelDownload()}>Pause</ChatButton>
          </If>
        </View>
      </If>
    </View>
  );
}

export function Progress(props: { value: number }) {
  return (
    <View
      accessibilityLabel="Download progress"
      accessibilityValue={{ min: 0, max: 1, now: props.value }}
      class="h-1 overflow-hidden rounded-sm bg-border"
    >
      <View class="h-full rounded-sm bg-foreground" style={{ width: `${props.value * 100}%` }} />
    </View>
  );
}

function Message(props: { message: () => ChatMessage; target: () => Parameters<typeof chatSpeakerName>[0] }) {
  return (
    <If
      when={props.message().role === "assistant"}
      else={<UserMessage message={props.message() as Extract<ChatMessage, { role: "user" }>} />}
    >
      <AssistantMessage message={() => props.message() as Reply} target={props.target} />
    </If>
  );
}

function UserMessage(props: { message: Extract<ChatMessage, { role: "user" }> }) {
  return (
    <View class="max-w-[224px] items-end gap-1.5 self-end">
      <If when={props.message.chips.length > 0}>
        <View class="rounded-md bg-hover-strong px-[7px] py-0.5">
          <Text class="text-[11px] leading-[14px] text-muted-foreground">
            {props.message.chips.map((c) => c.label).join(", ")}
          </Text>
        </View>
      </If>
      <View selectable class="rounded-xl border border-border bg-popover px-[11px] py-2">
        <Text class="text-[13px] leading-[19px] text-foreground">{props.message.text}</Text>
      </View>
    </View>
  );
}

function Body(props: { children: string; muted?: boolean }) {
  return (
    <View selectable>
      <Text class={`text-[13px] leading-[19px] ${props.muted ? "text-muted-foreground" : "text-foreground"}`}>{props.children}</Text>
    </View>
  );
}

function AssistantMessage(props: { message: () => Reply; target: () => Parameters<typeof chatSpeakerName>[0] }) {
  const m = props.message;
  const kind = () => (m().confirm ? "confirm" : m().pending && !m().text ? "thinking" : m().outcome?.kind === "import" ? "import" : "text");
  const outcomeText = () => {
    const outcome = m().outcome;
    return outcome?.kind === "prayers" ? outcome.summary : m().text;
  };
  return (
    <View testID="chat-answer" class="gap-2.5">
      <If when={kind() === "confirm"}>
        <Confirm message={m()} />
      </If>
      <If when={kind() === "thinking"}>
        <Body muted>Thinking …</Body>
      </If>
      <If when={kind() === "import"}>
        <Changes message={m} target={props.target} />
      </If>
      <If when={(kind() === "text" || (kind() === "confirm" && !m().pending)) && outcomeText()}>
        <Body>{outcomeText()}</Body>
      </If>
      <If when={m().outcome?.kind === "prayers"}>
        <PrayersUndo message={m} />
      </If>
    </View>
  );
}

/** The Undo of a change across Library Prayers, on its answer. */
function PrayersUndo(props: { message: () => Reply }) {
  const chat = pickImport((s) => s.chat);
  const m = props.message;
  return (
    <>
      <If when={chat().canUndo(m().id)}>
        <View class="flex-row">
          <ChatButton tone="soft" icon="arrow-back-up" testID="undo-answer" onPress={() => imports().chat.undo(m().id)}>
            Undo
          </ChatButton>
        </View>
      </If>
      <If when={m().undone}>
        <Body muted>Undone</Body>
      </If>
      <If when={m().leftOut}>
        <Body muted>{m().leftOut!}</Body>
      </If>
    </>
  );
}

function Confirm(props: { message: Reply }) {
  const confirm = () => props.message.confirm!;
  const items = () => confirm()?.items ?? [];
  const count = signal(3);
  const answer = (ok: boolean) => imports().chat.answerConfirm(props.message.id, ok);
  return (
    <View class="gap-2.5">
      <View testID="confirm-card" class="rounded-[10px] border border-input bg-popover">
        <View class="gap-0.5 border-b border-border px-[11px] py-2.5">
          <Text class="text-xs font-semibold leading-4 text-foreground">{confirm()?.title ?? ""}</Text>
          <Text class="text-[11px] leading-[15px] text-muted-foreground">{confirm()?.message ?? ""}</Text>
        </View>
        <If when={items().length > 0}>
          <View class="px-[11px] py-1">
            <Each of={items().slice(0, count())} key={(item) => item.label}>
              {(item) => (
                <View class="flex-row justify-between gap-2 py-1">
                  <Text class="min-w-0 flex-1 text-xs leading-4 text-foreground">{item().label}</Text>
                  <Text class="text-xs leading-4 text-muted-foreground">{String(item().count ?? "")}</Text>
                </View>
              )}
            </Each>
            <If when={items().length > count()}>
              <Button size="compact" variant="subtle" testID="confirm-more" onPress={() => count.set(count() + 5)}>
                Show more
              </Button>
            </If>
          </View>
        </If>
        <If when={!confirm()?.answered}>
          <View class="flex-row justify-end gap-1.5 border-t border-border py-2 pl-[11px] pr-2">
            <ChatButton testID="confirm-cancel" onPress={() => answer(false)}>
              Cancel
            </ChatButton>
            <ChatButton tone="primary" testID="confirm-ok" onPress={() => answer(true)}>
              {confirm()?.confirmLabel ?? "OK"}
            </ChatButton>
          </View>
        </If>
      </View>
    </View>
  );
}

function Changes(props: { message: () => Reply; target: () => Parameters<typeof chatSpeakerName>[0] }) {
  const chat = pickImport((s) => s.chat);
  const memory = pickImport((s) => s.memory);
  const m = props.message;
  const outcome = () => {
    const found = m().outcome;
    return found?.kind === "import" ? found : null;
  };
  const speaker = (id: string) => chatSpeakerName(untracked(props.target), id);
  const lines = computed(() => {
    const found = outcome();
    return found ? changeLines(found.changes, speaker) : [];
  });
  const skipped = () => outcome()?.skipped ?? [];
  const undoable = () => chat().canUndo(m().id);
  const number = (block: string) => {
    const n = chatBlockNumber(props.target(), block, shownVariant());
    return n === null ? "" : String(n);
  };
  const session = pickImport((s) => s.draft);
  const hint = () => {
    // A damaged memory takes no rule, so none is offered.
    if (m().hintDismissed || memory().errors.length > 0) return null;
    if (!m().hintAnswered && (quiet(session()) || latestChange(chat().messages)?.id !== m().id)) return null;
    const next = answerHint(m(), memory().memory.hints.map((h) => h.text), m().hintAnswered);
    return next && !memory().memory.dismissed.includes(next.key) ? next : null;
  };
  /** The language whose words changed, where the draft has several; else that words changed. */
  const wording = () => {
    const found = outcome();
    if (!found) return "";
    if (found.language) return `In ${found.language}`;
    return changedWording(found.changes) ? "Text changed" : "";
  };
  const summary = () => {
    const found = outcome();
    if (!found) return "";
    return found.understood ? `${found.understood}.` : lines().length === 0 ? "Nothing changed." : "Done.";
  };

  /** One changed Block says itself; several are counted, then listed. */
  const one = () => (outcome() ? changeReceipt(outcome()!.changes, speaker, number) : null);
  const receipt = () => (one() ?? (outcome() ? changeSummary(outcome()!.changes, speaker) : ""));

  return (
    <View class="gap-2.5">
      <If when={lines().length === 0}>
        <Body>{summary()}</Body>
      </If>
      <If when={lines().length > 0}>
        <View testID="change-card" class="rounded-[10px] border border-border bg-popover">
          <View class="flex-row items-center gap-2 py-[7px] pl-[11px] pr-[7px]">
            <Text testID="receipt" class={`min-w-0 flex-1 text-xs font-medium ${m().undone ? "text-muted-foreground line-through" : "text-foreground"}`}>
              {receipt()}
            </Text>
            {/* Undo only while the answer's step is the last: ⌘Z would take back something else then. */}
            <If when={m().undone} else={
              <If when={undoable()}>
                <ChatButton tone="soft" icon="arrow-back-up" testID="undo-answer" onPress={() => imports().chat.undo(m().id)}>
                  Undo
                </ChatButton>
              </If>
            }>
              <Text class="text-[11px] leading-[15px] text-muted-foreground">Undone</Text>
            </If>
          </View>
          <If when={wording() && !m().undone}>
            <Text testID="changed-wording" class="px-[11px] pb-1.5 text-[11px] text-muted-foreground">{wording()}</Text>
          </If>
          <Each of={one() ? [] : lines()} key={(line) => line.block}>
            {(line) => (
              <View class="flex-row items-baseline gap-2.5 border-t border-border px-[11px] py-[9px]">
                <Text class="w-5 text-right text-[11px] leading-[14px] text-muted-foreground">{number(line().block)}</Text>
                <Text class={`min-w-0 flex-1 text-xs leading-4 ${m().undone ? "text-muted-foreground line-through" : "text-foreground"}`}>
                  {line().text}
                </Text>
              </View>
            )}
          </Each>
          <If when={skipped().length > 0}>
            <View class="flex-row items-baseline gap-2.5 border-t border-border px-[11px] py-[9px]">
              <View class="w-5" />
              <Text class="min-w-0 flex-1 text-xs leading-4 text-muted-foreground">{`Unchanged: ${groupSkips(skipped())}`}</Text>
            </View>
          </If>
          <If when={hint()}>
            <View class="border-t border-border p-2">
              <Remember
                text={hint()?.text ?? ""}
                forCase={hint() ? hintCase(hint()!) : ""}
                kept={m().hintAnswered}
                onKeep={() => {
                  const next = untracked(hint);
                  if (next && keepHint(next)) imports().chat.answerHint(untracked(m).id);
                }}
                onDismiss={() => {
                  const next = untracked(hint);
                  if (next) turnDown(next.key);
                  imports().chat.dismissHint(untracked(m).id);
                }}
              />
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

/** A turned-down rule is not offered again; it counts toward the draft's limit of them. */
function turnDown(key: string): void {
  imports().draft.decline(key);
  dismissSuggestion(key);
}

/** Another offer is up, or the user turned down enough of them in this draft. */
const quiet = (draft: { offer: unknown; offersEnded: boolean }) => draft.offer !== null || draft.offersEnded;

/** The last answer that changed the Import draft and still stands. */
const latestChange = (messages: readonly ChatMessage[]): Reply | undefined =>
  [...messages].reverse().find((m): m is Reply => m.role === "assistant" && m.outcome?.kind === "import" && !m.undone);

/** The rule an answer suggests, unless the Library has it (and it was not just kept here). */
function answerHint(m: Reply, known: readonly string[], kept = false): MemorySuggestion | null {
  if (m.outcome?.kind !== "import" || m.undone) return null;
  const next = hintForChanges(m.outcome.before, m.outcome.changes);
  return next && (kept || !known.includes(next.text)) ? next : null;
}

/**
 * A rule for the Library memory, with the case it is for, kept with one click
 * (ignoring it is "no"). Library settings list it and can remove it.
 */
function Remember(props: { text: string; forCase: string; kept?: boolean; onKeep: () => void; onDismiss?: () => void }) {
  return (
    <View testID="remember" class="gap-1.5 px-1">
      <Text class="text-xs leading-4 text-foreground">{`“${props.text}”`}</Text>
      <Text class="text-[11px] leading-[15px] text-muted-foreground">{props.forCase}</Text>
      <View class="flex-row items-center justify-between gap-2">
        <If
          when={props.kept}
          else={
            <ChatButton tone="soft" testID="remember-keep" onPress={() => props.onKeep()}>
              Remember for next time
            </ChatButton>
          }
        >
          <View class="flex-row items-center gap-1">
            <Icon name="check" size={12} />
            <Text class="text-[11px] leading-[15px] text-muted-foreground">Remembered for next time</Text>
          </View>
        </If>
        <If when={props.onDismiss && !props.kept}>
          <IconButton icon="x" iconSize={11} size={24} label="Don’t suggest again" onPress={() => props.onDismiss?.()} />
        </If>
      </View>
    </View>
  );
}
