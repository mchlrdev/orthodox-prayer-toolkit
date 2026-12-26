/** Buttons as the app's Mantine theme draws them. */
import { Text, View, type JSX, type ViewRef } from "nsh";
import { Pressable } from "./Pressable";
import { Icon, type IconName } from "./Icon";
import { Tip } from "./Tip";
import { Spinner } from "./Spinner";
import { PRESS } from "./motion";

export type ButtonVariant = "default" | "filled" | "accent" | "subtle" | "light" | "tonal" | "danger" | "outline";
export type ButtonSize = "compact" | "compact-sm" | "xs" | "sm";

const BOX: Record<ButtonVariant, string> = {
  default: "border border-border bg-card hover:bg-hover dark:bg-transparent dark:hover:bg-hover",
  filled: "border border-transparent bg-primary hover:opacity-90",
  accent: "border border-transparent bg-brand-strong hover:opacity-90",
  subtle: "border border-transparent hover:bg-hover",
  light: "border border-transparent bg-brand-soft hover:opacity-80",
  // Mantine's "light" in the neutral colour ("Add field").
  tonal: "border border-transparent bg-hover-strong hover:opacity-80",
  // Subtle in the accent colour ("Remove").
  danger: "border border-transparent hover:bg-brand-soft",
  // Mantine's "outline" in the accent colour ("Discard all").
  outline: "border border-brand-strong hover:bg-brand-soft",
};
const LABEL: Record<ButtonVariant, string> = {
  default: "text-foreground",
  filled: "text-primary-foreground",
  accent: "text-white",
  subtle: "text-foreground",
  light: "text-brand",
  tonal: "text-foreground",
  danger: "text-brand",
  outline: "text-brand",
};
const TINT: Record<ButtonVariant, string> = {
  default: "tint-foreground",
  filled: "tint-primary-foreground",
  accent: "tint-white",
  subtle: "tint-foreground",
  light: "tint-brand",
  tonal: "tint-foreground",
  danger: "tint-brand",
  outline: "tint-brand",
};
const SIZE: Record<ButtonSize, string> = {
  compact: "h-6 rounded-md",
  "compact-sm": "h-[26px] rounded-md",
  xs: "h-[30px] rounded-lg",
  sm: "h-9 rounded-lg",
};
const PAD: Record<ButtonSize, string> = { compact: "px-2", "compact-sm": "px-2", xs: "px-3.5", sm: "px-[18px]" };
/** Mantine narrows the padding on the side of a leading icon to two thirds. */
const PAD_ICON: Record<ButtonSize, string> = { compact: "pl-1.5 pr-2", "compact-sm": "pl-1.5 pr-2", xs: "pl-[9px] pr-3.5", sm: "pl-3 pr-[18px]" };
/** The original's `leftSection` icons. */
const ICON_SIZE: Record<ButtonSize, number> = { compact: 12, "compact-sm": 12, xs: 14, sm: 16 };
const FONT: Record<ButtonSize, string> = { compact: "text-xs", "compact-sm": "text-sm", xs: "text-xs", sm: "text-sm" };

export function Button(props: {
  children: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  class?: string;
  testID?: string;
  /** What screen readers hear, where the words on it do not say which one. */
  label?: string;
  /** The pointer or the focus went elsewhere. */
  onLeave?: () => void;
  onPress: () => void;
  ref?: (node: ViewRef) => void;
}) {
  const variant = () => props.variant ?? "default";
  const size = () => props.size ?? "sm";
  const off = () => props.disabled || props.loading;
  return (
    <Pressable
      ref={props.ref}
      testID={props.testID}
      disabled={off()}
      busy={props.loading}
      accessibilityLabel={props.label ?? props.children}
      onPress={() => props.onPress()}
      onMouseLeave={() => props.onLeave?.()}
      onFocusOut={() => props.onLeave?.()}
      class={`flex-row items-center justify-center gap-1.5 shrink-0 ${props.icon ? PAD_ICON[size()] : PAD[size()]} active:scale-[0.97] ${SIZE[size()]} ${off() ? "bg-disabled border border-transparent" : BOX[variant()]} ${props.class ?? ""}`}
      style={PRESS}
    >
      <If when={props.loading}>
        <Spinner size={12} />
      </If>
      <If when={props.icon && !props.loading}>
        <Icon name={props.icon!} size={ICON_SIZE[size()]} class={off() ? "tint-disabled-foreground" : TINT[variant()]} />
      </If>
      <Text class={`font-semibold ${FONT[size()]} ${off() ? "text-disabled-foreground" : LABEL[variant()]}`}>{props.children}</Text>
    </Pressable>
  );
}

export function IconButton(props: {
  icon: IconName;
  label: string;
  /** Shown as a tooltip; the label when `true`. */
  tip?: string | boolean;
  size?: number;
  iconSize?: number;
  disabled?: boolean;
  /** Toggled on (accent wash), as Mantine's `variant="light"`. */
  pressed?: boolean;
  /** Icon colour class. */
  tint?: string;
  class?: string;
  testID?: string;
  onPress?: () => void;
  children?: JSX.Element;
}) {
  const tipText = () => (props.tip === true ? props.label : typeof props.tip === "string" ? props.tip : null);
  return (
    <Pressable
      testID={props.testID}
      disabled={props.disabled}
      accessibilityLabel={props.label}
      accessibilityState={props.pressed === undefined ? undefined : { pressed: props.pressed }}
      onPress={() => props.onPress?.()}
      tooltip={tipText() ? <Tip>{tipText()!}</Tip> : undefined}
      class={`items-center justify-center shrink-0 rounded-lg active:scale-[0.94] disabled:opacity-40 ${props.pressed ? "bg-brand-soft" : "hover:bg-hover"} ${props.class ?? ""}`}
      // A small glyph keeps a target of 24.
      style={{ ...PRESS, width: Math.max(24, props.size ?? 28), height: Math.max(24, props.size ?? 28) }}
    >
      <Icon
        name={props.icon}
        size={props.iconSize ?? 16}
        class={props.pressed ? "tint-brand" : (props.tint ?? "tint-muted-foreground")}
      />
      {props.children}
    </Pressable>
  );
}

export function Row(props: { children: JSX.Element; class?: string }) {
  return <View class={`flex-row items-center gap-2 ${props.class ?? ""}`}>{props.children}</View>;
}
