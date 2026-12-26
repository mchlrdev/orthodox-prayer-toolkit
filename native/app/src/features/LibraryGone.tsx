/** The open Library's folder is not there: said above whatever is shown. */
import { Text, View } from "nsh";
import { LIBRARY_GONE_MESSAGE } from "@orthodox-prayer-toolkit/core";
import { session } from "../app/store";
import { openLibrary } from "../app/commands";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";

export function LibraryGone() {
  return (
    // As the header below it is coloured; clear of the sidebar buttons, which sit in these corners when a sidebar is away.
    <View class="shrink-0 bg-glass px-8 pt-2.5">
      <View role="alert" testID="library-gone" class="flex-row flex-wrap items-center gap-2.5 rounded-lg bg-brand-soft p-2.5">
        <Icon name="alert-triangle" size={16} class="tint-brand" />
        <Text class="min-w-0 flex-1 text-sm font-bold text-brand">{LIBRARY_GONE_MESSAGE}</Text>
        <View class="flex-row gap-1.5">
          <Button size="compact" testID="retry-library" onPress={() => void session().retryLibrary()}>
            Try again
          </Button>
          <Button size="compact" variant="light" testID="gone-open-library" onPress={openLibrary}>
            Open library…
          </Button>
        </View>
      </View>
    </View>
  );
}
