/**
 * The settings pane's rows and controls (`PrintPane.tsx`): a value the layout
 * does not set shows what it inherits, quieter; a set one can inherit again (↺).
 */
import { effect, signal, Text, untracked, View, type JSX } from "nsh";
import { Input, Select as BaseSelect, Switch as BaseSwitch, type SelectEntry } from "nsh/base";
import type { PrintColor, PrintPropDef, PrintValue } from "@orthodox-prayer-toolkit/core";
import { IconButton } from "../ui/Button";
import { HelpTip } from "../ui/HelpTip";
import { Icon } from "../ui/Icon";
import { Segmented, SwitchTrack } from "../ui/Choice";
import { GlideFill, type Glide } from "../ui/GlideHover";
import { PRESS, ROW_PRESS } from "../ui/motion";
import { Pressable, RING } from "../ui/Pressable";
import { onFlushEdits } from "../app/flush";

/** The head of what the Selection tab shows. */
export function Subject(props: { title: JSX.Element; children?: JSX.Element }) {
  return (
    <View class="min-h-9 flex-row items-center justify-between gap-2 py-1">
      <View class="min-w-0 flex-1">{props.title}</View>
      {props.children}
    </View>
  );
}

export const Title = (props: { children: string }) => (
  <Text class="line-clamp-1 text-[13px] font-semibold text-foreground">{props.children}</Text>
);

export function PaneRow(props: {
  label: string;
  set: boolean;
  onReset?: () => void;
  help?: string;
  children: JSX.Element;
}) {
  return (
    <View class="min-h-9 flex-row items-center gap-2">
      {/* One line always: beside the reset arrow a long label is cut short, not wrapped. */}
      <View class="flex-row items-center gap-0.5 w-[104px]">
        <Text class="line-clamp-1 min-w-0 shrink text-[13px] leading-4 text-muted-foreground">{props.label}</Text>
        <If when={props.help}>
          <HelpTip text={props.help!} />
        </If>
        <If when={props.set && props.onReset}>
          <IconButton
            icon="arrow-back-up"
            iconSize={12}
            size={18}
            label={`Reset ${props.label}`}
            tip="Reset"
            onPress={() => props.onReset!()}
          />
        </If>
      </View>
      <View class="min-w-0 flex-1">{props.children}</View>
    </View>
  );
}

const decimals = (step: number) => (step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0);
export const shownNumber = (value: number, step: number) => String(Number(value.toFixed(decimals(step))));

/** A number with its unit: taken as typed while inside the range, clamped when left. */
export function NumberField(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (value: number) => void;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const focused = signal(false);
  // The unit stands behind the number, as today; while typing only the number.
  const withUnit = (value: number) => shownNumber(value, props.step) + (props.unit ? ` ${props.unit}` : "");
  const typed = (text: string) => (props.unit ? text.replace(props.unit, "") : text).trim().replace(",", ".");
  const draft = signal(untracked(() => withUnit(props.value)));
  effect(() => {
    const value = props.value;
    // While typing, the field keeps what is typed.
    untracked(() => {
      if (!focused()) draft.set(withUnit(value));
    });
  });
  const take = (text: string) => {
    draft.set(text);
    const number = Number(typed(text));
    if (typed(text) !== "" && Number.isFinite(number) && number >= props.min && number <= props.max && number !== props.value) {
      props.onChange(number);
    }
  };
  // Values in range were taken as typed: only one outside is left to clamp.
  // The value it became, or null: nothing to clamp.
  const clamp = (): number | null => {
    const text = typed(draft());
    const number = Number(text);
    if (text === "" || !Number.isFinite(number) || (number >= props.min && number <= props.max)) return null;
    const within = Math.min(props.max, Math.max(props.min, number));
    props.onChange(within);
    return within;
  };
  const leave = () => {
    focused.set(false);
    clamp();
    draft.set(withUnit(props.value));
    props.onBlur?.();
  };
  // A value out of range waits for the field to be left: saving takes it now.
  onFlushEdits(() => {
    if (untracked(focused)) untracked(clamp);
  });
  return (
    <View class={`h-7 cursor-text flex-row items-center gap-1 rounded-lg border bg-field px-1.5 ${focused() ? "border-primary" : "border-input"}`}>
      <Input
        value={draft()}
        accessibilityLabel={props.label}
        autoCorrect={false}
        submitBehavior="submit"
        onChange={({ value }) => take(value)}
        // As on leaving: a value out of range is held to it.
        onSubmit={() => draft.set(shownNumber(clamp() ?? props.value, props.step))}
        onFocus={() => {
          focused.set(true);
          draft.set(typed(draft()));
          props.onFocus?.();
        }}
        onBlur={leave}
        class="min-w-0 flex-1 text-xs text-foreground"
      />
    </View>
  );
}

