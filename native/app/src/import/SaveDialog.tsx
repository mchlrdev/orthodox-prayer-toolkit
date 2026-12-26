/** "Save to Library" (ImportSaveModal.tsx): the form of a new Prayer, filled from the draft. */
import { shownMeta } from "@orthodox-prayer-toolkit/editor/prayerEdit/variants";
import { effect, Text, untracked, View } from "nsh";
import { variantName } from "@orthodox-prayer-toolkit/editor/languageName";
import { draftChecks, importDefaults } from "@orthodox-prayer-toolkit/core";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Modal } from "../ui/Modal";
import { createPrayerForm, PrayerForm } from "../features/forms/PrayerForm";
import { pickImport, saveImport, saveOpen, saving } from "./store";
import { unfinishedNote } from "@orthodox-prayer-toolkit/import/builtInModel/useFirstDraft";

export function SaveDialog() {
  const draft = pickImport((s) => s.draft.draft);
  const unfinished = pickImport((s) => unfinishedNote(s.firstDraft));
  const open = () => saveOpen() && draft() !== null;
  const form = createPrayerForm();
  const variants = () => draft()?.variants ?? [];
  /** What the files held and the Prayer lacks: said before it is saved. */
  const unread = () => {
    const d = draft();
    return d ? draftChecks(d).unread.map(({ source, note }) => ({
      id: source.id, text: d.sources.length > 1 ? `${source.name}: ${note}` : note,
    })) : [];
  };

  // Filled once per opening; later draft changes are this dialog's own.
  let wasOpen = false;
  effect(() => {
    const now = open();
    untracked(() => {
      if (now && !wasOpen) {
        const d = draft()!;
        const defaults = importDefaults(d);
        const meta = (v: typeof defaults.variants[number]) => ({
          title: v.title,
          license: shownMeta("license", v.license),
          source: shownMeta("source", v.source),
        });
        form.reset({
          values: {
            id: d.meta.id || null,
            type: defaults.type,
            tone: d.meta.tone == null ? "" : String(d.meta.tone),
            book: d.meta.book ?? "",
            occasion: d.meta.occasion ?? "",
          },
          languages: Object.fromEntries(defaults.variants.map((v) => [v.key, meta(v)])),
        });
      }
      wasOpen = now;
    });
  });

  const submit = () => {
    if (saving() || !form.check()) return;
    void saveImport(
      { meta: form.meta(), variants: Object.fromEntries(variants().map((v) => [v.key, form.stored(v.key)])) },
      (problem) => form.problem.set(problem),
    );
  };

  return (
    <Modal
      open={open()}
      title="Save to Library"
      size="lg"
      locked={saving()}
      onClose={() => saveOpen.set(false)}
      footer={
        <>
          <Button disabled={saving()} onPress={() => saveOpen.set(false)}>
            Cancel
          </Button>
          <Button variant="filled" testID="import-save" loading={saving()} onPress={submit}>
            {form.problem() ? "Try again" : "Save"}
          </Button>
        </>
      }
    >
      <If when={unfinished()}>
        <Text testID="save-unchecked" class="pb-3 text-xs text-muted-foreground">{unfinished() ?? ""}</Text>
      </If>
      <Each of={unread()} key={(n) => n.id}>
        {(note) => (
          <View testID="save-unread-pages" class="flex-row items-center gap-1.5 pb-3">
            <Icon name="alert-triangle" size={12} class="tint-brand" />
            <Text class="text-xs text-foreground">{note().text}</Text>
          </View>
        )}
      </Each>
      <If when={open()}>
        <PrayerForm
          form={form}
          name="save"
          languages={variants().map((v) => ({ key: v.key, label: variantName(v, variants()) }))}
          onSubmit={submit}
        />
      </If>
    </Modal>
  );
}
