/** A property table of Core as the settings pane's rows, in folding sections. */
import { computed, signal, Text, untracked, View, type JSX, type ViewRef } from "nsh";
import type { PrintColor, PrintPropDef, PrintValue } from "@orthodox-prayer-toolkit/core";
import { Icon } from "../ui/Icon";
import { PaneRow, ValueInput } from "./paneFields";
import { trimGuides } from "./state";
import { Pressable } from "../ui/Pressable";

const CLOSED_KEY = "opt.printPane.closed";
/** Sections whose fields show the trim line on the pages. */
const GUIDED = new Set(["Page", "Margins"]);
/** Where a problem of Core's names a part that now sits inside a larger section. */
const ALIAS: Record<string, string> = { Margins: "Page", Languages: "Text" };
const section = (title: string) => ALIAS[title] ?? title;

/** Section titles the user closed, remembered. */
const closed = signal<Set<string> | null>(null);
function isClosed(title: string): boolean {
  if (closed() === null) {
    untracked(() => {
      try {
        closed.set(new Set(JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]") as string[]));
      } catch {
        closed.set(new Set());
      }
    });
  }
  return closed()!.has(title);
}
function toggleSection(title: string): void {
  const next = new Set(closed() ?? []);
  if (!next.delete(title)) next.add(title);
  localStorage.setItem(CLOSED_KEY, JSON.stringify([...next]));
  closed.set(next);
}

/** The sections on screen, by title. */
const views = new Map<string, ViewRef>();
export const sectionView = (title: string) => views.get(section(title));
export function openSection(title: string): void {
  const at = section(title);
  if (untracked(() => isClosed(at))) toggleSection(at);
}

export function Section(props: { title: string; children: JSX.Element }) {
  const open = () => !isClosed(props.title);
  return (
    <View class="border-t border-border" ref={(node) => views.set(props.title, node)}>
      <Pressable
        testID={`section:${props.title}`}
        accessibilityLabel={props.title}
        accessibilityState={{ expanded: open() }}
        onPress={() => toggleSection(props.title)}
        class="-mx-2 h-8 flex-row items-center justify-between rounded-md px-2 hover:bg-hover"
      >
        <Text class="text-xs font-semibold text-muted-foreground">{props.title}</Text>
        <Icon name={open() ? "chevron-down" : "chevron-right"} size={12} />
      </Pressable>
      <If when={open()}>
        <View class="pb-2">{props.children}</View>
      </If>
    </View>
  );
}

/** Rows for a property table: one section per group. */
export function PropRows(props: {
  defs: readonly PrintPropDef<never, never>[];
  values: Record<string, PrintValue>;
  own: Record<string, unknown> | undefined;
  colors: Record<string, PrintColor>;
  onChange: (key: string, value: PrintValue | undefined) => void;
  /** Only these groups. */
  groups?: readonly string[];
  /** In one list, inside a section of its own. */
  flat?: boolean;
  /** Above and below a group's rows. */
  before?: Record<string, () => JSX.Element>;
  after?: Record<string, () => JSX.Element>;
}) {
  // Keys only: a row stays while its value changes, and keeps the focus.
  const groups = computed(
    () => {
      const out: { name: string; keys: string[] }[] = [];
      for (const def of props.defs) {
        if (props.groups && !props.groups.includes(def.group)) continue;
        if (def.when && !def.when(props.values as never)) continue;
        let group = out.find((g) => g.name === def.group);
        if (!group) out.push((group = { name: def.group, keys: [] }));
        group.keys.push(def.key);
      }
      // A group with a part of its own shows without rows too.
      for (const name of Object.keys(props.before ?? {})) {
        if (props.groups?.includes(name) && !out.some((g) => g.name === name)) out.push({ name, keys: [] });
      }
      return out;
    },
    { equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  const defOf = (key: string) => props.defs.find((d) => d.key === key)!;
  const rows = (group: () => { name: string; keys: string[] }) => (
    <View>
      {props.before?.[untracked(group).name]?.()}
      <Each of={group().keys} key={(k) => k}>
        {(key) => {
          const def = untracked(() => defOf(key()));
          const set = () => props.own?.[def.key] !== undefined;
          const guided = GUIDED.has(def.group);
          return (
            <PaneRow label={def.label} set={set()} onReset={() => props.onChange(def.key, undefined)} help={def.help}>
              <ValueInput
                def={def}
                value={props.values[def.key]!}
                colors={props.colors}
                onChange={(v) => props.onChange(def.key, v)}
                onFocus={guided ? () => trimGuides.set(true) : undefined}
                onBlur={guided ? () => trimGuides.set(false) : undefined}
              />
            </PaneRow>
          );
        }}
      </Each>
      {props.after?.[untracked(group).name]?.()}
    </View>
  );
  return (
    <Each of={groups()} key={(g) => g.name}>
      {(group) => (props.flat ? rows(group) : <Section title={group().name}>{rows(group)}</Section>)}
    </Each>
  );
}