export function TextInputField(props: {
  label: string;
  value: string;
  multiline?: boolean;
  onChange: (value: string) => void;
}) {
  const focused = signal(false);
  const draft = signal(untracked(() => props.value));
  effect(() => {
    const value = props.value;
    untracked(() => {
      if (!focused()) draft.set(value);
    });
  });
  return (
    <View class={`cursor-text flex-row rounded-lg border border-input bg-field px-2.5 ${props.multiline ? "h-20 py-1" : "h-7 items-center"}`}>
      <Input
        value={draft()}
        accessibilityLabel={props.label}
        multiline={props.multiline}
        submitBehavior={props.multiline ? "newline" : "submit"}
        autoCorrect={false}
        onChange={({ value }) => {
          draft.set(value);
          props.onChange(value);
        }}
        onFocus={() => focused.set(true)}
        onBlur={() => focused.set(false)}
        class={`min-w-0 flex-1 text-xs ${props.multiline ? "h-full" : ""} text-foreground`}
      />
    </View>
  );
}

export function SmallSwitch(props: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <BaseSwitch
      checked={props.checked}
      accessibilityLabel={props.label}
      onChange={({ checked }) => props.onChange(checked)}
      class={`cursor-pointer disabled:cursor-default min-h-6 justify-center self-end rounded-md ${RING}`}
    >
      {/* Today's switches take the dark primary colour; on dark, the accent reads better. */}
      <SwitchTrack
        checked={props.checked}
        class={`h-4 w-8 ${props.checked ? "border-primary bg-primary dark:border-brand dark:bg-brand" : "border-input bg-segment-track"}`}
        thumbClass="size-2.5"
        travel={16}
      />
    </BaseSwitch>
  );
}

/** Approximate screen colour of a CMYK swatch. */
export function swatchCss(color: PrintColor | undefined): string {
  if (!color) return "transparent";
  const [c, m, y, k] = color.cmyk.map((v) => v / 100) as [number, number, number, number];
  const channel = (v: number) => Math.round(255 * (1 - v) * (1 - k));
  return `rgb(${channel(c)}, ${channel(m)}, ${channel(y)})`;
}

export function Swatch(props: { color: PrintColor | undefined }) {
  return <View class="size-3 shrink-0 rounded-[3px] border border-border" style={{ backgroundColor: swatchCss(props.color) }} />;
}

