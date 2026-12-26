/**
 * The Kind chip above a Block and its list (KindSelect.tsx): pick a Kind, edit
 * one with its pencil, or "More kinds…".
 */
import { signal, Text, View } from "nsh";
import { kindDisplayLabel } from "@orthodox-prayer-toolkit/core";
import type { KindGroupScope } from "@orthodox-prayer-toolkit/editor/prayerEdit/editorEdits";
import { editKind } from "../app/ui";
import { IconButton } from "../ui/Button";
import { createGlide, GlideFill } from "../ui/GlideHover";
import { Icon } from "../ui/Icon";
import { Popover } from "../ui/Menu";
import { PRESS, ROW_PRESS } from "../ui/motion";
import { ScopeSwitch } from "./ScopeSwitch";
import { Pressable } from "../ui/Pressable";

const ROW = `min-w-0 flex-1 flex-row items-center gap-1.5 rounded-md px-2.5 py-[6.8px] ${ROW_PRESS}`;

export function KindPicker(props: {
  /** What the Kind is of, for the accessible name ("block 2"). */
  about?: string;
  value: string;
  options: string[];
  /** Look of the chip. */
  class: string;
  onPick: (kind: string) => void;
  /** "More kinds…"; `group`: "all like it" is chosen. */
  onMore?: (group: boolean) => void;
  onOpenChange: (open: boolean) => void;
  /** Offer "all like it" next to "this block" (Import draft). */
  scope?: KindGroupScope | null;
}) {
  const open = signal(false);
  const glide = createGlide();
  const grouped = signal(false);
  const groupMode = () => grouped() && !!props.scope;
  const show = (next: boolean) => {
    if (next) grouped.set(false);
    open.set(next);
    props.onOpenChange(next);
  };
  return (
    <Popover
      open={open()}
      onOpenChange={show}
      align="start"
      width={220}
      class="p-1"
      trigger={
        <Pressable testID="kind-trigger" accessibilityLabel={`Kind${props.about ? ` of ${props.about}` : ""}: ${kindDisplayLabel(props.value)}`} class={`${props.class ?? ""}`}>
          <Text class="text-[11px] font-medium text-muted-foreground">{kindDisplayLabel(props.value)}</Text>
        </Pressable>
      }
    >
      <View testID="kind-picker">
        <If when={props.scope}>
          <ScopeSwitch scope={props.scope!} group={grouped()} onChange={(next) => grouped.set(next)} />
        </If>
        {props.options.map((kind) => (
          <View class="flex-row items-center gap-1">
            <Pressable
              accessibilityLabel={kindDisplayLabel(kind)}
              accessibilityState={{ selected: kind === props.value }}
              onPress={() => {
                const scope = groupMode() ? props.scope! : null;
                show(false);
                if (scope) scope.onChangeGroup(kind);
                else props.onPick(kind);
              }}
              class={`${ROW} ${kind === props.value ? "bg-hover-strong" : ""}`}
              style={PRESS}
              {...glide.item(kind, kind === props.value)}
              onMouseLeave={glide.hide}
            >
              <GlideFill glide={glide} id={kind} />
              <Text class="min-w-0 flex-1 text-sm leading-4 text-popover-foreground">
                {kindDisplayLabel(kind)}
              </Text>
              <If when={kind === props.value}>
                <Icon name="check" size={14} class="tint-popover-foreground" />
              </If>
            </Pressable>
            <IconButton
              icon="pencil"
              iconSize={12}
              size={18}
              label={`Edit kind ${kindDisplayLabel(kind)}`}
              onPress={() => {
                show(false);
                editKind.set(kind);
              }}
            />
          </View>
        ))}
        <If when={props.onMore}>
        <View class="mx-1 my-1 h-px bg-divider" />
        <Pressable
          accessibilityLabel="More kinds…"
          onPress={() => {
            const group = groupMode();
            show(false);
            props.onMore!(group);
          }}
          class={`items-start rounded-md px-2.5 py-[6.8px] ${ROW_PRESS}`}
          style={PRESS}
          {...glide.item("")}
          onMouseLeave={glide.hide}
        >
          <GlideFill glide={glide} id="" />
          <Text class="text-sm leading-4 text-popover-foreground">More kinds…</Text>
        </Pressable>
        </If>
      </View>
    </Popover>
  );
}
