import { Text, View } from "nsh";

/**
 * The bubble of a tooltip (Mantine's dark chip in both appearances). A plain
 * view, not nsh's `Tooltip`: one of those per button cost the print view about
 * 12 ms to mount, for a fade.
 */
export function Tip(props: { children: string }) {
  return (
    <View class="antialiased max-w-80 rounded-sm bg-foreground px-2.5 py-1 shadow-md">
      <Text class="text-xs text-background">{props.children}</Text>
    </View>
  );
}