export function ListField(props: {
  label: string;
  value: string | null;
  options: { value: string; label: string; color?: PrintColor; font?: string; group?: string }[];
  placeholder?: string;
  searchable?: boolean;
  testID?: string;
  /** A line between groups, above each group's first row. */
  groupDivider?: boolean;
  onChange: (value: string) => void;
}) {
  const current = () => props.options.find((o) => o.value === props.value);
  const fontOf = (value: string | null) => props.options.find((o) => o.value === value)?.font;
  const shown = () => props.value ?? props.placeholder ?? null;
  return (
    <BaseSelect
      testID={props.testID}
      items={props.options.map((o) => ({ value: o.value, title: o.label, group: o.group }))}
      value={props.value}
      searchable={props.searchable}
      searchPlaceholder="Search…"
      searchAccessibilityLabel={`Search ${props.label}`}
      accessibilityLabel={props.label}
      // The pane is at the window's right edge: a wider list grows to the left.
      align="end"
      offset={4}
      cover={false}
      onChange={({ value }) => value !== null && props.onChange(value)}
      popupClass="max-h-72 rounded-lg border border-border bg-popover p-1 shadow-md"
      itemClass="cursor-pointer rounded-md px-2.5 py-1 text-xs text-popover-foreground hover:bg-row-hover focus:bg-row-hover"
      searchClass="mb-1 h-7 rounded-md border border-input bg-field px-2 text-xs text-foreground"
      renderGroup={() =>
        props.groupDivider ? <View class="mx-1 my-1 h-px bg-border" /> : <View class="h-0" />
      }
      renderItem={(entry: SelectEntry) => (
        <View class="flex-row items-center gap-1.5">
          <If when={props.options.find((o) => o.value === entry.value)?.color}>
            <Swatch color={props.options.find((o) => o.value === entry.value)?.color} />
          </If>
          <Text
            class="text-xs text-popover-foreground"
            style={fontOf(entry.value) ? { fontFamily: `'${fontOf(entry.value)!.replace(/'/g, "")}'` } : undefined}
          >
            {entry.title}
          </Text>
          <View class="flex-1" />
          <If when={entry.value === props.value}>
            <Icon name="check" size={12} />
          </If>
        </View>
      )}
      trigger={
        <View class="h-7 cursor-pointer flex-row items-center gap-1.5 rounded-lg border border-input bg-field px-2.5">
          <If when={current()?.color}>
            <Swatch color={current()?.color} />
          </If>
          <Text
            class={`line-clamp-1 min-w-0 flex-1 text-xs text-foreground`}
            style={fontOf(shown()) ? { fontFamily: `'${fontOf(shown())!.replace(/'/g, "")}'` } : undefined}
          >
            {current()?.label ?? props.value ?? props.placeholder ?? ""}
          </Text>
          <Icon name="selector" size={12} />
        </View>
      }
    />
  );
}

/** The control for one entry of Core's property tables. */
export function ValueInput(props: {
  def: PrintPropDef<never, never>;
  value: PrintValue;
  colors: Record<string, PrintColor>;
  onChange: (value: PrintValue) => void;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const def = untracked(() => props.def);
  switch (def.type) {
    case "number":
      return (
        <NumberField
          label={def.label}
          value={props.value as number}
          min={def.min}
          max={def.max}
          step={def.step}
          unit={def.unit}
          onChange={(v) => props.onChange(v)}
          onFocus={props.onFocus}
          onBlur={props.onBlur}
        />
      );
    case "enum":
      // Two or three short choices read at a glance; more go in a list.
      return def.options.length <= 3 && def.options.reduce((n, o) => n + o.label.length, 0) <= 16 ? (
        <Segmented
          name={def.label}
          size="xs"
          value={props.value as string}
          options={def.options.map((o) => ({ value: o.value, label: o.label }))}
          onChange={(v) => props.onChange(v)}
        />
      ) : (
        <ListField
          label={def.label}
          value={props.value as string}
          options={def.options.map((o) => ({ value: o.value, label: o.label }))}
          onChange={(v) => props.onChange(v)}
        />
      );
    case "bool":
      return <SmallSwitch label={def.label} checked={props.value as boolean} onChange={(v) => props.onChange(v)} />;
    case "color":
      return (
        <ListField
          label={def.label}
          value={props.value as string}
          options={[
            ...(def.none ? [{ value: "none", label: def.none }] : []),
            ...Object.entries(props.colors).map(([value, c]) => ({ value, label: c.name, color: c })),
          ]}
          onChange={(v) => props.onChange(v)}
        />
      );
    case "text":
      return (
        <TextInputField
          label={def.label}
          value={props.value as string}
          multiline={Boolean(def.lines)}
          onChange={(v) => props.onChange(v)}
        />
      );
  }
}

/** A row that opens something in Selection. */
export function LinkRow(props: { label: string; onPress: () => void; glide?: Glide }) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      onPress={() => props.onPress()}
      class={`min-h-9 flex-row items-center justify-between rounded-md ${props.glide ? ROW_PRESS : "hover:bg-hover"}`}
      style={PRESS}
      {...props.glide?.row(() => props.label)}
    >
      <If when={props.glide}>
        <GlideFill glide={props.glide!} id={props.label} class="rounded-md bg-hover" />
      </If>
      <Text class={`text-[13px] text-foreground`}>{props.label}</Text>
      <Icon name="chevron-right" size={12} />
    </Pressable>
  );
}
