/** One language of a Prayer: its title, license, source and direction. */
import { View } from "nsh";
import type { Prayer, VariantMeta } from "@orthodox-prayer-toolkit/core";
import { shownMeta, storedMeta } from "@orthodox-prayer-toolkit/editor/prayerEdit/variants";
import { TextField } from "../../ui/Field";
import { Checkbox } from "../../ui/Choice";
import { draftField } from "../../ui/draftField";
import { libraryVariants } from "../../import/ui";
import { LanguagePicker } from "./LanguagePicker";
import { onFlushEdits } from "../../app/flush";
import { onPeek, typed, type Waiting } from "../../recovery/waiting";

export function VariantMetaFields(props: {
  value: VariantMeta;
  /** The Prayer's other languages. */
  taken: readonly { lang: string; variant: string }[];
  onChange: (patch: Partial<VariantMeta>) => void;
  /** The same change, to a Prayer: for what is typed and not yet taken. */
  edit?: (prayer: Prayer, patch: Partial<VariantMeta>) => Prayer;
}) {
  const library = libraryVariants();
  const waiting = (patch: Partial<VariantMeta>): Waiting | null =>
    props.edit ? { of: "prayer", edit: (p) => props.edit!(p, patch) } : null;
  const text = (read: () => string, patch: (v: string) => Partial<VariantMeta>, required = false) =>
    draftField(read, (v) => props.onChange(patch(v)), { required, waiting: (v) => waiting(patch(v)) });
  const title = text(() => props.value.title ?? "", (v) => ({ title: v }), true);
  const license = text(() => shownMeta("license", props.value.license), (v) => ({ license: storedMeta("license", v) }));
  const source = text(() => shownMeta("source", props.value.source), (v) => ({ source: storedMeta("source", v) }));
  // Typed under "Other language…", it is taken when the field is left.
  let next: { lang: string; variant: string } | null = null;
  const commit = () => {
    if (next && (next.lang !== props.value.lang || next.variant !== props.value.variant)) props.onChange(next);
  };
  onFlushEdits(commit);
  onPeek(() => (next && (next.lang !== props.value.lang || next.variant !== props.value.variant) ? waiting(next) : null));

  const field = (label: string, draft: ReturnType<typeof draftField>) => (
    <TextField
      class="min-w-0 flex-1"
      label={label}
      error={draft.missing() ? "Required" : null}
      value={draft.value()}
      onChange={draft.onChange}
      onBlur={draft.onBlur}
      onSubmit={draft.onSubmit}
    />
  );

  return (
    <View class="gap-1.5">
      <LanguagePicker
        edits
        value={{ lang: props.value.lang, variant: props.value.variant }}
        library={library()}
        taken={props.taken}
        onChange={(value, byHand) => {
          next = value;
          if (byHand) typed();
          else commit();
        }}
        onDone={commit}
      />
      <View class="flex-row">{field("Title", title)}</View>
      <View class="flex-row gap-4">
        {field("License", license)}
        {field("Source", source)}
      </View>
      <View class="mt-2">
        <Checkbox
          label="Right to left"
          checked={props.value.rtl === true}
          onChange={(checked) => props.onChange(checked ? { rtl: true } : { rtl: undefined })}
        />
      </View>
    </View>
  );
}
