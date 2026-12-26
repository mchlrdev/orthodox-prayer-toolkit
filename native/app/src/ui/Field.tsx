/** Text fields with Mantine's label, description and error lines. */
import { signal, Text, View, type InputRef, type JSX } from "nsh";
import { Input } from "nsh/base";
import { COLORS } from "./motion";
import { Icon, type IconName } from "./Icon";

export function Label(props: { children: string; required?: boolean; class?: string; size?: "find" | "xs" | "sm" }) {
  const type = () => (props.size === "xs" ? "text-xs leading-[18.6px]" : "text-sm leading-[21.7px]");
  return (
    <View class={`flex-row gap-1 ${props.class ?? ""}`}>
      <Text class={`font-medium text-foreground ${type()}`}>{props.children}</Text>
      <If when={props.required}>
        <Text class={`font-medium text-destructive ${type()}`}>*</Text>
      </If>
    </View>
  );
}

export function FieldFrame(props: {
  label?: string;
  description?: string;
  error?: string | null;
  required?: boolean;
  size?: "find" | "xs" | "sm";
  class?: string;
  children: JSX.Element;
}) {
  return (
    <View class={props.class ?? ""}>
      <If when={props.label}>
        {/* Mantine's input label is an inline block in a line of the root font: 24.8 tall. */}
        <View class={`h-[24.8px] justify-end ${props.size === "xs" ? "pb-[1.5px]" : "pb-px"}`}>
          <Label required={props.required} size={props.size}>{props.label!}</Label>
        </View>
      </If>
      <If when={props.description}>
        <Text class="text-xs leading-[14.4px] text-muted-foreground">{props.description}</Text>
      </If>
      {/* Mantine: the input follows the label, 5 under a description. */}
      <View class={props.description ? "mt-[3px]" : ""}>{props.children}</View>
      <If when={props.error}>
        <Text role="alert" class="mt-1 text-xs text-destructive">
          {props.error}
        </Text>
      </If>
    </View>
  );
}

export function TextField(props: {
  label?: string;
  /** Accessible name when there is no visible label. */
  name?: string;
  description?: string;
  error?: string | null;
  required?: boolean;
  value: string;
  placeholder?: string;
  /** "find" is the 28-point field of the find bar. */
  size?: "find" | "xs" | "sm";
  icon?: IconName;
  right?: JSX.Element;
  multiline?: boolean;
  rows?: number;
  autoFocus?: boolean;
  selectTextOnFocus?: boolean;
  disabled?: boolean;
  class?: string;
  testID?: string;
  ref?: (input: InputRef) => void;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  onBlur?: () => void;
  onFocus?: () => void;
  onKey?: (key: string) => void;
}) {
  const focused = signal(false);
  let input: InputRef | undefined;
  const height = () => (props.multiline ? (props.rows ?? 3) * 20 + 16 : props.size === "find" ? 28 : props.size === "xs" ? 30 : 36);
  return (
    <FieldFrame
      label={props.label}
      description={props.description}
      error={props.error}
      required={props.required}
      size={props.size}
      class={props.class}
    >
      <View
        class={`flex-row gap-2 rounded-lg border bg-field ${props.disabled ? "cursor-default" : "cursor-text"} ${props.size === "find" ? "pl-[7px] pr-3" : "px-3"} ${props.multiline ? "items-start py-2" : "items-center"} ${props.error ? "border-destructive" : focused() ? "border-primary" : "border-input"} ${props.disabled ? "opacity-60" : ""}`}
        style={{ ...COLORS, height: height() }}
        // The frame around the text belongs to the field, as on the web.
        onMouseUp={() => {
          if (!props.disabled && !props.right && !focused()) input?.focus();
        }}
      >
        <If when={props.icon}>
          <Icon name={props.icon!} size={14} />
        </If>
        <Input
          ref={(node: InputRef) => {
            input = node;
            props.ref?.(node);
          }}
          testID={props.testID}
          value={props.value}
          placeholder={props.placeholder}
          multiline={props.multiline}
          // As on the web: Enter leaves the field focused.
          submitBehavior={props.multiline ? "newline" : "submit"}
          autoFocus={props.autoFocus}
          selectTextOnFocus={props.selectTextOnFocus}
          readonly={props.disabled}
          autoCorrect={false}
          accessibilityLabel={props.label ?? props.name ?? props.placeholder}
          onChange={({ value }) => props.onChange(value)}
          onSubmit={() => props.onSubmit?.()}
          onKeyPress={({ key }) => props.onKey?.(key)}
          onFocus={() => {
            focused.set(true);
            props.onFocus?.();
          }}
          onBlur={() => {
            focused.set(false);
            props.onBlur?.();
          }}
          class={`min-w-0 flex-1 text-foreground placeholder:text-muted-foreground ${props.size === "xs" ? "text-xs" : "text-sm"} ${props.multiline ? "h-full" : ""}`}
        />
        {props.right}
      </View>
    </FieldFrame>
  );
}
