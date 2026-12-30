/**
 * Print settings of the open Prayer, in the right sidebar while the pages show
 * (`PrintPane.tsx`). Two tabs: **Selection** (the Kind of the picked Block, an
 * insert or a side of the cover) and **Book** (the edition: page, text,
 * languages, colours, cover). Every field comes from Core's property tables;
 * changes are saved with the Prayer.
 */
import { allOfKind, kindLabel } from "./names";
import { computed, effect, Scroll, signal, Text, untracked, View, type ScrollRef, type ViewRef } from "nsh";
import { PrintTypefaces } from "prayer-editor";
import { Files } from "toolkit-native";
import {
  addEdition,
  colorIdFor,
  copyLayoutStyle,
  DEFAULT_KIND_STYLES,
  DEFAULT_PRINT_COLORS,
  EMPTY_LAYOUT,
  isLayoutPath,
  layoutPathFor,
  kindDisplayLabel,
  kindPropsFor,
  indexKinds,
  LANGUAGE_SCALE_MAX,
  LANGUAGE_SCALE_MIN,
  PAGE_PROPS,
  layoutForBlock,
  pickerKinds,
  PRINT_PSEUDO_KINDS,
  removeBlockOverride,
  removeEdition,
  renameEdition,
  resetBlockOverride,
  resetKind,
  resolvePrint,
  restyleLayout,
  sanitizeLayoutFile,
  setBlockFont,
  setBlockOverride,
  setBlockValue,
  setKindFont,
  setKindValue,
  setLanguagePrint,
  setLayoutColor,
  setLayoutValue,
  TEXT_PROPS,
  type PrintColor,
  type PrintPropDef,
  type PrintValue,
  type PrayerLayout, isKindPreset } from "@orthodox-prayer-toolkit/core";
import { flattenOutlineEntries, buildPrayerOutline } from "@orthodox-prayer-toolkit/editor/prayerEdit/outline";
import { api } from "../platform/api";
import { dirtyLayouts } from "@orthodox-prayer-toolkit/editor/layoutDrafts";
import { pick, stillHere } from "../app/store";
import { Outline } from "../features/Outline";
import { Button, IconButton } from "../ui/Button";
import { TextField } from "../ui/Field";
import { HelpTip } from "../ui/HelpTip";
import { Icon } from "../ui/Icon";
import { Menu, Popover, type MenuEntry } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { ConfirmDialog } from "../ui/Modal";
import { Thumb } from "../ui/Choice";
import { ListField, NumberField, PaneRow, SmallSwitch, Subject, Swatch, TextInputField, Title } from "./paneFields";
import { InsertSelection } from "./InsertSelection";
import { CoverRows, CoverSelection, CoverSettingsRows } from "./CoverFields";
import { openSection, PropRows, Section, sectionView } from "./PropRows";
import { pickedBlock, layoutNow, layoutState, paneTarget } from "./state";
import { Pressable } from "../ui/Pressable";
import { onFlushEdits } from "../app/flush";
import { onPeek, typed } from "../recovery/waiting";

/** A part of a section ("Margins", "Languages"). */
const SubHeading = (props: { children: string }) => (
  <Text class="pb-1 pt-1 text-[11px] font-semibold text-muted-foreground">{props.children}</Text>
);

function FontRow(props: {
  label: string;
  value: string | undefined;
  inherited: string;
  families: string[];
  /** The family the UI can draw the name in. */
  uiFamily: (family: string) => string;
  onChange: (font: string | undefined) => void;
}) {
  return (
    <PaneRow label={props.label} set={props.value !== undefined} onReset={() => props.onChange(undefined)}>
      <ListField
        label={props.label}
        searchable
        value={props.value ?? null}
        placeholder={props.inherited}
        // Each name in its own font.
        options={props.families.map((f) => ({ value: f, label: f, font: props.uiFamily(f) }))}
        onChange={(v) => props.onChange(v)}
      />
    </PaneRow>
  );
}

