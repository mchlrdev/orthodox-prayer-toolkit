import { Text, View } from "nsh";

/** A download's progress; without a known size only the label moves. */
export function ProgressBar(props: { fraction: number | null; label: string }) {
  return (
    <View class="gap-1">
      <View class="h-1.5 overflow-hidden rounded-full bg-hover-strong">
        <View class="h-1.5 rounded-full bg-brand" style={{ width: `${Math.round((props.fraction ?? 0) * 100)}%` }} />
      </View>
      <Text testID="update-progress" class="text-xs text-muted-foreground">
        {props.label}
      </Text>
    </View>
  );
}
