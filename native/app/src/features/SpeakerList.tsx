import { signal, Text, View } from "nsh";
import { createGlide, GlideFill } from "../ui/GlideHover";
import { Icon } from "../ui/Icon";
import type { MenuEntry } from "../ui/Menu";
import { PRESS, ROW_PRESS } from "../ui/motion";
import { ScopeSwitch } from "./ScopeSwitch";
import type { SpeakerScope } from "./blockEntries";
import { Pressable } from "../ui/Pressable";

/** The speaker choices as a list (the keyboard shortcut opens it). */
export function SpeakerList(props: { entries: MenuEntry[]; scope?: SpeakerScope | null; onDone: () => void }) {
  const glide = createGlide();
  const grouped = signal(false);
  const choices = () => (grouped() && props.scope ? props.scope.entries : props.entries);
  return (
    <View>
      <If when={props.scope}>
        <ScopeSwitch scope={props.scope!} group={grouped()} onChange={(next) => grouped.set(next)} />
      </If>
      {choices().map((entry, index) => {
        const id = String(index);
        if ("divider" in entry) return <View class="my-1 h-px bg-divider" />;
        if ("heading" in entry) return null;
        return (
          <Pressable
            accessibilityLabel={entry.label}
            accessibilityState={{ selected: entry.checked === true }}
            ref={(node) => {
              if (entry.checked) setTimeout(() => node.focus(), 0);
            }}
            onPress={() => {
              entry.onSelect?.();
              props.onDone();
            }}
            class={`flex-row items-center gap-1.5 rounded-md px-2.5 py-[6.8px] ${ROW_PRESS} ${entry.checked ? "bg-row-hover" : ""}`}
            style={PRESS}
            {...glide.item(id, entry.checked)}
            onMouseLeave={glide.hide}
          >
            <GlideFill glide={glide} id={id} />
            {entry.leading?.()}
            <Text class="min-w-0 flex-1 text-sm leading-4 text-popover-foreground">{entry.label}</Text>
            <If when={entry.checked}>
              <Icon name="check" size={14} />
            </If>
          </Pressable>
        );
      })}
    </View>
  );
}
