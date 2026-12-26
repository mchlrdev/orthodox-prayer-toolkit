/**
 * One column's language: its name (which switches the column) and the button
 * that hides it, above the text and above the pages. "Add translation" shows a
 * language the Prayer has, or asks for a new one.
 */
import { Text, View } from "nsh";
import { variantName } from "@orthodox-prayer-toolkit/editor/languageName";
import { sameVariant, variantKey, type ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { Button, IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Menu, type MenuEntry } from "../ui/Menu";
import { Pressable } from "../ui/Pressable";
import { pick, session } from "../app/store";
import { newTranslationOpen } from "../app/ui";

const ref = (v: ActiveVariant): ActiveVariant => ({ lang: v.lang, variant: v.variant });

/** The language of a column, pressed to switch it: the editor's and the Import preview's. */
export function ColumnTitle(props: { name: string; testID: string; label: string }) {
  return (
    <Pressable testID={props.testID} accessibilityLabel={props.label} class="shrink flex-row items-center gap-1 rounded-md px-1.5 hover:bg-hover">
      <Text class="line-clamp-1 shrink text-xs font-semibold text-muted-foreground">{props.name}</Text>
      <Icon name="chevron-down" size={11} class="tint-muted-foreground" />
    </Pressable>
  );
}

export function ColumnName(props: { index: number }) {
  const visible = pick((s) => s.visibleVariants);
  const variants = pick((s) => s.draft?.variants ?? []);
  const col = () => visible()[props.index];

  const entries = (): MenuEntry[] => [
    { heading: "Show instead" },
    ...variants().map((v): MenuEntry => ({
      label: variantName(v, variants()),
      detail: v.title || undefined,
      disabled: sameVariant(v, col()!),
      onSelect: () => {
        // Already shown elsewhere: the two swap places.
        const cols = [...visible()];
        const other = cols.findIndex((c) => sameVariant(c, v));
        if (other >= 0) cols[other] = cols[props.index]!;
        cols[props.index] = ref(v);
        session().setVisibleVariants(cols);
      },
    })),
  ];

  return (
    <If when={col()}>
      <View class="min-w-0 shrink flex-row items-center">
        <If
          when={variants().length > 1}
          else={<Text class="line-clamp-1 shrink px-1.5 text-xs font-semibold text-muted-foreground">{variantName(col()!, variants())}</Text>}
        >
          <Menu
            width={240}
            entries={entries()}
            trigger={
              <ColumnTitle
                testID={`chip:${variantKey(col()!)}`}
                label={`Language of column ${props.index + 1}: ${variantName(col()!, variants())}`}
                name={variantName(col()!, variants())}
              />
            }
          />
        </If>
        <If when={visible().length > 1}>
          <IconButton
            icon="x"
            iconSize={12}
            label={`Hide ${variantName(col()!, variants())} column`}
            tip="Hide column"
            onPress={() => session().setVisibleVariants(visible().filter((_, i) => i !== props.index))}
          />
        </If>
      </View>
    </If>
  );
}

export function AddTranslation() {
  const visible = pick((s) => s.visibleVariants);
  const variants = pick((s) => s.draft?.variants ?? []);
  const hidden = () => variants().filter((v) => !visible().some((col) => sameVariant(col, v)));

  const entries = (): MenuEntry[] => [
    ...hidden().map((v): MenuEntry => ({
      label: variantName(v, variants()),
      detail: v.title || undefined,
      onSelect: () => session().setVisibleVariants([...visible(), ref(v)]),
    })),
    ...(hidden().length > 1
      ? ([{ label: "Show all", icon: "columns-2", onSelect: () => session().setVisibleVariants(variants().map(ref)) }] satisfies MenuEntry[])
      : []),
    { divider: true },
    { label: "New translation…", icon: "plus", onSelect: () => newTranslationOpen.set(true) },
  ];

  return (
    <If
      when={hidden().length > 0}
      else={
        <Button size="compact" variant="subtle" icon="plus" testID="add-column" onPress={() => newTranslationOpen.set(true)}>
          Add translation
        </Button>
      }
    >
      <Menu
        width={260}
        align="end"
        entries={entries()}
        trigger={
          <Pressable testID="add-column" accessibilityLabel="Add translation" class="h-6 flex-row items-center gap-1 rounded-md px-1.5 hover:bg-hover">
            <Icon name="plus" size={12} />
            <Text class="text-xs font-semibold text-foreground">Add translation</Text>
          </Pressable>
        }
      />
    </If>
  );
}
