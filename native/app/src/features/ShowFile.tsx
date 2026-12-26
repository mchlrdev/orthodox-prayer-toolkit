/** "Show in Finder" for a file of the open Library. */
import { Button } from "../ui/Button";
import { session } from "../app/store";
import { api } from "../platform/api";
import { isMac } from "../platform/shortcut";

export function ShowFile(props: { path: string; size?: "xs" | "compact" }) {
  return (
    <Button size={props.size ?? "compact"} testID="show-file" onPress={() => void api.showItem(`${session().library?.root}/${props.path}`)}>
      {isMac ? "Show in Finder" : "Show in folder"}
    </Button>
  );
}
