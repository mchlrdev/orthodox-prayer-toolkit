/** The Content sidebar (ContentOutline.tsx). */
import { computed, effect, List, signal, Text, untracked, View } from "nsh";
import {
  buildPrayerOutline,
  flattenOutlineEntries,
  resolveActiveOutlineId,
  type OutlineEntry,
} from "@orthodox-prayer-toolkit/editor/prayerEdit/outline";
import { IconButton } from "../ui/Button";
import { createGlide, GlideFill } from "../ui/GlideHover";
import { Icon } from "../ui/Icon";
import { PRESS, ROW_PRESS } from "../ui/motion";
import { pick } from "../app/store";
import { hasDraft, liveImports } from "../import/store";
import { editorApi, overlayMode, scrollAnchor, sidebars } from "../app/ui";
import { pagesAnchor, pagesHandle, printActive } from "../print/state";
import { Pressable } from "../ui/Pressable";

type Line = { entry: OutlineEntry; depth: 0 | 1; group: boolean; open: boolean };

export function Outline() {
  // An open Import draft is what the text shows: its headings, by its first language.
  const own = pick((s) => s.draft);
  const shown = pick((s) => s.visibleVariants[0] ?? null);
  const imported = computed(() => (hasDraft() ? liveImports().draft : null));
  const prayer = computed(() => imported()?.prayer ?? own());
  const primary = computed(() => {
    const first = imported()?.draft?.variants[0];
    return first ? { lang: first.lang, variant: first.variant } : shown();
  });
  const structure = computed(() => prayer()?.structure ?? null);
  const expanded = signal(new Set<string>());

  const outline = computed(() => {
    structure();
    const col = primary();
    return untracked(() => {
      const p = prayer();
      return p && col ? buildPrayerOutline(p, col) : [];
    });
  });
  const expandable = computed(() =>
    outline()
      .filter((e) => e.kind === "heading" && e.children.length > 0)
      .map((e) => e.blockId),
  );
  const allExpanded = () => expandable().length > 0 && expandable().every((id) => expanded().has(id));

  // Where each Block is, so the text's first visible Block names the heading.
  const places = computed(() => new Map((structure() ?? []).map((b, i) => [b.id, i])));
  const active = computed(() => {
    const at = places();
    const flat = flattenOutlineEntries(outline());
    if (flat.length === 0) return null;
    return resolveActiveOutlineId(
      flat.map((meta) => ({ ...meta, top: at.get(meta.blockId) ?? 0 })),
      at.get((printActive() ? pagesAnchor() : scrollAnchor()) ?? "") ?? 0,
      0,
    );
  });

  // The heading group being read stays open.
  effect(() => {
    const id = active();
    if (!id) return;
    untracked(() => {
      const parent = outline().find((e) => e.blockId === id || e.children.some((c) => c.blockId === id));
      if (!parent || parent.children.length === 0 || expanded().has(parent.blockId)) return;
      expanded.set(new Set([...expanded(), parent.blockId]));
    });
  });

  const lines = computed<Line[]>(() =>
    outline().flatMap((entry) => {
      const group = entry.kind === "heading" && entry.children.length > 0;
      const open = group && expanded().has(entry.blockId);
      return [
        { entry, depth: 0, group, open } satisfies Line,
        ...(open ? entry.children.map((child): Line => ({ entry: child, depth: 1, group: false, open: false })) : []),
      ];
    }),
  );

  const jump = (blockId: string) => {
    if (printActive()) pagesHandle()?.reveal(blockId);
    else {
      editorApi()?.reveal(blockId, "start");
      editorApi()?.flash(blockId);
    }
    if (overlayMode()) sidebars.update((s) => ({ ...s, contentCollapsed: true }));
  };

  const glide = createGlide();

  const toggle = (blockId: string) => {
    const next = new Set(expanded());
    if (!next.delete(blockId)) next.add(blockId);
    expanded.set(next);
  };

  return (
    <View testID="outline" class="min-h-0 flex-1 gap-2">
      <View class="shrink-0 flex-row items-center gap-2 px-1 py-0.5">
        <Text role="header" class="min-w-0 flex-1 pb-0.5 text-[13px] font-semibold leading-[20px] text-foreground">
          Content
        </Text>
        <If when={expandable().length > 0}>
          <IconButton
            icon={allExpanded() ? "chevrons-up" : "chevrons-down"}
            size={22}
            label={allExpanded() ? "Collapse all" : "Expand all"}
            tip
            onPress={() => expanded.set(new Set(allExpanded() ? [] : expandable()))}
          />
        </If>
      </View>
      <If when={outline().length > 0} else={<Text class="mx-2 my-3 text-[13px] text-muted-foreground">No heading</Text>}>
        <List each={lines()} keyExtractor={(l) => l.entry.blockId} estimatedItemSize={30} class="flex-1">
          {(line) => {
            const label = () => line().entry.label.trim();
            const current = () => active() === line().entry.blockId;
            const sub = () => line().entry.kind === "subheading";
            return (
              <View class="flex-row items-center gap-0.5 pb-0.5" style={{ paddingLeft: line().depth * 12 }}>
                <Pressable
                  accessibilityLabel={label() || "Untitled"}
                  accessibilityState={{ selected: current() }}
                  onPress={() => jump(line().entry.blockId)}
                  class={`min-w-0 flex-1 items-start rounded-md border-transparent px-2 py-[5px] dark:border ${ROW_PRESS} ${current() ? "bg-brand-soft dark:border-border" : ""}`}
                  style={PRESS}
                  hitSlop={{ bottom: 2 }}
                  {...glide.row(() => line().entry.blockId, current)}
                >
                  <GlideFill glide={glide} id={line().entry.blockId} off={current()} class="rounded-md bg-hover" />
                  <Text
                    class={`line-clamp-1 leading-[20px] ${sub() ? "text-[12.5px]" : "text-[13px]"} ${label() ? (sub() ? "" : "font-medium") : "italic"} ${current() ? "text-brand" : sub() || !label() ? "text-muted-foreground" : "text-foreground"}`}
                  >
                    {label() || "Untitled"}
                  </Text>
                </Pressable>
                <If when={line().group}>
                  <Pressable
                    accessibilityLabel={line().open ? "Collapse heading" : "Expand heading"}
                    accessibilityState={{ expanded: line().open }}
                    onPress={() => toggle(line().entry.blockId)}
                    class="size-[22px] items-center justify-center rounded hover:bg-hover"
                  >
                    <Icon name={line().open ? "chevron-down" : "chevron-right"} size={14} />
                  </Pressable>
                </If>
              </View>
            );
          }}
        </List>
      </If>
    </View>
  );
}
