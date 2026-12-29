/** A new translation of the open Prayer: code, edition and title; its column opens at once. */
import { effect, signal, untracked, View } from "nsh";
import type { ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { Button } from "../../ui/Button";
import { Modal } from "../../ui/Modal";
import { pick, session } from "../../app/store";
import { newTranslationOpen } from "../../app/ui";
import { addTranslation } from "../forms/addTranslation";
import { LanguageFields } from "../forms/LanguageFields";
import { TitleField } from "../forms/TitleField";

export function NewTranslationDialog() {
  const taken = pick((s) => s.draft?.variants ?? []);
  const chosen = signal<ActiveVariant | null>(null);
  const title = signal("");
  effect(() => {
    if (newTranslationOpen())
      untracked(() => {
        chosen.set(null);
        title.set(session().draft?.variants[0]?.title ?? "");
      });
  });
  const ready = () => chosen() !== null && title().trim() !== "";
  const add = () => {
    const ref = untracked(chosen);
    if (!ref || !untracked(ready)) return;
    newTranslationOpen.set(false);
    addTranslation(ref, untracked(title));
  };
  return (
    <Modal
      open={newTranslationOpen()}
      title="Add translation"
      size="sm"
      footerFlush
      footerGap="xs"
      onClose={() => newTranslationOpen.set(false)}
      footer={
        <>
          <Button onPress={() => newTranslationOpen.set(false)}>Cancel</Button>
          <Button variant="filled" testID="new-translation-add" disabled={!ready()} onPress={add}>
            Add translation
          </Button>
        </>
      }
    >
      <If when={newTranslationOpen()}>
        <View class="gap-2.5">
          <LanguageFields testID="new-translation" edition="standard" autoFocus taken={taken()} onChange={(ref) => chosen.set(ref)} />
          <TitleField value={title()} onChange={(v) => title.set(v)} onSubmit={add} />
        </View>
      </If>
    </Modal>
  );
}
