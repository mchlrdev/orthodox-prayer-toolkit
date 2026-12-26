/** The draft's title in the header: a press edits it where it stands. */
import { cleanup, keymap, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { Icon } from "../ui/Icon";
import { PRESS } from "../ui/motion";
import { imports } from "./store";
import { Pressable } from "../ui/Pressable";
import { onFlushEdits } from "../app/flush";
import { applyImportOps } from "@orthodox-prayer-toolkit/core";
import { onPeek, typed } from "../recovery/waiting";

/** `of`: the Variant shown, and its title. */
export function DraftTitle(props: { of: () => { key: string; title: string } | undefined }) {
  const editing = signal<{ key: string; value: string } | null>(null);
  let unbind: (() => void) | null = null;
  const stop = () => {
    unbind?.();
    unbind = null;
    editing.set(null);
  };
  cleanup(() => unbind?.());
  const commit = () => {
    const edit = untracked(editing);
    stop();
    if (edit) imports().draft.apply([{ op: "setVariantMeta", variant: edit.key, patch: { title: edit.value.trim() } }]);
  };
  onFlushEdits(commit);
  onPeek(() => {
    const edit = untracked(editing);
    if (!edit) return null;
    const op = { op: "setVariantMeta" as const, variant: edit.key, patch: { title: edit.value.trim() } };
    return {
      of: "import",
      edit: (draft) => {
        const result = applyImportOps(draft, [op]);
        return result.ok ? result.draft : draft;
      },
    };
  });
  const start = () => {
    const variant = untracked(props.of);
    if (!variant) return;
    editing.set({ key: variant.key, value: variant.title });
    unbind ??= keymap.bind("escape", stop, { when: "always" });
  };
  const text = "text-[15px] font-semibold leading-[18px] text-foreground";
  return (
    <View class="h-[18px] flex-row">
      <If
        when={editing()}
        else={
          <Pressable
            testID="import-title"
            accessibilityLabel={`Title: ${props.of()?.title || "Untitled"}. Edit`}
            onPress={start}
            class="max-w-full cursor-text flex-row items-center gap-1.5 rounded hover:bg-hover"
            style={PRESS}
          >
            <Text role="header" class={`line-clamp-1 shrink ${text}`}>
              {props.of()?.title || "Untitled"}
            </Text>
            <Icon name="pencil" size={11} class="tint-faint-foreground" />
          </Pressable>
        }
      >
        <Input
          testID="title-input"
          accessibilityLabel="Title"
          autoFocus
          value={editing()?.value ?? ""}
          onChange={({ value }) => {
            editing.update((e) => e && { ...e, value });
            typed();
          }}
          onSubmit={commit}
          onBlur={commit}
          class={`min-w-0 flex-1 rounded bg-hover ${text}`}
          style={{ height: 18 }}
        />
      </If>
    </View>
  );
}
