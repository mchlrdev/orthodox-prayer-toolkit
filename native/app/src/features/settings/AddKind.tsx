/** "Add kind": a kind the Library knows, or a new id (AddKindForm.tsx). */
import { computed, signal, Text, View } from "nsh";
import { Pressable } from "../../ui/Pressable";
import type { KindDef } from "@orthodox-prayer-toolkit/core";
import { kindAddChoices } from "@orthodox-prayer-toolkit/editor/prayerEdit/kindLists";
import { kindAddIssue } from "@orthodox-prayer-toolkit/editor/prayerEdit/translations";
import { Button } from "../../ui/Button";
import { Checkbox } from "../../ui/Choice";
import { createGlide, GlideFill } from "../../ui/GlideHover";
import { PRESS, ROW_PRESS } from "../../ui/motion";
import { TextField } from "../../ui/Field";

export function AddKind(props: {
  listed: readonly KindDef[];
  libraryKinds: readonly string[];
  disabled?: boolean;
  /** Speakers are said per Prayer: the Library's list does not ask. */
  noSpeaker?: boolean;
  onAdd: (def: KindDef) => void;
}) {
  const glide = createGlide();
  const adding = signal(false);
  const value = signal("");
  const speaker = signal(false);
  const cancel = () => {
    adding.set(false);
    value.set("");
    speaker.set(false);
  };
  const choices = computed(() => kindAddChoices(props.libraryKinds, props.listed));
  const suggestions = () =>
    choices()
      .filter((c) => c !== value() && c.includes(value().trim()))
      .slice(0, 6);
  const issue = () =>
    kindAddIssue(
      value(),
      props.listed.map((k) => k.id),
    );
  const commit = () => {
    if (issue()) return;
    const id = value().trim();
    props.onAdd(speaker() ? { id, speaker: true } : { id });
    cancel();
  };

  return (
    <If
      when={adding()}
      else={
        <View class="flex-row">
          <Button size="xs" variant="tonal" icon="plus" disabled={props.disabled} onPress={() => adding.set(true)}>
            Add kind
          </Button>
        </View>
      }
    >
      <View class="gap-2">
        <TextField
          size="xs"
          testID="new-kind"
          name="New kind"
          autoFocus
          placeholder="Name"
          value={value()}
          error={value().trim() ? issue() : null}
          onChange={(v) => value.set(v)}
          onSubmit={commit}
          onKey={(key) => {
            if (key === "Escape") cancel();
          }}
        />
        <If when={suggestions().length > 0}>
          <View class="rounded-lg border border-border bg-popover p-1">
            <Each of={suggestions()}>
              {(choice) => (
                <Pressable
                  accessibilityLabel={choice()}
                  onPress={() => value.set(choice())}
                  class={`items-start rounded-md px-3 py-1.5 ${ROW_PRESS}`}
                  style={PRESS}
                  {...glide.item(choice())}
                  onMouseLeave={glide.hide}
                >
                  <GlideFill glide={glide} id={choice()} />
                  <Text class="text-sm text-popover-foreground">{choice()}</Text>
                </Pressable>
              )}
            </Each>
          </View>
        </If>
        <If when={!props.noSpeaker}>
          <Checkbox label="Speakers" checked={speaker()} onChange={(on) => speaker.set(on)} />
        </If>
        <View class="flex-row gap-2">
          <Button size="xs" variant="filled" disabled={Boolean(issue())} onPress={commit}>
            Add kind
          </Button>
          <Button size="xs" onPress={cancel}>
            Cancel
          </Button>
        </View>
      </View>
    </If>
  );
}
