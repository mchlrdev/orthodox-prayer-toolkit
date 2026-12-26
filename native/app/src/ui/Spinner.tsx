import { View } from "nsh";

/** A turning ring while something runs. */
export function Spinner(props: { size?: number; class?: string }) {
  return (
    <View
      accessibilityLabel="Loading"
      class={`animate-spin rounded-full border-2 border-muted-foreground border-t-transparent ${props.class ?? ""}`}
      style={{ width: props.size ?? 16, height: props.size ?? 16 }}
    />
  );
}
