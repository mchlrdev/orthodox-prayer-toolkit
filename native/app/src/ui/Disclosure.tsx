/** The line that folds away what few need ("Advanced", "More details"). */
import { Text } from "nsh";
import { Icon } from "./Icon";
import { Pressable } from "./Pressable";

export function Disclosure(props: { label: string; open: boolean; testID: string; onToggle: () => void }) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ expanded: props.open }}
      onPress={() => props.onToggle()}
      class="flex-row items-center gap-1 self-start rounded-md"
    >
      <Icon name={props.open ? "chevron-down" : "chevron-right"} size={12} />
      <Text class="text-xs font-medium text-muted-foreground">{props.label}</Text>
    </Pressable>
  );
}
