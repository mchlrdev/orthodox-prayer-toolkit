/**
 * "Only this" or "All N like it", above a choice in an Import draft's preview,
 * with a few of the other texts to show what "like it" means.
 */
import { Text, View } from "nsh";
import type { KindGroupScope } from "@orthodox-prayer-toolkit/editor/prayerEdit/editorEdits";
import { PRESS } from "../ui/motion";
import { Pressable } from "../ui/Pressable";

export function ScopeSwitch(props: {
  scope: Pick<KindGroupScope, "blockLabel" | "count" | "samples">;
  /** "All like it" is chosen. */
  group: boolean;
  onChange: (group: boolean) => void;
}) {
  const side = (group: boolean, label: () => string) => (
    <Pressable
      testID={group ? "scope:group" : "scope:block"}
      accessibilityLabel={label()}
      accessibilityState={{ checked: props.group === group }}
      onPress={() => props.onChange(group)}
      class={`flex-1 items-center rounded-[5px] py-1 ${props.group === group ? "bg-popover shadow-sm" : "hover:bg-hover"}`}
      style={PRESS}
    >
      <Text class={`text-[11px] ${props.group === group ? "text-foreground" : "text-muted-foreground"}`}>{label()}</Text>
    </Pressable>
  );
  return (
    <View class="pb-0.5">
      <View accessibilityLabel="Apply to" class="flex-row rounded-md bg-hover-strong p-0.5">
        {side(false, () => props.scope.blockLabel)}
        {side(true, () => `All ${props.scope.count} like it`)}
      </View>
      <If when={props.group && props.scope.samples.length > 0}>
        <Text class="line-clamp-1 px-2.5 pt-1 text-[11px] text-muted-foreground">
          {props.scope.samples.map((t) => `“${t}”`).join(", ")}
        </Text>
      </If>
    </View>
  );
}
