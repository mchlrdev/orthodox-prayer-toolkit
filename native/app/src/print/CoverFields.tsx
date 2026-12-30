/**
 * The cover in the settings pane: the three choices in Book, and the fields of
 * a side picked on the pages. Every field comes from Core's `COVER_PROPS`.
 */
import { computed, Text, View } from "nsh";
import {
  COVER_PROPS,
  coverImageWidthMm,
  DEFAULT_KIND_STYLES,
  resolveCover,
  resolvePrint,
  setCoverValue,
  spineWidthMm,
  type CoverSettings,
  type PrintPropDef,
  type PrintValue,
} from "@orthodox-prayer-toolkit/core";
import type { CoverSide } from "@orthodox-prayer-toolkit/editor/usePrayerLayout";
import { pick } from "../app/store";
import { Icon } from "../ui/Icon";
import { PaneRow, Subject, Title } from "./paneFields";
import { PictureField } from "./PictureField";
import { PropRows } from "./PropRows";
import { layoutNow, layoutState } from "./state";
import { Pressable } from "../ui/Pressable";

export const SIDE_TITLES: Record<CoverSide, string> = { front: "Front cover", back: "Back cover", spine: "Spine" };
/** Groups per side picked on the pages; the rest is in Book → Cover. */
const SIDE_GROUPS: Record<CoverSide, string[]> = {
  front: ["Front", "Front image"],
  back: ["Back", "Back image"],
  spine: ["Spine"],
};
const BOOK_GROUPS = ["Cover"];

/** The edition's cover as it prints. */
function useCover() {
  const prayer = pick((s) => s.draft);
  return computed(() => resolveCover(layoutState().layout.cover, { title: prayer()?.variants[0]?.title ?? "" }));
}

/** Cover fields of some groups, the images and the spine's width where they belong. */
export function CoverRows(props: { groups: readonly string[] }) {
  const styles = pick((s) => s.resolvedStyles);
  const values = useCover();
  const own = () => layoutState().layout.cover;
  const print = computed(() => resolvePrint(layoutState().layout, { ...DEFAULT_KIND_STYLES, ...styles() }));
  const set = (key: string, value: unknown) => layoutNow().update((l) => setCoverValue(l, key as keyof CoverSettings, value));
  // An image's settings show once there is an image.
  const defs = computed(
    () => {
      const images = { "Front image": own()?.frontImage, "Back image": own()?.backImage };
      return COVER_PROPS.filter((d) => d.key !== "mode" && !(d.group in images && !images[d.group as keyof typeof images]));
    },
    { equals: (a, b) => a.length === b.length && a.every((d, i) => d === b[i]) },
  );
  const image = (side: "front" | "back") => () => {
    const key = `${side}Image` as const;
    return (
      <PictureField
        data={own()?.[key]?.data ?? null}
        name={own()?.[key]?.name}
        widthMm={coverImageWidthMm(side, values(), print())}
        target={() => (picture) => layoutNow().update((l) => setCoverValue(l, key, picture))}
        onRemove={() => layoutNow().update((l) => setCoverValue(l, key, undefined))}
      />
    );
  };
  const spine = () => {
    const pages = layoutState().bookPages;
    return pages === null ? "—" : `${spineWidthMm(values(), pages).toFixed(1)} mm for ${pages} pages`;
  };
  const spineRow = () => (
    <If when={values().mode === "separate"}>
      <PaneRow
        label="Spine width"
        set={false}
        help="Computed from page count and paper thickness; change it under Spine"
      >
        <Text testID="spine-width" class="text-xs text-muted-foreground">{spine()}</Text>
      </PaneRow>
    </If>
  );
  return (
    <PropRows
      flat
      groups={props.groups}
      defs={defs() as unknown as PrintPropDef<never, never>[]}
      values={values() as unknown as Record<string, PrintValue>}
      own={own() as Record<string, unknown> | undefined}
      colors={print().colors}
      onChange={set}
      before={{ "Front image": image("front"), "Back image": image("back") }}
      // A fixed width is its own field there: no second row of that name.
      after={{
        Spine: () => <If when={values().spine !== "fixed"}>{spineRow()}</If>,
        Cover: spineRow,
      }}
    />
  );
}

