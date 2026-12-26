/** App settings (AppSettingsModal.tsx). */
import { computed, effect, signal, Text, untracked, View } from "nsh";
import { Slider } from "nsh/base";
import { Files } from "toolkit-native";
import {
  columnWidthLabel,
  COLUMN_WIDTH_MAX,
  COLUMN_WIDTH_MIN,
  COLUMN_WIDTH_STEP,
  VARIANT_FONT_SIZE_MAX,
  VARIANT_FONT_SIZE_MIN,
  variantSamples,
  type VariantFont,
  type VariantFonts,
} from "@orthodox-prayer-toolkit/editor/languageFontPrefs";
import {
  EDITOR_FONT_SIZE_MAX,
  EDITOR_FONT_SIZE_MIN,
  type AppearancePrefs,
} from "@orthodox-prayer-toolkit/editor/appearancePrefs";
import { parseVariantKey, variantKey } from "@orthodox-prayer-toolkit/editor/variant";
import { variantName } from "@orthodox-prayer-toolkit/editor/languageName";
import { AgentPane } from "../../agent/AgentPane";
import { About } from "../../updates/About";
import { licenses } from "../../updates/Licences";
import { BuiltInModel } from "./BuiltInModel";
import { AccordionItem } from "../../ui/Accordion";
import { Button } from "../../ui/Button";
import { Segmented } from "../../ui/Choice";
import { Select } from "../../ui/Select";
import { SettingsHub } from "../../ui/SettingsHub";
import { pick } from "../../app/store";
import { appearance, appSettings } from "../../app/ui";
import { libraryVariants } from "../../import/ui";
import { LanguagePicker } from "../forms/LanguagePicker";

type Pane = "appearance" | "fonts" | "model" | "agent" | "about";

const UNCHANGED: VariantFont = { size: 100 };
const change = (patch: Partial<AppearancePrefs>) => appearance.set({ ...untracked(() => appearance()), ...patch });

function RangeSlider(props: {
  name: string;
  value: number;
  min: number;
  max: number;
  step: number;
  class?: string;
  testID?: string;
  onChange: (value: number) => void;
}) {
  return (
    // Mantine keeps the thumb inside: the bar reaches a radius past both ends of its range.
    <View class={`h-6 ${props.class ?? ""}`}>
      <View class="absolute left-0 right-0 top-2 h-2 rounded-full bg-hover-strong dark:bg-[#787878]" />
      <View class="absolute left-0 top-2 h-2 w-4 rounded-full bg-primary" />
      <Slider
        testID={props.testID}
        accessibilityLabel={props.name}
        value={props.value}
        min={props.min}
        max={props.max}
        step={props.step}
        onChange={({ value }) => props.onChange(Array.isArray(value) ? value[0] : value)}
        class="mx-2 h-6 cursor-pointer justify-center rounded-md focus-visible:ring-2 focus-visible:ring-ring"
        trackClass="h-2"
        rangeClass="bg-primary"
        thumbClass="size-4 rounded-full border-4 border-primary bg-white dark:border-white dark:bg-primary"
      />
    </View>
  );
}

