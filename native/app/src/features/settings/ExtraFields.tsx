/** The Prayer's free name/value pairs in `meta.custom` (ExtraFieldsEditor.tsx). */
import { computed, Text, View } from "nsh";
import type { Prayer } from "@orthodox-prayer-toolkit/core";
import { Button, IconButton } from "../../ui/Button";
import { TextField } from "../../ui/Field";
import { draftField } from "../../ui/draftField";

type Change = (prayer: Prayer, options?: { coalesceKey?: string }) => void;
type Custom = NonNullable<NonNullable<Prayer["meta"]>["custom"]>;

function withCustom(prayer: Prayer, custom: Custom): Prayer {
  return { ...prayer, meta: { ...prayer.meta, custom: Object.keys(custom).length > 0 ? custom : undefined } };
}

export function ExtraFields(props: { prayer: Prayer; onChange: Change }) {
  const keys = computed(() => Object.keys(props.prayer.meta?.custom ?? {}));
  const custom = (): Custom => ({ ...(props.prayer.meta?.custom ?? {}) });

  const valueIn = (prayer: Prayer, key: string, value: string): Prayer => {
    const next: Custom = { ...(prayer.meta?.custom ?? {}) };
    // Emptied, it stays: only the trash button takes a field away.
    next[key] = value.trim() === "" ? "" : value;
    return withCustom(prayer, next);
  };
  const taken = (from: string, to: string) => to.trim() !== from && to.trim() in custom();
  const nameIn = (prayer: Prayer, from: string, to: string): Prayer => {
    const name = to.trim();
    const next: Custom = { ...(prayer.meta?.custom ?? {}) };
    // Never over another field's value.
    if (!name || name === from || name in next) return prayer;
    const value = next[from];
    delete next[from];
    next[name] = value ?? "";
    return withCustom(prayer, next);
  };
  const add = () => {
    const next = custom();
    let n = 1;
    while (`field_${n}` in next) n += 1;
    next[`field_${n}`] = "";
    props.onChange(withCustom(props.prayer, next));
  };
  const remove = (key: string) => {
    const next = custom();
    delete next[key];
    props.onChange(withCustom(props.prayer, next));
  };

  function Field(field: { name: string }) {
    const name = draftField(
      () => field.name,
      (to) => {
        const next = nameIn(props.prayer, field.name, to);
        if (next !== props.prayer) props.onChange(next);
      },
      { idle: false, waiting: (to) => ({ of: "prayer", edit: (p) => nameIn(p, field.name, to) }) },
    );
    const value = draftField(
      () => {
        const raw = props.prayer.meta?.custom?.[field.name];
        return raw == null ? "" : String(raw);
      },
      (next) => props.onChange(valueIn(props.prayer, field.name, next), { coalesceKey: `extra-field:${field.name}` }),
      { waiting: (next) => ({ of: "prayer", edit: (p) => valueIn(p, field.name, next) }) },
    );
    return (
      <View class="flex-row items-end gap-1.5">
        <TextField
          class="min-w-0 flex-1"
          label="Name"
          error={taken(field.name, name.value()) ? "Already exists" : null}
          value={name.value()}
          onChange={name.onChange}
          onBlur={name.onBlur}
          onSubmit={name.onSubmit}
        />
        <TextField
          class="min-w-0 flex-[1.4]"
          label="Value"
          value={value.value()}
          onChange={value.onChange}
          onBlur={value.onBlur}
          onSubmit={value.onSubmit}
        />
        <View class="h-9 justify-center">
          <IconButton icon="trash" tint="tint-brand" label={`Remove ${field.name}`} onPress={() => remove(field.name)} />
        </View>
      </View>
    );
  }

  return (
    <View class="gap-2.5">
      <Text class="text-sm font-semibold text-foreground">Extra fields</Text>
      <Each of={keys()}>{(key) => <Field name={key()} />}</Each>
      <View class="flex-row">
        <Button size="xs" variant="tonal" icon="plus" onPress={add}>
          Add field
        </Button>
      </View>
    </View>
  );
}
