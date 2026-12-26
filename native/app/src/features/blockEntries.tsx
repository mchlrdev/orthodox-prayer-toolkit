/** The Kind and speaker choices of one Block, for the editor's and the pages' menus. */
import { Text, View } from "nsh";
import {
  editorSpeakerInset,
  kindDisplayLabel,
  listSpeakers,
  pickerKinds,
  resolveSpeakerLabel,
  speakerChipLabel,
  type Block,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";
import type { ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";
import type { MenuEntry } from "../ui/Menu";

function speakerOptions(prayer: Prayer, col: ActiveVariant | undefined) {
  const at = col ?? prayer.variants[0] ?? { lang: "", variant: "" };
  return listSpeakers(prayer).map((s) => ({
    id: s.id,
    chip: speakerChipLabel(prayer, at, s.id),
    name: resolveSpeakerLabel(prayer, at, s.id, "name"),
  }));
}

/** The width of the widest of these chips. */
export const chipSlot = (chips: readonly string[]): number => Math.max(19, ...chips.map((c) => editorSpeakerInset(c) - 8));

/** `slot`: the widest chip of the menu, so that the names line up behind them. */
const chipLead = (text: string | null, slot: number) => () => (
  <View class="h-4 items-start justify-center" style={{ width: slot }}>
    <If when={text}>
      <View class="h-[19px] min-w-[19px] items-center justify-center rounded-[5px] bg-brand-soft px-1.5">
        <Text class="text-[11px] font-semibold leading-none text-brand">{text!}</Text>
      </View>
    </If>
  </View>
);

export function kindEntries(prayer: Prayer, current: string, pick: (kind: string) => void, more?: () => void): MenuEntry[] {
  return [
    ...pickerKinds(prayer).map((kind): MenuEntry => ({
      label: kindDisplayLabel(kind),
      checked: kind === current,
      onSelect: () => pick(kind),
    })),
    ...(more ? ([{ divider: true }, { label: "More kinds…", onSelect: more }] satisfies MenuEntry[]) : []),
  ];
}

/** "All N like it" for speakers: what it would change, and the choices for it. */
export type SpeakerScope = { blockLabel: string; count: number; samples: string[]; entries: MenuEntry[] };

export function speakerEntries(
  prayer: Prayer,
  column: ActiveVariant | undefined,
  block: Block,
  pick: (speaker: string | null) => void,
  more?: () => void,
): MenuEntry[] {
  const options = speakerOptions(prayer, column);
  const slot = chipSlot(options.map((o) => o.chip));
  return [
    {
      label: "No speaker",
      leading: chipLead(null, slot),
      checked: block.speaker === undefined,
      onSelect: () => pick(null),
    },
    ...(options.length > 0 ? [{ divider: true } as const] : []),
    ...options.map((o): MenuEntry => ({
      label: o.name,
      leading: chipLead(o.chip, slot),
      checked: block.speaker === o.id,
      onSelect: () => pick(o.id),
    })),
    ...(more ? ([{ divider: true }, { label: "More speakers…", leading: chipLead(null, slot), onSelect: more }] satisfies MenuEntry[]) : []),
  ];
}
