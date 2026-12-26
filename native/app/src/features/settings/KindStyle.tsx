/** The style of a Kind (KindStyleFields.tsx + ColorSelect.tsx). */
import { signal, Text, View } from "nsh";
import { Pressable } from "../../ui/Pressable";
import { HTML_TAG_ALLOWLIST, type KindStyle } from "@orthodox-prayer-toolkit/core";
import {
  FONT_SIZE_OPTIONS,
  isBoldWeight,
  nearestFontSize,
} from "@orthodox-prayer-toolkit/editor/kindFontSize";
import { Checkbox, Segmented } from "../../ui/Choice";
import { FieldFrame, Label } from "../../ui/Field";
import { createGlide, GlideFill } from "../../ui/GlideHover";
import { Icon } from "../../ui/Icon";
import { PRESS, ROW_PRESS } from "../../ui/motion";
import { Popover } from "../../ui/Menu";
import { Select } from "../../ui/Select";

const COLORS = [
  { id: "base", name: "Default", swatch: "bg-base" },
  { id: "accent", name: "Accent", swatch: "bg-brand" },
] as const;

export function ColorSelect(props: { label: string; value: string; onChange: (token: string) => void }) {
  const glide = createGlide();
  const open = signal(false);
  const matched = () => COLORS.find((c) => c.id === (props.value === "accent" || props.value === "#8b2942" ? "accent" : "base"))!;
  return (
    <FieldFrame class="min-w-0 flex-1" label={props.label}>
      <Popover
        open={open()}
        onOpenChange={(next) => open.set(next)}
        width={220}
        class="p-1.5"
        trigger={
          <Pressable
            testID="color-select"
            accessibilityLabel={`${props.label}: ${matched().name}`}
            class="h-9 flex-row items-center gap-2 rounded-lg border border-input bg-field px-3"
          >
            <View class={`size-3.5 rounded-full border border-border-strong ${matched().swatch}`} />
            <Text class="min-w-0 flex-1 text-left text-sm text-foreground">{matched().name}</Text>
            <Icon name="chevron-down" size={14} />
          </Pressable>
        }
      >
        <View class="gap-0.5">
          <Each of={[...COLORS]}>
            {(color) => (
              <Pressable
                accessibilityLabel={color().name}
                accessibilityState={{ selected: matched().id === color().id }}
                onPress={() => {
                  props.onChange(color().id);
                  open.set(false);
                }}
                class={`flex-row items-center gap-2.5 rounded-md px-2.5 py-2 ${ROW_PRESS} ${matched().id === color().id ? "bg-hover" : ""}`}
                style={PRESS}
                hitSlop={{ bottom: 2 }}
                {...glide.item(color().id, matched().id === color().id)}
                onMouseLeave={glide.hide}
              >
                <GlideFill glide={glide} id={color().id} off={matched().id === color().id} />
                <View class={`size-3.5 rounded-full border border-border-strong ${color().swatch}`} />
                <Text class="min-w-0 flex-1 text-left text-sm text-popover-foreground">{color().name}</Text>
                <If when={matched().id === color().id}>
                  <Icon name="check" size={14} />
                </If>
              </Pressable>
            )}
          </Each>
        </View>
      </Popover>
    </FieldFrame>
  );
}

export function KindStyleFields(props: {
  style: KindStyle;
  /** The HTML tag too (Library settings only; an export can change it). */
  tags?: boolean;
  onChange: (partial: Partial<KindStyle>) => void;
}) {
  const textAlign = () =>
    props.style.textAlign === "center" || props.style.textAlign === "justify" ? props.style.textAlign : "left";
  const dir = () => (props.style.dir === "rtl" || props.style.dir === "ltr" ? props.style.dir : "inherit");
  return (
    <View class="gap-2.5">
      <View class="flex-row gap-2.5">
        <Select
          class="min-w-0 flex-1"
          label="Size"
          options={FONT_SIZE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          value={nearestFontSize(props.style.fontSize)}
          onChange={(v) => v && props.onChange({ fontSize: v })}
        />
        <ColorSelect label="Color" value={props.style.color} onChange={(color) => props.onChange({ color })} />
      </View>
      <View class="gap-1">
        <Label>Align</Label>
        <Segmented
          name="Text align"
          size="xs"
          value={textAlign()}
          onChange={(v) => props.onChange({ textAlign: v })}
          options={[
            { label: "Left", value: "left" },
            { label: "Center", value: "center" },
            { label: "Justified", value: "justify" },
          ]}
        />
      </View>
      <View class="gap-1">
        <Label>Direction</Label>
        <Segmented
          name="Text direction"
          size="xs"
          value={dir()}
          onChange={(v) => props.onChange({ dir: v === "inherit" ? "" : v })}
          options={[
            { label: "Automatic", value: "inherit" },
            { label: "Left to right", value: "ltr" },
            { label: "Right to left", value: "rtl" },
          ]}
        />
      </View>
      <View class="mt-1.5 flex-row flex-wrap gap-6">
        <Checkbox
          label="Bold"
          checked={isBoldWeight(props.style.fontWeight)}
          onChange={(on) => props.onChange({ fontWeight: on ? "700" : "400" })}
        />
        <Checkbox
          label="Italic"
          checked={props.style.fontStyle === "italic"}
          onChange={(on) => props.onChange({ fontStyle: on ? "italic" : "normal" })}
        />
        <Checkbox
          label="Colored first letter"
          checked={props.style.initialCap === "true"}
          onChange={(on) => props.onChange({ initialCap: on ? "true" : "false" })}
        />
        <Checkbox
          label="Show dot"
          checked={props.style.indicate === "true"}
          onChange={(on) => props.onChange({ indicate: on ? "true" : "false" })}
        />
      </View>
      <If when={props.tags}>
        <Select
          class="mt-0.5"
          label="HTML tag"
          options={HTML_TAG_ALLOWLIST.map((tag) => ({ value: tag, label: tag }))}
          value={props.style.htmlTag ?? null}
          onChange={(v) => props.onChange({ htmlTag: v ?? "" })}
          clearable
          placeholder="div"
        />
      </If>
    </View>
  );
}
