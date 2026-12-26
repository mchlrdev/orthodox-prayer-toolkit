/**
 * Library settings → Memory (`memory.json`, MemoryPanel.tsx): plain-text hints
 * and the corrections learned from saved imports, newest first. Read-only while
 * the file has errors (rewriting would lose the entries the app cannot read).
 */
import { signal, Text, untracked, View } from "nsh";
import {
  addMemoryHint,
  hintCase,
  answerLabel,
  emptyMemory,
  lookSummary,
  removeMemoryEntry,
  type LibraryMemory,
} from "@orthodox-prayer-toolkit/core";
import { Button, IconButton } from "../../ui/Button";
import { ConfirmButton } from "../../ui/ConfirmButton";
import { Alert, toast } from "../../ui/Feedback";
import { TextField } from "../../ui/Field";
import { imports, pickImport } from "../../import/store";
import { plainProblem } from "@orthodox-prayer-toolkit/editor/plainProblem";
import { ShowFile } from "../ShowFile";
import { onFlushEdits } from "../../app/flush";

/** Corrections shown before "Show more", and added by it. */
const PAGE = 5;

const update = (change: (memory: LibraryMemory) => LibraryMemory): void => void imports().memory.update(change);

/** Removes one entry; the toast puts it back where it was. */
function remove<K extends "hints" | "examples">(list: K, entry: LibraryMemory[K][number], what: string): void {
  let at = 0;
  update((m) => {
    at = m[list].findIndex((e) => e.id === entry.id);
    return removeMemoryEntry(m, entry.id);
  });
  toast({
    color: "dark",
    title: `${what} removed`,
    message: "",
    autoClose: 8000,
    action: {
      label: "Undo",
      onPress: () =>
        update((m) => {
          if (m[list].some((e) => e.id === entry.id)) return m;
          const next = [...m[list]];
          next.splice(Math.max(0, at), 0, entry as never);
          return { ...m, [list]: next };
        }),
    },
  });
}

export function MemoryPane() {
  const state = pickImport((s) => s.memory);
  const memory = () => state().memory;
  const errors = () => state().errors;
  const locked = () => errors().length > 0;
  const adding = signal(false);
  const hint = signal("");
  const limit = signal(PAGE);
  const examples = () => [...memory().examples].reverse();
  const entries = () => memory().hints.length + memory().examples.length;

  const add = () => {
    const text = untracked(hint);
    // Submit and the blur after it both come here: the second finds nothing.
    hint.set("");
    adding.set(false);
    if (text.trim()) update((m) => addMemoryHint(m, { text, from: "user" }, new Date().toISOString()));
  };
  onFlushEdits(add);

  return (
    <View testID="memory-panel" class="gap-5">
      <If when={locked()}>
        <Alert title="The memory file has problems" icon="alert-triangle">
          <Text class="text-xs text-foreground">The memory cannot be changed until it is fixed.</Text>
          <Each of={errors().slice(0, 8)} key={(e) => `${e.path}:${e.message}`}>
            {(e) => <Text class="text-xs text-foreground">{plainProblem(e())}</Text>}
          </Each>
          <View class="flex-row">
            <ShowFile path=".orthodox-prayer-toolkit/memory.json" />
          </View>
        </Alert>
      </If>

      <View class="gap-2">
        <Text class="text-[13px] font-semibold leading-[18px] text-foreground">Hints</Text>
        <Each of={memory().hints} key={(h) => h.id}>
          {(h) => (
            <View class="flex-row items-center gap-2.5">
              <View class="min-w-0 flex-1">
                <Text class="text-xs text-foreground">{h().text}</Text>
                <If when={h().origin !== undefined}>
                  <Text class="text-[11px] text-muted-foreground">{hintCase(h())}</Text>
                </If>
              </View>
              <IconButton
                icon="x"
                iconSize={13}
                size={24}
                label={`Remove hint “${h().text}”`}
                testID="remove-hint"
                disabled={locked()}
                onPress={() => remove("hints", h(), "Hint")}
              />
            </View>
          )}
        </Each>
        <If
          when={adding()}
          else={
            <If when={!locked()}>
              <View class="flex-row">
                <Button size="xs" variant="tonal" icon="plus" testID="add-hint" onPress={() => adding.set(true)}>
                  Add hint
                </Button>
              </View>
            </If>
          }
        >
          <TextField
            size="xs"
            testID="hint-input"
            name="Hint"
            autoFocus
            placeholder="e.g. Doxologies are always verses."
            value={hint()}
            onChange={(v) => hint.set(v)}
            onSubmit={add}
            onBlur={add}
          />
        </If>
      </View>

      <If when={examples().length > 0}>
        <View class="gap-2">
          <Text class="text-[13px] font-semibold leading-[18px] text-foreground">Learned corrections</Text>
          <Each of={examples().slice(0, limit())} key={(e) => e.id}>
            {(e) => (
              <View class="flex-row items-center gap-2.5">
                <View class="min-w-0 flex-1">
                  <Text class={`line-clamp-2 text-xs text-foreground ${e().look.italic === true || e().look.style === "italic" ? "italic" : ""}`}>
                    {`“${e().text}”`}
                  </Text>
                  <Text class="text-[11px] text-muted-foreground">
                    {[e().origin, lookSummary(e().look)].filter(Boolean).join(", ")}
                  </Text>
                </View>
                <View class="flex-row items-center gap-2">
                  <Text class="text-[11px] text-muted-foreground line-through">{answerLabel(e().wrong)}</Text>
                  <Text class="text-[11px] font-medium text-foreground">{answerLabel(e().right)}</Text>
                </View>
                <IconButton
                  icon="x"
                  iconSize={13}
                  size={24}
                  label={`Remove correction “${e().text}”`}
                  testID="remove-correction"
                  disabled={locked()}
                  onPress={() => remove("examples", e(), "Correction")}
                />
              </View>
            )}
          </Each>
          <If when={examples().length > limit()}>
            <View class="flex-row">
              <Button size="compact" variant="subtle" onPress={() => limit.set(limit() + PAGE * 4)}>
                Show more
              </Button>
            </View>
          </If>
        </View>
      </If>

      <If when={entries() > 0}>
        <View class="flex-row">
          <ConfirmButton
            size="compact"
            testID="reset-memory"
            disabled={locked()}
            confirm={entries() === 1 ? "Delete 1 entry" : `Delete ${entries()} entries`}
            onConfirm={() => update(() => emptyMemory())}
          >
            Reset memory
          </ConfirmButton>
        </View>
      </If>
    </View>
  );
}