/** The Selection tab for a side of the cover. */
export function CoverSelection(props: { side: CoverSide }) {
  return (
    <View testID="cover-selection">
      <Subject title={<Title>{SIDE_TITLES[props.side]}</Title>} />
      <Each of={[props.side]} key={(side) => side}>
        {(side) => <CoverRows groups={SIDE_GROUPS[side()]} />}
      </Each>
    </View>
  );
}

const Page = (props: { filled?: boolean }) => (
  <View class={`h-[22px] w-[15px] rounded-[1px] border border-border-strong ${props.filled ? "bg-brand opacity-60" : "bg-popover"}`} />
);
const SHAPES: Record<CoverSettings["mode"], () => unknown> = {
  none: () => <Page />,
  separate: () => (
    <View class="flex-row gap-px">
      <Page />
      <View class="h-[22px] w-1 border border-border-strong bg-brand-faint" />
      <Page filled />
    </View>
  ),
  pages: () => (
    <View class="flex-row gap-px">
      <Page filled />
      <Page />
      <Page filled />
    </View>
  ),
};
/** `short`: what fits in a third of the pane on one line; the whole name is read out. */
const CHOICES: { value: CoverSettings["mode"]; label: string; short: string }[] = [
  { value: "none", label: "None", short: "None" },
  { value: "separate", label: "Separate sheet", short: "Separate" },
  { value: "pages", label: "First & last page", short: "First & last" },
];

/** Book → Cover: the choice, links to the sides and what both share. */
export function CoverSettingsRows() {
  const values = useCover();
  const mode = () => values().mode;
  const sides = (): CoverSide[] => (mode() === "separate" ? ["front", "spine", "back"] : ["front", "back"]);
  return (
    <View>
      <View role="radiogroup" accessibilityLabel="Cover" class="flex-row gap-2 pb-2 pt-1">
        {CHOICES.map((c) => (
          <Pressable
            testID={`cover-mode:${c.value}`}
            role="radio"
            accessibilityLabel={c.label}
            accessibilityState={{ checked: mode() === c.value }}
            onPress={() => layoutNow().update((l) => setCoverValue(l, "mode", c.value === "none" ? undefined : c.value))}
            class={`min-w-0 flex-1 items-center gap-1.5 rounded-lg border px-1 py-2 ${mode() === c.value ? "border-brand" : "border-border"} hover:bg-hover`}
          >
            {SHAPES[c.value]() as never}
            <Text class={`text-center text-[11px] leading-[13px] ${mode() === c.value ? "text-foreground" : "text-muted-foreground"}`}>
              {c.short}
            </Text>
          </Pressable>
        ))}
      </View>
      <If when={mode() !== "none"}>
        <View class="pb-2">
          <Text class="pb-1 text-[11px] font-semibold text-muted-foreground">Edit on cover</Text>
          <View class="gap-1">
            <Each of={sides()} key={(s) => s}>
              {(side) => (
                <Pressable
                  testID={`edit-cover:${side()}`}
                  accessibilityLabel={`Edit ${SIDE_TITLES[side()]} on the cover`}
                  onPress={() => layoutNow().select({ type: "cover", side: side() }, true)}
                  class="h-7 flex-row items-center justify-between rounded-md border border-border px-2 hover:bg-hover"
                >
                  <Text class="text-xs text-foreground">{SIDE_TITLES[side()]}</Text>
                  <Icon name="chevron-right" size={12} class="tint-muted-foreground" />
                </Pressable>
              )}
            </Each>
          </View>
        </View>
        <CoverRows groups={BOOK_GROUPS} />
      </If>
    </View>
  );
}
