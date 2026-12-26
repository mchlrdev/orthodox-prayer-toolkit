/** New prayer (NewPrayerModal.tsx): the same form as saving an import. */
import { computed, effect, signal, untracked, View } from "nsh";
import { variantName } from "@orthodox-prayer-toolkit/editor/languageName";
import { variantKey } from "@orthodox-prayer-toolkit/editor/variant";
import { Button } from "../../ui/Button";
import { Checkbox } from "../../ui/Choice";
import { TextField } from "../../ui/Field";
import { Modal } from "../../ui/Modal";
import { Select } from "../../ui/Select";
import { painted } from "../../platform/readers";
import { notDone, pick, session, stillHere } from "../../app/store";
import { libraryVariants } from "../../import/ui";
import { createPrayerForm, PrayerForm } from "../forms/PrayerForm";
import { LanguagePicker } from "../forms/LanguagePicker";

// Not a valid template id (slug), so it cannot collide.
const NO_TEMPLATE = "__none__";

export function NewPrayerDialog() {
  const prayer = pick((s) => (s.createVariant ? s.createDraft : null));
  const templates = pick((s) => s.templates);
  const templateId = pick((s) => s.createTemplateId);
  const busy = pick((s) => s.createBusy);
  const form = createPrayerForm();
  const library = libraryVariants();
  const open = computed(() => prayer() !== null);
  /** "Other language…" without a code yet: nothing to create in. */
  const noLanguage = signal(false);
  effect(() => {
    if (!open()) return;
    untracked(() => {
      noLanguage.set(false);
      form.reset({ languages: { main: { title: "", source: "", license: "" } } });
    });
  });

  const variant = () => prayer()!.variants[0]!;
  const patchDraft = (patch: (current: ReturnType<typeof variant>) => ReturnType<typeof variant>) => {
    const current = untracked(prayer)!;
    session().setCreateDraft({ ...current, variants: [patch(current.variants[0]!)] });
  };

  const create = async () => {
    if (busy() || noLanguage() || !form.check()) return;
    const draft = untracked(prayer)!;
    const meta = form.meta();
    const description = draft.description?.trim();
    session().setCreateDraft({
      ...draft,
      id: meta.id,
      type: meta.type,
      tone: meta.tone ?? null,
      book: meta.book || undefined,
      occasion: meta.occasion || undefined,
      description: description || undefined,
      variants: [{ ...draft.variants[0]!, ...form.stored("main") }],
    });
    // The busy button shows before the writing holds this thread.
    const still = stillHere("library");
    await painted();
    const why = still();
    if (why) return notDone("Prayer not made", why);
    await session().commitCreatePrayer((problem) => form.problem.set(problem));
  };

  return (
    <Modal
      open={open()}
      title="New prayer"
      size="lg"
      locked={busy()}
      onClose={() => session().cancelCreatePrayer()}
      footer={
        <>
          <Button disabled={busy()} onPress={() => session().cancelCreatePrayer()}>
            Cancel
          </Button>
          <Button variant="filled" testID="create-prayer" loading={busy()} disabled={noLanguage()} onPress={() => void create()}>
            {form.problem() ? "Try again" : "Create prayer"}
          </Button>
        </>
      }
    >
      <If when={prayer()}>
        <PrayerForm
          form={form}
          name="new"
          languages={[{ key: "main", label: variantName(variant()) }]}
          onSubmit={() => void create()}
          more={
            <View class="gap-2">
              <TextField
                label="Description"
                multiline
                rows={2}
                value={prayer()?.description ?? ""}
                onChange={(description) => session().setCreateDraft({ ...untracked(prayer)!, description })}
              />
              <Checkbox
                label="Right to left"
                checked={prayer()?.variants[0]?.rtl === true}
                onChange={(checked) => patchDraft((v) => ({ ...v, rtl: checked ? true : undefined }))}
              />
              <If when={templates().length > 0}>
                <Select
                  label="Kind template"
                  options={[{ value: NO_TEMPLATE, label: "None" }, ...templates().map((t) => ({ value: t.id, label: t.label }))]}
                  value={templateId() ?? NO_TEMPLATE}
                  onChange={(v) => session().setCreateTemplate(v && v !== NO_TEMPLATE ? v : null)}
                />
              </If>
            </View>
          }
        >
          <LanguagePicker
            testID="new-language"
            library={library()}
            value={{ lang: variant().lang, variant: variant().variant }}
            onChange={(ref) => {
              noLanguage.set(ref === null);
              if (!ref || variantKey(ref) === variantKey(untracked(variant))) return;
              patchDraft((v) => ({ ...v, ...ref }));
              session().setCreateVariant(ref);
            }}
          />
        </PrayerForm>
      </If>
    </Modal>
  );
}
