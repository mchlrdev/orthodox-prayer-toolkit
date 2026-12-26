/** Prayer settings → Languages (LanguagesPanel.tsx). */
import { signal, Text, View } from "nsh";
import type { Prayer, VariantMeta } from "@orthodox-prayer-toolkit/core";
import { patchVariantMeta } from "@orthodox-prayer-toolkit/editor/prayerEdit/variantMeta";
import { removeVariant, restoreVariant, variantTouched } from "@orthodox-prayer-toolkit/editor/prayerEdit/variants";
import { plainError } from "@orthodox-prayer-toolkit/editor/session/plainError";
import { variantName } from "@orthodox-prayer-toolkit/editor/languageName";
import { sameVariant, type ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { AccordionItem } from "../../ui/Accordion";
import { Button } from "../../ui/Button";
import { toast } from "../../ui/Feedback";
import { notDone, session, stillHere } from "../../app/store";
import { libraryVariants } from "../../import/ui";
import { addTranslation } from "../forms/addTranslation";
import { LanguagePicker } from "../forms/LanguagePicker";
import { VariantMetaFields } from "../forms/VariantMeta";
import { TitleField } from "../forms/TitleField";

/**
 * Undo of a removal: the step itself, or, after other edits, the language
 * alone. One added again with text stays, and replacing it is asked for.
 */
function takeBack(path: string, removed: Prayer, before: Prayer, ref: ActiveVariant): void {
  if (session().draftAt(path)?.prayer === removed && session().stepPrayerAt(path, "undo")) return;
  const name = variantName(ref, before.variants);
  const put = async (replace?: boolean) => {
    let written = false;
    const still = stillHere("library");
    try {
      const changed = await session().editPrayersAt([
        {
          path,
          edit: (p) => {
            written = !replace && variantTouched(p, ref);
            return restoreVariant(p, before, ref, replace);
          },
        },
      ]);
      const why = still();
      if (why) return notDone(`Could not put ${name} back`, why);
      if (written) {
        toast({
          color: "dark",
          title: `${name} was added again and changed`,
          message: "",
          autoClose: 10_000,
          action: { label: "Replace it", onPress: () => void put(true) },
        });
      } else if (changed.length === 0) toast({ color: "dark", title: `${name} is already there`, message: "" });
    } catch (error) {
      toast({ color: "accent", title: `Could not put ${name} back`, message: plainError(error) });
    }
  };
  void put();
}

export function Languages(props: { prayer: Prayer }) {
  const open = signal<number | null>(null);
  const library = libraryVariants();
  const adding = signal(false);
  const chosen = signal<ActiveVariant | null>(null);
  const title = signal("");

  const update = (index: number, patch: Partial<VariantMeta>) => {
    const current = session().draft!;
    const next = patchVariantMeta(current, index, patch);
    if (next === current) return;
    session().updateDraft(next, { coalesceKey: `variant-meta:${index}:${Object.keys(patch)[0] ?? "meta"}` });
  };

  const add = () => {
    const ref = chosen();
    if (!ref || !title().trim()) return;
    addTranslation(ref, title());
    stopAdding();
    open.set(session().draft!.variants.findIndex((v) => sameVariant(v, ref)));
  };

  const startAdding = () => {
    title.set(props.prayer.variants[0]?.title ?? "");
    adding.set(true);
  };
  const stopAdding = () => {
    adding.set(false);
    chosen.set(null);
  };

  const remove = (index: number) => {
    const before = session().draft!;
    const removed = before.variants[index];
    const path = session().selectedPath;
    if (!removed || !path) return;
    const ref = { lang: removed.lang, variant: removed.variant };
    const next = removeVariant(before, ref);
    if (next === before) return;
    session().updateDraft(next);
    open.update((at) => (at === null || at === index ? null : at > index ? at - 1 : at));
    toast({
      color: "dark",
      title: `${variantName(ref, before.variants)} removed`,
      message: "",
      autoClose: 10_000,
      action: { label: "Undo", onPress: () => takeBack(path, next, before, ref) },
    });
  };

  return (
    <View class="gap-2.5">
      <View class="gap-4">
        <Each of={props.prayer.variants} key="index">
          {(variant, index) => {
            const label = () => variantName(variant(), props.prayer.variants);
            return (
              <AccordionItem
                testID={`language:${index()}`}
                name={label()}
                open={open() === index()}
                onToggle={() => open.set(open() === index() ? null : index())}
                header={
                  <View>
                    <Text class="text-sm font-semibold leading-[21.7px] text-popover-foreground">{label()}</Text>
                    <If when={variant().title}>
                      <Text class="line-clamp-1 text-xs leading-[18.6px] text-muted-foreground">{variant().title}</Text>
                    </If>
                  </View>
                }
                actions={
                  props.prayer.variants.length > 1 ? (
                    <Button size="compact" variant="danger" icon="trash" label={`Remove ${label()}`} onPress={() => remove(index())}>
                      Remove
                    </Button>
                  ) : undefined
                }
              >
                <VariantMetaFields
                  value={variant()}
                  taken={props.prayer.variants.filter((_, i) => i !== index())}
                  onChange={(patch) => update(index(), patch)}
                  edit={(p, patch) => patchVariantMeta(p, index(), patch)}
                />
              </AccordionItem>
            );
          }}
        </Each>
      </View>
      <If
        when={adding()}
        else={
          <View class="flex-row">
            <Button size="xs" variant="tonal" icon="plus" testID="add-translation" onPress={startAdding}>
              Add translation
            </Button>
          </View>
        }
      >
        <View class="gap-2">
          <LanguagePicker
            value={null}
            testID="new-translation"
            library={library()}
            taken={props.prayer.variants}
            onChange={(value) => chosen.set(value)}
            onDone={() => {}}
          />
          <TitleField size="xs" value={title()} onChange={(v) => title.set(v)} onSubmit={add} />
          <View class="flex-row gap-2">
            <Button size="xs" variant="filled" testID="add-translation-confirm" disabled={!chosen() || !title().trim()} onPress={add}>
              Add translation
            </Button>
            <Button size="xs" onPress={stopAdding}>
              Cancel
            </Button>
          </View>
        </View>
      </If>
    </View>
  );
}
