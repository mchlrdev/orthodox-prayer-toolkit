/** A small quiet "?" beside a field that needs a sentence of explanation. */
import { Text, View } from "nsh";
import { Pressable } from "./Pressable";
import { Tip } from "./Tip";

export function HelpTip(props: { text: string; testID?: string }) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityLabel={`Help: ${props.text}`}
      tooltip={<Tip>{props.text}</Tip>}
      class="shrink-0 rounded-full"
    >
      <View class="size-4 items-center justify-center rounded-full border border-border">
        <Text class="text-[10px] leading-none text-muted-foreground">?</Text>
      </View>
    </Pressable>
  );
}