export function PrintPane() {
  const prayer = pick((s) => s.draft);
  const visible = pick((s) => s.visibleVariants);
  const styles = pick((s) => s.resolvedStyles);
  const root = pick((s) => s.library?.root ?? null);
  const path = pick((s) => s.selectedPath);
  const layout = computed(() => layoutState().layout);
  const file = computed(() => layoutState().file);
  const selection = computed(() => layoutState().selection);
  const columns = computed(() => visible().slice(0, 2));
  const print = computed(() => resolvePrint(layout(), { ...DEFAULT_KIND_STYLES, ...styles() }));
  const update = (change: (layout: PrayerLayout) => PrayerLayout) => layoutNow().update(change);

  const families = signal<string[]>([]);
  effect(() => {
    const at = root();
    void PrintTypefaces.families(at).then((list) => {
      if (untracked(root) === at) families.set(list);
    });
  });
  // Bundled and Library fonts are registered for the UI under a "Print " alias.
  const systemFonts = signal<Set<string>>(new Set());
  void Files.fontFamilies().then((list) => systemFonts.set(new Set(list)));
  const uiFamily = (family: string) => (systemFonts().has(family) ? family : `Print ${family}`);

  const tab = signal<"selection" | "book">("book");
  // Something picked with the pointer shows; undo does not switch the pane.
  let revealed = 0;
  effect(() => {
    const next = layoutState().revealed;
    // After this run: an effect writes no signal the graph then runs again for.
    if (next > revealed) queueMicrotask(() => tab.set("selection"));
    revealed = next;
  });
  const picked = () => {
    const at = selection();
    return at?.type === "insert" ? ((layout().inserts ?? []).find((i) => i.id === at.id) ?? null) : null;
  };
  const side = () => {
    const at = selection();
    // A cover taken away has no sides to show.
    return at?.type === "cover" && layout().cover?.mode !== undefined ? at.side : null;
  };
  const shown = () => tab();
  const kind = () => {
    const at = selection();
    return at?.type === "kind" ? at.kind : null;
  };
  /** The Title, Speaker and Note looks first, then every Kind of the Prayer. */
  const kindChoices = computed(() => {
    const p = prayer();
    const extras = Object.keys(PRINT_PSEUDO_KINDS);
    const kinds = [...pickerKinds({ kinds: p?.kinds }), ...(p ? indexKinds([p]) : [])].filter(
      (id) => !extras.includes(id),
    );
    return [...extras, ...new Set(kinds)];
  });

  const outlineCount = () => {
    const p = prayer();
    const col = columns()[0];
    return p && col ? flattenOutlineEntries(buildPrayerOutline(p, col)).length : 0;
  };
  const contentOpen = signal(false);

  const tabButton = (value: "selection" | "book", label: string) => (
    <Pressable
      testID={`print-tab:${value}`}
      accessibilityLabel={label}
      accessibilityState={{ selected: shown() === value }}
      onPress={() => tab.set(value)}
      class={`h-6 flex-1 items-center justify-center rounded-md ${shown() === value ? "" : "hover:bg-hover"}`}
    >
      <Text class="text-xs font-medium text-foreground">{label}</Text>
    </Pressable>
  );

  // ---- Selection: a Kind ----
  function KindSelection() {
    const id = () => kind()!;
    // The Block picked on the pages, while it is of the Kind shown here.
    const block = () => {
      const picked = pickedBlock();
      return prayer()?.structure.find((b) => b.id === picked && b.kind === id())?.id ?? null;
    };
    const entry = () => (block() ? layout().blocks?.[block()!] : undefined);
    const overriding = () => entry()?.on === true;
    // While a Block has its own, the fields set that and leave the Kind alone.
    const own = () => (overriding() ? entry() : layout().kinds?.[id()]);
    const shownPrint = computed(() =>
      overriding()
        ? resolvePrint(layoutForBlock(layout(), block()!, id()), { ...DEFAULT_KIND_STYLES, ...styles() })
        : print(),
    );
    const values = () => shownPrint().kind(id()) as unknown as Record<string, PrintValue>;
    const defs = computed(() => kindPropsFor(id()) as unknown as PrintPropDef<never, never>[], {
      equals: (a, b) => a.map((d) => d.key).join() === b.map((d) => d.key).join(),
    });
    const hasFonts = () => id() === "@title" || !(id() in PRINT_PSEUDO_KINDS);
    const languages = computed(() => [...new Set(columns().map((c) => c.lang))], {
      equals: (a, b) => a.join() === b.join(),
    });
    const changed = () => (overriding() ? Object.keys(entry()!).some((k) => k !== "on") : Boolean(own()));
    const reset = () => {
      const at = overriding() ? block() : null;
      update((l) => (at ? resetBlockOverride(l, at) : resetKind(l, id())));
    };
    return (
      <View>
        <If when={block()}>
          <View
            testID="block-override"
            class={`mb-2 flex-row items-center gap-2 rounded-lg border px-2.5 py-1.5 ${overriding() ? "border-brand bg-hover" : "border-border"}`}
          >
            <Text class="min-w-0 flex-1 text-[13px] font-medium text-foreground">Override this block</Text>
            <If when={entry()}>
              <IconButton
                icon="trash"
                iconSize={13}
                size={20}
                label="Delete override"
                tip
                onPress={() => update((l) => removeBlockOverride(l, block()!))}
              />
            </If>
            <SmallSwitch
              label="Override this block"
              checked={overriding()}
              onChange={(on) => update((l) => setBlockOverride(l, block()!, on))}
            />
          </View>
        </If>
        <Subject title={<Title>{overriding() ? "This block only" : allOfKind(id())}</Title>}>
          <If when={changed()}>
            <Button size="compact" variant="subtle" icon="arrow-back-up" onPress={reset}>
              {overriding() ? "Reset to kind style" : "Reset"}
            </Button>
          </If>
        </Subject>
        <If when={hasFonts()}>
          <View class="pb-2">
            <Each of={languages()} key={(l) => l}>
              {(lang) => (
                <FontRow
                  label={languages().length > 1 ? `${lang()} font` : "Font"}
                  value={own()?.fonts?.[lang()]}
                  inherited={overriding() ? print().kindFont(id(), lang()) : print().language(lang()).font}
                  families={families()}
                  uiFamily={uiFamily}
                  onChange={(font) => {
                    const at = overriding() ? block() : null;
                    update((l) => (at ? setBlockFont(l, at, lang(), font) : setKindFont(l, id(), lang(), font)));
                  }}
                />
              )}
            </Each>
          </View>
        </If>
        <PropRows
          defs={defs()}
          values={values()}
          own={own() as Record<string, unknown> | undefined}
          colors={print().colors}
          onChange={(key, value) => {
            const at = overriding() ? block() : null;
            update((l) => (at ? setBlockValue(l, at, key, value) : setKindValue(l, id(), key, value)));
          }}
        />
      </View>
    );
  }

  // ---- Book: editions ----
  const renaming = signal<string | null>(null);
  const deleting = signal(false);
  type Source = { path: string; editions: { id: string; name: string; layout: PrayerLayout }[] };
  /** The looks of other Prayers, and for which Prayer of which Library they were read. */
  const sources = signal<{ of: string; list: Source[] } | null>(null);
  const sourcesOf = () => `${root()}\n${path()}`;
  const loadSources = async () => {
    const at = root();
    if (!at) return;
    const of = untracked(sourcesOf);
    const still = stillHere();
    try {
      const own = path()?.replace(/\.json$/i, ".layout.json");
      // A look not saved yet is that Prayer's look; it may have no file at all.
      const unsaved = new Map(dirtyLayouts().filter((d) => d.root === at).map((d) => [layoutPathFor(d.prayerPath), d.file]));
      const files = (await api.listJsonFiles(at)).filter(isLayoutPath);
      const paths = [...new Set([...files, ...unsaved.keys()])].filter((f) => f !== own).sort();
      const out: Source[] = [];
      for (const p of paths) {
        try {
          const file = unsaved.get(p) ?? sanitizeLayoutFile(JSON.parse(await api.readText(at, p))).file;
          if (file.editions.length > 0) out.push({ path: p, editions: file.editions.map((e) => ({ id: e.id, name: e.name, layout: e })) });
        } catch {
          // Not readable: not offered.
        }
      }
      if (!still()) sources.set({ of, list: out });
    } catch {
      if (!still()) sources.set({ of, list: [] });
    }
  };
  const editions = () => (file().editions.length > 0 ? file().editions : [layout()]);
  const createEdition = (from?: PrayerLayout) => {
    const name = from ? `${layout().name} copy` : `Edition ${editions().length + 1}`;
    const made = addEdition(file() as never, name, from);
    layoutNow().updateFile(() => made.file);
    layoutNow().selectEdition(made.id);
    renaming.set(made.id);
  };
  const editionEntries = (): MenuEntry[] => {
    const read = sources();
    const list = read && read.of === sourcesOf() ? read.list : null;
    const plain = Object.keys(layout()).every((k) => k === "id" || k === "name" || k === "inserts");
    return [
      { label: "New edition", onSelect: () => createEdition() },
      { label: "Duplicate", onSelect: () => createEdition(layout() as never) },
      { label: "Rename…", onSelect: () => renaming.set(layout().id) },
      ...(editions().length > 1 ? [{ label: "Delete…", accent: true, onSelect: () => deleting.set(true) }] : []),
      { divider: true },
      { heading: "Use the look of" },
      ...(list === null
        ? [{ label: "…", disabled: true }]
        : list.length === 0
          ? [{ label: "No other prayer yet", disabled: true }]
          : list.flatMap((source) =>
              source.editions.map((e) => ({
                label: source.editions.length > 1 ? `${e.name} of ${source.path.replace(/\.layout\.json$/i, "")}` : source.path.replace(/\.layout\.json$/i, ""),
                onSelect: () => update((l) => restyleLayout(l, copyLayoutStyle(e.layout))),
              })),
            )),
      { divider: true },
      { label: "Reset the look", accent: true, disabled: plain, onSelect: () => update((l) => restyleLayout(l, {})) },
    ];
  };

  function EditionSubject() {
    const commit = (name: string) => {
      const id = renaming();
      if (id) layoutNow().updateFile((f) => renameEdition(f, id, name));
      renaming.set(null);
    };
    const draftName = signal("");
    effect(() => {
      const id = renaming();
      untracked(() => draftName.set(editions().find((e) => e.id === id)?.name ?? ""));
    });
    onFlushEdits(() => {
      if (untracked(renaming) !== null) commit(untracked(draftName));
    });
    onPeek(() => {
      const id = untracked(renaming);
      const name = untracked(draftName);
      return id === null ? null : { of: "layout", edit: (f) => renameEdition(f, id, name) };
    });
    return (
      <Subject
        title={
          <If
            when={renaming() === null}
            else={
              <TextField
                size="xs"
                name="Edition name"
                autoFocus
                selectTextOnFocus
                value={draftName()}
                onChange={(v) => {
                  draftName.set(v);
                  typed();
                }}
                onSubmit={() => commit(draftName())}
                // Escape keeps the old name.
                onKey={(key) => key === "Escape" && renaming.set(null)}
                onBlur={() => renaming() !== null && commit(draftName())}
              />
            }
          >
            <If when={editions().length > 1} else={<Title>{layout().name}</Title>}>
              <ListField
                label="Edition"
                testID="edition"
                value={layout().id}
                options={editions().map((e) => ({ value: e.id, label: e.name }))}
                onChange={(id) => layoutNow().selectEdition(id)}
              />
            </If>
          </If>
        }
      >
        <Menu
          width={220}
          align="end"
          entries={editionEntries()}
          onOpenChange={(open) => open && void loadSources()}
          trigger={
            <Pressable
              accessibilityLabel="Edition menu"
              tooltip={<Tip>Edition menu</Tip>}
              class="size-[22px] items-center justify-center rounded-lg hover:bg-hover"
            >
              <Icon name="dots" size={14} />
            </Pressable>
          }
        />
      </Subject>
    );
  }

  // ---- Book ----
  const languages = computed(() => [...new Set((prayer()?.variants ?? []).map((v) => v.lang))], {
    equals: (a, b) => a.join() === b.join(),
  });
  const pageDefs = computed(
    () =>
      PAGE_PROPS.filter(
        (d) => columns().length > 1 || (d.key !== "columnGap" && d.key !== "columnSplit"),
      ) as unknown as PrintPropDef<never, never>[],
    { equals: (a, b) => a.length === b.length },
  );
  const setPage = (key: string, value: PrintValue | undefined) =>
    update((l) => {
      let next = setLayoutValue(l, "page", key as never, value as never);
      // A custom format starts from the size shown.
      if (key === "format" && value === "custom") {
        next = setLayoutValue(next, "page", "width", untracked(print).page.width);
        next = setLayoutValue(next, "page", "height", untracked(print).page.height);
      } else if (key === "format") {
        next = setLayoutValue(next, "page", "width", undefined);
        next = setLayoutValue(next, "page", "height", undefined);
      }
      return next;
    });

  function ColorRow(props: { id: string }) {
    const color = () => print().colors[props.id]!;
    const own = () => layout().colors?.[props.id] !== undefined;
    const builtIn = () => props.id in DEFAULT_PRINT_COLORS;
    const change = (next: PrintColor | null) => update((l) => setLayoutColor(l, props.id, next));
    return (
      <View class="gap-2 py-1">
        <View class="flex-row items-center gap-2">
          <Swatch color={color()} />
          <View class="min-w-0 flex-1">
            <TextInputField
              label="Color name"
              value={color().name}
              onChange={(name) => name.trim() !== "" && change({ ...color(), name: name.trim().slice(0, 60) })}
            />
          </View>
          <View class="flex-row items-center gap-0.5">
            <Text class="text-xs text-muted-foreground">Own ink</Text>
            <HelpTip text="Printed in a separate ink, not mixed from cyan, magenta, yellow and black" />
          </View>
          <SmallSwitch label={`${color().name} own ink`} checked={color().spot} onChange={(spot) => change({ ...color(), spot })} />
          <If
            when={!builtIn()}
            else={
              <If when={own()} else={<View class="size-[22px]" />}>
                <IconButton
                  icon="arrow-back-up"
                  iconSize={14}
                  size={22}
                  label={`Reset ${color().name}`}
                  tip="Reset"
                  onPress={() => change(null)}
                />
              </If>
            }
          >
            <IconButton icon="trash" iconSize={14} size={22} label={`Remove ${color().name}`} tip="Remove" onPress={() => change(null)} />
          </If>
        </View>
        <View class="flex-row gap-1 pl-5">
          {(["C", "M", "Y", "K"] as const).map((channel, i) => (
            <View class="min-w-0 flex-1">
              <NumberField
                label={`${color().name} ${channel}`}
                value={color().cmyk[i]!}
                min={0}
                max={100}
                step={5}
                unit={channel}
                onChange={(v) => {
                  const cmyk = [...color().cmyk] as PrintColor["cmyk"];
                  cmyk[i] = v;
                  change({ ...color(), cmyk });
                }}
              />
            </View>
          ))}
        </View>
      </View>
    );
  }

  function BookTab() {
    return (
      <View>
        <View class="pb-2">
          <EditionSubject />
        </View>
        <Section title="Page">
          <PropRows
            flat
            defs={pageDefs()}
            groups={["Page"]}
            values={print().page as unknown as Record<string, PrintValue>}
            own={layout().page as Record<string, unknown> | undefined}
            colors={print().colors}
            onChange={setPage}
          />
          <SubHeading>Margins</SubHeading>
          <PropRows
            flat
            defs={pageDefs()}
            groups={["Margins"]}
            values={print().page as unknown as Record<string, PrintValue>}
            own={layout().page as Record<string, unknown> | undefined}
            colors={print().colors}
            onChange={setPage}
          />
          <If when={columns().length > 1}>
            <SubHeading>Columns</SubHeading>
            <PropRows
              flat
              defs={pageDefs()}
              groups={["Columns"]}
              values={print().page as unknown as Record<string, PrintValue>}
              own={layout().page as Record<string, unknown> | undefined}
              colors={print().colors}
              onChange={setPage}
            />
          </If>
        </Section>
        <Section title="Text">
          <PropRows
            flat
            defs={TEXT_PROPS as unknown as PrintPropDef<never, never>[]}
            values={print().text as unknown as Record<string, PrintValue>}
            own={layout().text as Record<string, unknown> | undefined}
            colors={print().colors}
            onChange={(key, value) => update((l) => setLayoutValue(l, "text", key as never, value as never))}
          />
          <SubHeading>Languages</SubHeading>
          <Each of={languages()} key={(l) => l}>
            {(lang) => {
              const own = () => layout().languages?.[lang()];
              return (
                <View class="pb-1">
                  <FontRow
                    label={lang()}
                    value={own()?.font}
                    inherited={resolvePrint(EMPTY_LAYOUT, {}).language(lang()).font}
                    families={families()}
                    uiFamily={uiFamily}
                    onChange={(font) => update((l) => setLanguagePrint(l, lang(), { font }))}
                  />
                  <PaneRow
                    label={`${lang()} size`}
                    set={own()?.scale !== undefined}
                    onReset={() => update((l) => setLanguagePrint(l, lang(), { scale: undefined }))}
                  >
                    <NumberField
                      label={`${lang()} size`}
                      value={Math.round(print().language(lang()).scale * 100)}
                      min={LANGUAGE_SCALE_MIN * 100}
                      max={LANGUAGE_SCALE_MAX * 100}
                      step={5}
                      unit="%"
                      onChange={(v) => update((l) => setLanguagePrint(l, lang(), { scale: v / 100 }))}
                    />
                  </PaneRow>
                </View>
              );
            }}
          </Each>
        </Section>
        <Section title="Colors">
          <Each of={Object.keys(print().colors)} key={(id) => id}>
            {(id) => <ColorRow id={id()} />}
          </Each>
          <View class="self-start">
            <Button
              size="compact"
              variant="subtle"
              icon="plus"
              onPress={() =>
                update((l) =>
                  setLayoutColor(l, colorIdFor("Color", Object.keys(untracked(print).colors)), {
                    name: "Color",
                    cmyk: [0, 0, 0, 50],
                    spot: false,
                  }),
                )
              }
            >
              Add color
            </Button>
          </View>
        </Section>
        <PropRows
          defs={pageDefs()}
          groups={["Header & page numbers"]}
          values={print().page as unknown as Record<string, PrintValue>}
          own={layout().page as Record<string, unknown> | undefined}
          colors={print().colors}
          onChange={setPage}
        />
        <PropRows
          defs={pageDefs()}
          groups={["Title, contents & page count"]}
          values={print().page as unknown as Record<string, PrintValue>}
          own={layout().page as Record<string, unknown> | undefined}
          colors={print().colors}
          onChange={setPage}
        />
        <Section title="Cover">
          <CoverSettingsRows />
        </Section>
        <Section title="Print shop">
          <PropRows
            flat
            defs={pageDefs()}
            groups={["Print shop"]}
            values={print().page as unknown as Record<string, PrintValue>}
            own={layout().page as Record<string, unknown> | undefined}
            colors={print().colors}
            onChange={setPage}
          />
          <CoverRows groups={["Print shop"]} />
        </Section>
      </View>
    );
  }

  // ---- Selection: any Kind ----
  function SelectionTab() {
    return (
      <View testID="selection-tab">
        <If when={side()}>
          <Pressable
            testID="selection-back"
            accessibilityLabel="Back to Book"
            onPress={() => {
              layoutNow().select(null);
              tab.set("book");
            }}
            class="self-start flex-row items-center gap-0.5 rounded-md px-1 py-0.5 hover:bg-hover"
          >
            <Icon name="chevron-left" size={12} class="tint-muted-foreground" />
            <Text class="text-xs font-medium text-muted-foreground">Book</Text>
          </Pressable>
        </If>
        <View class="pb-2 pt-1">
          <ListField
            label="Kind"
            testID="selection-kind"
            value={kind()}
            placeholder="Choose a Kind"
            groupDivider
            options={kindChoices().map((id) => ({
              value: id,
              label: kindLabel(id),
              group: id in PRINT_PSEUDO_KINDS ? undefined : "kinds",
            }))}
            onChange={(id) => layoutNow().select({ type: "kind", kind: id }, true)}
          />
        </View>
        <If when={picked()} else={<If when={side()} else={<If when={kind() !== null}><KindSelection /></If>}><CoverSelection side={side()!} /></If>}>
          <InsertSelection insert={picked()!} />
        </If>
      </View>
    );
  }

  // A problem leads to its setting.
  let scroll: ScrollRef | null = null;
  let content: ViewRef | null = null;
  effect(() => {
    const target = paneTarget();
    if (!target) return;
    untracked(() => {
      tab.set("book");
      openSection(target.section);
    });
    // Once the Book tab is laid out.
    setTimeout(async () => {
      paneTarget.set(null);
      const [top, at] = await Promise.all([content?.measure(), sectionView(target.section)?.measure()]);
      if (top && at) scroll?.scrollTo({ y: at.pagePosition.y - top.pagePosition.y, animated: false });
    });
  });

  return (
    <View testID="print-pane" class="min-h-0 flex-1">
      <View class="gap-2 pb-2 pt-0.5">
        <Popover
          width={300}
          placement="left"
          open={contentOpen()}
          onOpenChange={(open) => contentOpen.set(open)}
          trigger={
            <Pressable accessibilityLabel="Content" class="flex-row items-center gap-1 self-start rounded-md px-1 py-0.5 hover:bg-hover">
              <Text class="text-xs font-semibold text-muted-foreground">Content</Text>
              <Icon name="chevron-down" size={12} />
            </Pressable>
          }
        >
          <View class="h-96">
            <Outline />
          </View>
        </Popover>
        <View class="rounded-lg bg-segment-track p-1">
          <View class="flex-row">
            <Thumb index={shown() === "selection" ? 0 : 1} count={2} class="rounded-md bg-segment-thumb shadow-sm" />
            {tabButton("selection", "Selection")}
            {tabButton("book", "Book")}
          </View>
        </View>
      </View>
      {/* Room on the right for the scrollbar, so it does not cover the fields. */}
      <Scroll class="min-h-0 flex-1" contentClass="pb-4 pl-2 pr-3" ref={(node) => (scroll = node)}>
        <View ref={(node) => (content = node)}>
          <If when={shown() === "selection"} else={<BookTab />}>
            <SelectionTab />
          </If>
        </View>
      </Scroll>
      <ConfirmDialog
        open={deleting()}
        title="Delete edition?"
        message={`Delete “${layout().name}”?`}
        confirmLabel="Delete"
        onClose={() => deleting.set(false)}
        onConfirm={() => {
          const id = untracked(layout).id;
          layoutNow().updateFile((f) => removeEdition(f, id));
          deleting.set(false);
        }}
      />
    </View>
  );
}