function Appearance() {
  const heading = "text-sm font-semibold text-foreground";
  return (
    <View class="gap-5">
      <View class="mb-1 gap-1.5">
        <Text class={heading}>Color scheme</Text>
        <Segmented
          name="Color scheme"
          value={appearance().colorScheme}
          onChange={(colorScheme) => change({ colorScheme })}
          options={[
            { label: "Light", value: "light" },
            { label: "Dark", value: "dark" },
            { label: "System", value: "system" },
          ]}
        />
      </View>
      <View class="gap-2">
        <View class="flex-row items-baseline justify-between">
          <Text class={heading}>Editor text size</Text>
          <Text class="text-sm text-muted-foreground">{`${appearance().editorFontSize}px`}</Text>
        </View>
        <RangeSlider
          name="Editor text size"
          class="mt-1"
          testID="font-size"
          min={EDITOR_FONT_SIZE_MIN}
          max={EDITOR_FONT_SIZE_MAX}
          step={1}
          value={appearance().editorFontSize}
          onChange={(editorFontSize) => change({ editorFontSize })}
        />
      </View>
      <View class="gap-1.5">
        <View class="flex-row justify-between">
          <Text class={heading}>Maximum column width</Text>
          <Text class="text-sm text-muted-foreground">{columnWidthLabel(appearance().columnWidth)}</Text>
        </View>
        <RangeSlider
          name="Maximum column width"
          class="mt-1"
          testID="column-width"
          min={COLUMN_WIDTH_MIN}
          max={COLUMN_WIDTH_MAX}
          step={COLUMN_WIDTH_STEP}
          value={appearance().columnWidth}
          onChange={(columnWidth) => change({ columnWidth })}
        />
      </View>
    </View>
  );
}

function Fonts() {
  const families = signal<string[]>([]);
  void Files.fontFamilies().then((list) => families.set(list));
  const prayer = pick((s) => s.draft);
  const variants = libraryVariants();
  const samples = computed(() => variantSamples(prayer()));
  const fonts = () => appearance().variantFonts;
  const detected = computed(() => new Set(variants().map(variantKey)));
  const others = computed(() =>
    Object.keys(fonts())
      .filter((key) => !detected().has(key))
      .sort((a, b) => a.localeCompare(b)),
  );
  const without = (key: string): VariantFonts => Object.fromEntries(Object.entries(fonts()).filter(([k]) => k !== key));
  const put = (variantFonts: VariantFonts) => change({ variantFonts });
  const otherOpen = signal(false);
  /** Typed under "Other language…", added by its button. */
  const typed = signal<{ lang: string; variant: string } | null>(null);

  function Row(row: { id: string; detected: boolean }) {
    const variant = () => parseVariantKey(row.id)!;
    const label = () => variantName(variant(), [...variants(), ...others().map((key) => parseVariantKey(key)!)]);
    const font = () => fonts()[row.id] ?? UNCHANGED;
    const sample = () => samples().get(row.id);
    const update = (next: VariantFont) => {
      // Only what differs is stored; a Variant entered ahead of time stays.
      const changed = Boolean(next.family) || next.size !== UNCHANGED.size;
      put(changed || !row.detected ? { ...fonts(), [row.id]: next } : without(row.id));
    };
    const options = () => {
      const current = font().family;
      const list = current && !families().includes(current) ? [current, ...families()] : families();
      return list.map((family) => ({ value: family, label: family }));
    };
    return (
      <View testID={`font-row:${row.id}`} class="gap-1.5 rounded-lg bg-hover px-2.5 py-2">
        <View class="min-h-[22px] flex-row items-center justify-between gap-2">
          <Text class="text-xs font-medium text-foreground">{label()}</Text>
          <If
            when={row.detected}
            else={
              <Button size="compact" variant="danger" icon="trash" label={`Remove ${label()}`} onPress={() => put(without(row.id))}>
                Remove
              </Button>
            }
          >
            <If when={fonts()[row.id]}>
              <Button size="compact" variant="subtle" label={`Reset ${label()}`} onPress={() => put(without(row.id))}>
                Reset
              </Button>
            </If>
          </If>
        </View>
        <Select
          size="xs"
          testID={`font:${row.id}`}
          name={`Font for ${label()}`}
          placeholder="Prayer font"
          chevron={false}
          options={options()}
          value={font().family ?? null}
          searchable
          clearable
          onChange={(family) => update(family ? { family, size: font().size } : { size: font().size })}
        />
        <View class="h-6 flex-row items-center gap-2.5">
          <RangeSlider
            name={`Size for ${label()}`}
            class="flex-1"
            min={VARIANT_FONT_SIZE_MIN}
            max={VARIANT_FONT_SIZE_MAX}
            step={5}
            value={font().size}
            onChange={(size) => update({ ...font(), size })}
          />
          <Text class="w-10 text-right text-xs text-muted-foreground">{`${font().size}%`}</Text>
        </View>
        <If when={sample()}>
          <Text
            class="line-clamp-2 font-serif leading-[1.4] text-foreground"
            style={{
              fontSize: appearance().editorFontSize * (font().size / 100),
              ...(font().family ? { fontFamily: `'${font().family!.replace(/'/g, "")}', serif` } : {}),
            }}
          >
            {sample()!}
          </Text>
        </If>
      </View>
    );
  }

  /** A language the Library has no Prayer in yet. */
  const add = (variant: { lang: string; variant: string }) => {
    const key = variantKey(variant);
    if (detected().has(key)) return;
    if (!fonts()[key]) put({ ...fonts(), [key]: UNCHANGED });
    otherOpen.set(true);
  };

  return (
    <View class="gap-2">
      <Text class="text-sm font-semibold text-foreground">Display font for languages</Text>
      <Each of={variants().map(variantKey)}>{(key) => <Row id={key()} detected />}</Each>
      <If when={variants().length === 0}>
        <Each of={others()}>{(key) => <Row id={key()} detected={false} />}</Each>
      </If>
      <If when={variants().length > 0 && others().length > 0}>
        <AccordionItem
          name="Not in this Library"
          open={otherOpen()}
          onToggle={() => otherOpen.set(!otherOpen())}
          header={<Text class="text-xs font-medium text-foreground">Not in this Library</Text>}
        >
          <View class="gap-2">
            <Each of={others()}>{(key) => <Row id={key()} detected={false} />}</Each>
          </View>
        </AccordionItem>
      </If>
      {/* Made again once it has added: empty. */}
      <Each of={[others().length]} key={(n) => n}>
        {() => (
          <LanguagePicker
            class="mt-2"
            testID="font-language"
            label="Add a language"
            library={variants()}
            taken={[...variants(), ...others().map((key) => parseVariantKey(key)!)]}
            value={null}
            onChange={(ref, isTyped) => {
              typed.set(isTyped ? ref : null);
              if (!isTyped && ref) add(ref);
            }}
          />
        )}
      </Each>
      <If when={typed()}>
        <View class="flex-row">
          <Button
            size="xs"
            variant="tonal"
            testID="font-add"
            onPress={() => {
              add(typed()!);
              typed.set(null);
            }}
          >
            Add language
          </Button>
        </View>
      </If>
    </View>
  );
}

