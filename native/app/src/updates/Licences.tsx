/**
 * The third-party licences the app ships (`scripts/gen-notices.mjs`), bundled by
 * the `?url` import: a page inside About, not a dialog over the dialog.
 */
import { plainError } from "@orthodox-prayer-toolkit/editor/session/plainError";
import notices from "../../THIRD_PARTY_NOTICES.txt?url";
import { List, signal, Text, View } from "nsh";
import { Button, IconButton } from "../ui/Button";
import { toast } from "../ui/Feedback";

type Line = { at: number; text: string };

/** The page's lines while it shows, else null. */
export const licenses = signal<Line[] | null>(null);

async function show(): Promise<void> {
  try {
    const file = await fetch(notices);
    if (!file.ok) throw new Error(`Status ${file.status}`);
    // The file's own title and the line under it: the page has a header.
    const lines = (await file.text()).split("\n").slice(2);
    // An empty line still takes its height.
    licenses.set(lines.map((text, at) => ({ at, text: text || " " })));
  } catch (error) {
    toast({ color: "accent", title: "Could not open the licenses", message: plainError(error, "No permission to read them.") });
  }
}

export function LicensesButton() {
  return (
    <View class="flex-row">
      <Button variant="subtle" size="xs" testID="licences" onPress={() => void show()}>
        Third-party licenses
      </Button>
    </View>
  );
}

export function LicensesPage() {
  return (
    <View class="min-h-0 flex-1">
      <View class="flex-row items-center gap-1.5 px-3 pb-1 pt-3">
        <IconButton icon="chevron-left" label="Back to About" testID="licences-back" onPress={() => licenses.set(null)} />
        <Text role="header" class="text-sm font-semibold text-foreground">
          Third-party licenses
        </Text>
      </View>
      <List each={licenses() ?? []} keyExtractor={(line) => String(line.at)} estimatedItemSize={16} class="flex-1">
        {(line) => <Text class="px-4 font-mono text-xs text-popover-foreground">{line().text}</Text>}
      </List>
    </View>
  );
}
