/**
 * "Change language…" and "Remove <language>…" of the draft, from the menu that
 * names the language shown.
 */
import { effect, signal, untracked } from "nsh";
import { variantName } from "@orthodox-prayer-toolkit/editor/languageName";
import { variantKey, type ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { Button } from "../ui/Button";
import { ConfirmDialog, Modal } from "../ui/Modal";
import { LanguagePicker } from "../features/forms/LanguagePicker";
import { editLanguage, imports, pickImport } from "./store";
import { libraryVariants } from "./ui";

export function LanguageDialog() {
  const draft = pickImport((s) => s.draft.draft);
  const library = libraryVariants();
  const variant = () => draft()?.variants.find((v) => v.key === editLanguage()?.key) ?? null;
  const open = (what: "change" | "remove") => variant() !== null && editLanguage()?.what === what;
  const close = () => editLanguage.set(null);

  /** What the field says; null while it is incomplete or taken. */
  const picked = signal<ActiveVariant | null>(null);
  effect(() => {
    if (editLanguage()) untracked(() => picked.set(null));
  });
  const chosen = (): ActiveVariant | null => {
    const value = picked();
    const own = variant();
    return value && own && variantKey(value) !== variantKey(own) ? value : null;
  };
  const change = () => {
    const to = chosen();
    const key = untracked(editLanguage)?.key;
    if (!to || !key) return;
    imports().draft.apply([{ op: "setVariantMeta", variant: key, patch: { lang: to.lang, variant: to.variant } }]);
    close();
  };
  const name = () => (variant() ? variantName(variant()!, draft()?.variants) : "");

  return (
    <>
      <Modal
        open={open("change")}
        title="Change language"
        onClose={close}
        footerFlush
        footerGap="xs"
        footer={
          <>
            <Button onPress={close}>
              Cancel
            </Button>
            <Button variant="filled" testID="change-language" disabled={!chosen()} onPress={change}>
              Change language
            </Button>
          </>
        }
      >
        <If when={open("change")}>
          <LanguagePicker
            edits
            testID="language-choice"
            library={library()}
            taken={draft()!.variants.filter((v) => v.key !== editLanguage()!.key)}
            value={{ lang: variant()!.lang, variant: variant()!.variant }}
            onChange={(value) => picked.set(value)}
          />
        </If>
      </Modal>
      <ConfirmDialog
        open={open("remove")}
        title={`Remove ${name()}?`}
        message="Its text is removed from this import. Undo brings it back."
        confirmLabel={`Remove ${name()}`}
        onClose={close}
        onConfirm={() => {
          const key = untracked(editLanguage)?.key;
          close();
          if (key) imports().draft.apply([{ op: "removeVariant", variant: key }]);
        }}
      />
    </>
  );
}