export function AppSettings() {
  const pane = signal<Pane>("appearance");
  effect(() => {
    if (appSettings()) untracked(() => pane.set("appearance"));
    else untracked(() => licenses.set(null));
  });
  return (
    <SettingsHub<Pane>
      open={appSettings()}
      title="App settings"
      nav={[
        { id: "appearance", label: "Appearance", icon: "palette" },
        { id: "fonts", label: "Language fonts", icon: "typography" },
        { id: "model", label: "Built-in model", icon: "cpu" },
        { id: "agent", label: "Agent access", icon: "plug-connected" },
        { id: "about", label: "About", icon: "info-circle" },
      ]}
      pane={pane()}
      onPane={(next) => {
        licenses.set(null);
        pane.set(next);
      }}
      full={pane() === "about" && licenses() !== null}
      onClose={() => appSettings.set(false)}
    >
      {(id) => (
        // The licenses page fills the pane and scrolls itself.
        <View class={id === "about" && licenses() ? "min-h-0 flex-1" : ""}>
          <If when={id === "appearance"}>
            <Appearance />
          </If>
          <If when={id === "fonts"}>
            <Fonts />
          </If>
          <If when={id === "model"}>
            <BuiltInModel />
          </If>
          <If when={id === "agent"}>
            <AgentPane />
          </If>
          <If when={id === "about"}>
            <About />
          </If>
        </View>
      )}
    </SettingsHub>
  );
}
