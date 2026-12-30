/** Mantine's Select on nsh/base: popup, keyboard, typeahead and search. */
import { signal, Text, View } from "nsh";
import { Select as BaseSelect, type SelectEntry } from "nsh/base";
import { FieldFrame } from "./Field";
import { Icon } from "./Icon";
import { fitsAbove } from "./Menu";

/** `font`: the family its label is shown in (a font picker's own names). */
export type Option = { value: string; label: string; font?: string };

const family = (font: string | undefined) =>
  font ? { fontFamily: `'${font.replace(/'/g, "")}'` } : undefined;

export function Select(props: {
  label?: string;
  name?: string;
  value: string | null;
  options: Option[];
  placeholder?: string;
  searchable?: boolean;
  clearable?: boolean;
  size?: "xs" | "sm";
  /** false: a field that takes a name (the original's Autocomplete). */
  chevron?: boolean;
  disabled?: boolean;
  class?: string;
  testID?: string;
  /** What was typed into the search field. */
  onChange: (value: string | null) => void;
}) {
  const name = () => props.label ?? props.name ?? props.placeholder ?? "Select";
  const current = () => props.options.find((o) => o.value === props.value);
  const xs = () => props.size === "xs";
  // As Mantine: the clear cross takes the chevron's place.
  const cleared = () => props.clearable === true && current() !== undefined;
  const above = signal(false);
  return (
    <FieldFrame label={props.label} size={props.size} class={props.class}>
      <BaseSelect
        testID={props.testID}
        class="rounded-lg focus-visible:ring-2 focus-visible:ring-ring"
        items={props.options.map((o) => ({ value: o.value, title: o.label}))}
        value={props.value}
        searchable={props.searchable}
        searchPlaceholder="Search…"
        searchAccessibilityLabel={`Search ${name()}`}
        cleanable={props.clearable}
        disabled={props.disabled}
        accessibilityLabel={name()}
        offset={4}
        placement={above() ? "top" : "bottom"}
        onPosition={({ placement, bounds }) => {
          if (fitsAbove(placement, bounds, 4, xs() ? 30 : 36)) above.set(true);
        }}
        onClose={() => above.set(false)}
        cover={false}
        onChange={({ value }) => props.onChange(value)}
        popupClass="max-h-72 rounded-lg border border-border bg-popover p-1 shadow-md"
        itemClass="cursor-pointer rounded-md px-3 py-1.5 text-sm text-popover-foreground hover:bg-row-hover focus:bg-row-hover"
        searchClass="cursor-text mb-1 h-8 rounded-md border border-input bg-field px-2 text-sm text-foreground"
        clearButtonClass={`cursor-pointer absolute right-2 size-[22px] items-center justify-center rounded-md hover:bg-hover ${xs() ? "top-1" : "top-[7px]"}`}
        clearButton={<Icon name="x" size={12} />}
        clearButtonAccessibilityLabel={`Clear ${name()}`}
        renderItem={(entry: SelectEntry) => (
          <View class="flex-row items-center justify-between gap-3">
            <Text
              class="text-sm text-popover-foreground"
              style={family(props.options.find((o) => o.value === entry.value)?.font)}
            >
              {entry.title}
            </Text>
            <If when={entry.value === props.value}>
              <Icon name="check" size={14} class="tint-muted-foreground" />
            </If>
          </View>
        )}
        trigger={
          <View
            class={`flex-row items-center gap-2 rounded-lg border border-input bg-field ${props.disabled ? "cursor-default" : "cursor-pointer"} ${xs() ? "h-[30px] px-2.5" : "h-9 px-3"} ${props.disabled ? "opacity-60" : ""}`}
          >
            <Text
              class={`line-clamp-1 min-w-0 flex-1 ${xs() ? "text-xs" : "text-sm"} ${current() ? "text-foreground" : "text-muted-foreground"}`}
              style={family(current()?.font)}
            >
              {current()?.label ?? props.placeholder ?? ""}
            </Text>
            <If when={!cleared() && props.chevron !== false}>
              <Icon name="selector" size={xs() ? 12 : 14} />
            </If>
          </View>
        }
      />
    </FieldFrame>
  );
}
