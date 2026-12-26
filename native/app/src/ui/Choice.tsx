/** Checkbox, switch, segmented control and tabs. */
import { Text, View, type JSX } from "nsh";
import { Checkbox as BaseCheckbox, Radio, RadioGroup, Switch as BaseSwitch, Tab, Tabs } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { RING } from "./Pressable";
import { COLORS, move } from "./motion";

/** A switch's track; its thumb slides by `travel` points. */
export function SwitchTrack(props: { checked: boolean; class: string; thumbClass: string; travel: number }) {
  return (
    <View class={`justify-center rounded-full border px-0.5 ${props.class}`} style={COLORS}>
      <View
        class={`self-start rounded-full bg-white ${props.thumbClass}`}
        style={{ ...move("transform", "moderate"), transform: `translateX(${props.checked ? props.travel : 0}px)` }}
      />
    </View>
  );
}

/**
 * The fill behind the chosen one of `count` equally wide segments; it glides
 * to the next choice. Lies first in a row that holds only the segments.
 */
export function Thumb(props: { index: number; count: number; class: string }) {
  return (
    <If when={props.index >= 0}>
      <View
        class={`pointer-events-none absolute bottom-0 left-0 top-0 ${props.class}`}
        style={{
          ...move("transform", "moderate"),
          width: `${100 / props.count}%`,
          transform: `translateX(${props.index * 100}%)`,
        }}
      />
    </If>
  );
}

export function Checkbox(props: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  testID?: string;
  onChange: (checked: boolean) => void;
  /** In place of the label's text: a row of its own (`label` stays its name). */
  children?: JSX.Element;
}) {
  return (
    <BaseCheckbox
      testID={props.testID}
      checked={props.checked}
      disabled={props.disabled}
      accessibilityLabel={props.label}
      onChange={({ checked }) => props.onChange(checked === true)}
      class={`cursor-pointer disabled:cursor-default min-h-6 flex-row items-center rounded-md p-0 ${RING}`}
    >
      <View class={`flex-row items-center gap-[11px] ${props.children ? "flex-1" : ""}`}>
      <View
        class={`size-5 items-center justify-center rounded border ${props.checked ? "border-brand-strong bg-brand-strong" : "border-input bg-field"}`}
        style={COLORS}
      >
        <View style={{ ...move("opacity, transform"), opacity: props.checked ? 1 : 0, transform: props.checked ? "none" : "scale(0.8)" }}>
          <Icon name="checkbox-check" size={12} class="tint-white" />
        </View>
      </View>
      <If when={props.children} else={<Text class="shrink text-sm text-foreground">{props.label}</Text>}>
        {props.children}
      </If>
      </View>
    </BaseCheckbox>
  );
}

/** Mantine's Switch with label and description. */
export function Switch(props: {
  label: string;
  description?: string;
  checked: boolean;
  testID?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <BaseSwitch
      testID={props.testID}
      checked={props.checked}
      accessibilityLabel={props.label}
      accessibilityHint={props.description}
      onChange={({ checked }) => props.onChange(checked)}
      class={`cursor-pointer disabled:cursor-default min-h-6 flex-row items-start gap-3 rounded-md ${RING}`}
    >
      <SwitchTrack
        checked={props.checked}
        class={`h-5 w-[38px] ${props.checked ? "border-brand bg-brand" : "border-input bg-segment-track"}`}
        thumbClass="size-3.5"
        travel={18}
      />
      <View class="min-w-0 flex-1">
        <Text class="text-sm text-foreground">{props.label}</Text>
        <If when={props.description}>
          <Text class="text-xs text-muted-foreground">{props.description}</Text>
        </If>
      </View>
    </BaseSwitch>
  );
}

export function Segmented<T extends string>(props: {
  name: string;
  value: T;
  options: { value: T; label: string; icon?: IconName }[];
  size?: "xs" | "sm";
  class?: string;
  onChange: (value: T) => void;
}) {
  const divided = (index: number) =>
    index > 0 && props.options[index]!.value !== props.value && props.options[index - 1]!.value !== props.value;
  return (
    <RadioGroup
      accessibilityLabel={props.name}
      axis="horizontal"
      class={`flex-row rounded-lg bg-segment-track p-1 dark:border dark:border-border dark:bg-transparent ${props.class ?? ""}`}
    >
      <View class="flex-1 flex-row">
      <Thumb index={props.options.findIndex((o) => o.value === props.value)} count={props.options.length} class="rounded-md bg-primary" />
      <Each of={props.options} key={(o) => o.value}>
        {(option, index) => (
          <Radio
            checked={props.value === option().value}
            accessibilityLabel={option().label}
            onChange={() => props.onChange(option().value)}
            class={`cursor-pointer disabled:cursor-default ${RING} flex-1 flex-row items-center justify-center gap-1.5 rounded-md ${props.size === "xs" ? "h-6" : "h-[31.7px]"} ${props.value === option().value ? "" : "hover:bg-hover"}`}
          >
            {/* Mantine's hairline between two segments neither of which is chosen. */}
            <If when={divided(index())}>
              <View class="absolute bottom-0 left-0 top-0 w-px bg-border" />
            </If>
            <If when={option().icon}>
              <Icon
                name={option().icon!}
                size={13}
                class={props.value === option().value ? "tint-primary-foreground" : "tint-muted-foreground"}
              />
            </If>
            <Text
              class={`font-medium ${props.size === "xs" ? "text-xs" : "text-sm"} ${props.value === option().value ? "text-primary-foreground" : "text-[#495057] dark:text-foreground"}`}
              style={move("colors", "moderate")}
            >
              {option().label}
            </Text>
          </Radio>
        )}
      </Each>
      </View>
    </RadioGroup>
  );
}

/** A tab list; the caller shows the selected tab's content below it. */
export function TabBar<T extends string>(props: {
  name: string;
  value: T;
  tabs: { value: T; label: string }[];
  class?: string;
  onChange: (value: T) => void;
}) {
  return (
    <Tabs
      accessibilityLabel={props.name}
      orientation="horizontal"
      class={`flex-row border-b-2 border-border ${props.class ?? ""}`}
    >
      <Each of={props.tabs} key={(t) => t.value}>
        {(tab) => (
          <Tab
            selected={props.value === tab().value}
            accessibilityLabel={tab().label}
            onPress={() => props.onChange(tab().value)}
            class={`cursor-pointer disabled:cursor-default ${RING} -mb-0.5 border-b-2 px-4 py-2 ${props.value === tab().value ? "border-brand" : "border-transparent hover:border-border-strong"}`}
          >
            <Text class={`text-sm ${props.value === tab().value ? "text-foreground" : "text-muted-foreground"}`}>
              {tab().label}
            </Text>
          </Tab>
        )}
      </Each>
    </Tabs>
  );
}
