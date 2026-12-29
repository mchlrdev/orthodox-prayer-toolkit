/** App settings: the Assistant's switch, and its model while it is on. */
import { View } from "nsh";
import { assistantOn, libraryPane } from "../../app/ui";
import { sidebarMode } from "../../import/ui";
import { stopBuiltInModel } from "../../platform/importHost";
import { Switch } from "../../ui/Choice";
import { BuiltInModel } from "./BuiltInModel";

function turn(on: boolean): void {
  assistantOn.set(on);
  if (on) return;
  sidebarMode.set("library");
  libraryPane.set("library");
  stopBuiltInModel();
}

export function Assistant() {
  return (
    <View class="gap-4">
      <Switch testID="assistant-on" label="Assistant" checked={assistantOn()} onChange={turn} />
      <If when={assistantOn()}>
        <BuiltInModel />
      </If>
    </View>
  );
}
