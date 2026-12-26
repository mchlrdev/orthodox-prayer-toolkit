/** The Selection tab for a picked insert: where it stands, its settings, its picture. */
import { computed, Text, View } from "nsh";
import {
  INSERT_LABELS,
  insertImageWidthMm,
  insertPropsFor,
  kindDisplayLabel,
  moveInsert,
  plainText,
  removeInsert,
  resolveInsert,
  resolvePrint,
  setInsertValue,
  setLayoutInserts,
  updateInsert,
  DEFAULT_KIND_STYLES,
  type InsertSettings,
  type PrintInsert,
  type PrintValue,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";
import type { ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import { pick } from "../app/store";
import { Button } from "../ui/Button";
import { PaneRow, Subject, Title, ValueInput } from "./paneFields";
import { PictureField } from "./PictureField";
import { layoutNow, layoutState, pictureNotAdded } from "./state";

/** The first words of a Block in the first column, to name a place in the text. */
function blockWords(prayer: Prayer, blockId: string, column: ActiveVariant | undefined): string {
  const block = prayer.structure.find((b) => b.id === blockId);
  if (!block) return "";
  const t =
    block.translations.find((x) => x.lang === column?.lang && x.variant === column?.variant) ?? block.translations[0];
  const words = t?.text !== undefined ? plainText(t.text) : (t?.lines ?? []).map(plainText).join(" ");
  const text = words.replace(/\s+/g, " ").trim();
  return text.length > 40 ? `${text.slice(0, 38).trimEnd()}…` : text || kindDisplayLabel(block.kind);
}

export function InsertSelection(props: { insert: PrintInsert }) {
  const prayer = pick((s) => s.draft);
  const visible = pick((s) => s.visibleVariants);
  const styles = pick((s) => s.resolvedStyles);
  const columns = computed(() => visible().slice(0, 2));
  const print = computed(() => resolvePrint(layoutState().layout, { ...DEFAULT_KIND_STYLES, ...styles() }));
  const values = computed(() => resolveInsert(props.insert));
  const update = (change: (insert: PrintInsert) => PrintInsert) => {
    const id = props.insert.id;
    layoutNow().update((l) => setLayoutInserts(l, updateInsert(l.inserts, id, change)));
  };
  const move = (direction: -1 | 1) => {
    const id = props.insert.id;
    const blockIds = prayer()!.structure.map((b) => b.id);
    layoutNow().update((l) => setLayoutInserts(l, moveInsert(l.inserts, id, direction, blockIds)));
  };
  /** Whether there is anywhere earlier or later to go. */
  const canMove = (direction: -1 | 1) => {
    const list = layoutState().layout.inserts;
    const order = (inserts: readonly PrintInsert[]) => inserts.map((i) => `${i.id}:${i.after}`).join();
    return order(moveInsert(list, props.insert.id, direction, prayer()!.structure.map((b) => b.id))) !== order(list ?? []);
  };
  const remove = () => {
    const id = props.insert.id;
    layoutNow().update((l) => setLayoutInserts(l, removeInsert(l.inserts, id)));
    layoutNow().selectInsert(null);
  };
  const place = () => {
    const after = props.insert.after;
    if (after === null) return "Start of the prayer";
    if (!prayer()?.structure.some((b) => b.id === after)) return "End of the prayer";
    return blockWords(prayer()!, after, columns()[0]);
  };
  const defs = computed(
    () =>
      insertPropsFor(props.insert.type).filter(
        (d) => (d.key !== "column" || columns().length === 2) && (!d.when || d.when(values() as never)),
      ),
    { equals: (a, b) => a.map((d) => d.key).join() === b.map((d) => d.key).join() },
  );
  const picture = () => (props.insert.type === "image" ? (props.insert.data ?? null) : null);
  return (
    <View testID="insert-selection">
      <Subject title={<Title>{`This ${INSERT_LABELS[props.insert.type].toLowerCase()}`}</Title>} />
      <PaneRow label="After" set={false}>
        <Text class="line-clamp-1 text-[13px] text-foreground">{place()}</Text>
      </PaneRow>
      <View class="flex-row gap-2 py-1 pl-[104px]">
        <Button size="compact" icon="arrow-up" disabled={!canMove(-1)} onPress={() => move(-1)}>
          Earlier
        </Button>
        <Button size="compact" icon="arrow-down" disabled={!canMove(1)} onPress={() => move(1)}>
          Later
        </Button>
      </View>
      <If when={picture()}>
        <PictureField
          data={picture()}
          name={props.insert.name}
          widthMm={insertImageWidthMm(values(), print(), columns().length)}
          target={() => {
            const id = props.insert.id;
            return (read) => {
              if (!layoutNow().layout.inserts?.some((i) => i.id === id)) return pictureNotAdded("The image it was for is gone.");
              layoutNow().update((l) => setLayoutInserts(l, updateInsert(l.inserts, id, (i) => ({ ...i, ...read }))));
            };
          }}
        />
      </If>
      <Each of={defs()} key={(d) => d.key}>
        {(def) => {
          const own = () => (props.insert as Record<string, unknown>)[def().key] !== undefined;
          const set = (value: unknown) => update((i) => setInsertValue(i, def().key as keyof InsertSettings, value));
          return (
            <PaneRow label={def().label} set={own()} onReset={() => set(undefined)}>
              <ValueInput
                def={def() as never}
                value={(values() as unknown as Record<string, PrintValue>)[def().key]!}
                set={own()}
                colors={print().colors}
                onChange={set}
              />
            </PaneRow>
          );
        }}
      </Each>
      <View class="flex-row py-2">
        <Button size="compact-sm" variant="subtle" icon="trash" onPress={remove}>
          Remove
        </Button>
      </View>
    </View>
  );
}
