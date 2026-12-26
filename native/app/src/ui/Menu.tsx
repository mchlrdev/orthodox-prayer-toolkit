/**
 * Menus and popovers with the app's own look on every platform: the same item
 * list drives a button menu and a right-click menu.
 */
import { cleanup, signal, Text, View, windowSize, type Bounds, type JSX, type ViewRef, untracked } from "nsh";
import { Menu as BaseMenu, MenuItem, MenuSeparator, Popover as BasePopover, Submenu } from "nsh/base";
import { createGlide, GlideFill, type Glide } from "./GlideHover";
import { Icon, type IconName } from "./Icon";
import { Pressable } from "./Pressable";
import { MenuKey, releaseMenuKey } from "./menuKey";
import { PRESS, ROW_PRESS } from "./motion";

export type MenuEntry =
  | { divider: true }
  | { heading: string }
  | {
      label: string;
      detail?: string;
      icon?: IconName;
      shortcut?: string;
      checked?: boolean;
      /** The chosen row of a pick-one dropdown (Speaker): filled and bold. */
      active?: boolean;
      disabled?: boolean;
      accent?: boolean;
      /** Shown before the label (a speaker chip, a swatch). */
      leading?: () => JSX.Element;
      submenu?: MenuEntry[];
      /** A small button at the end of the row ("Remove from recent"). */
      remove?: { label: string; onPress: () => void };
      onSelect?: () => void;
    };

export const POPUP = "antialiased rounded-lg border border-border bg-popover p-1 shadow-md";
const ROW = `cursor-pointer disabled:cursor-default flex-row items-center gap-1.5 rounded-md px-2.5 ${ROW_PRESS}`;
// One line: the padding makes up the line height `leading-4` leaves out. Two lines carry their own.
const ITEM = `${ROW} py-[6.8px]`;
const TWO_LINES = `${ROW} py-1`;

/** The room a popup keeps to the window's edges, as Mantine's dropdowns. */
const EDGE = 5;

/**
 * How far a placed popup reaches past the window. The web keeps a dropdown in
 * the window; nsh on macOS only keeps it on the screen.
 */
export function beyond(bounds: Bounds) {
  const window = windowSize();
  return {
    right: bounds.origin.x + bounds.size.width - (window.width - EDGE),
    bottom: bounds.origin.y + bounds.size.height - (window.height - EDGE),
  };
}

/** Whether a popup below its trigger reaches past the window and fits above it. */
export function fitsAbove(placement: string, bounds: Bounds, offset: number, trigger: number) {
  return placement === "bottom" && beyond(bounds).bottom > 0.5 && bounds.origin.y - 2 * offset - trigger - bounds.size.height >= EDGE;
}

function Face(props: { entry: Extract<MenuEntry, { label: string }>; more?: boolean; quiet?: boolean }) {
  const e = () => props.entry;
  const tint = () => (e().disabled ? "tint-disabled-foreground" : e().accent ? "tint-brand" : "tint-popover-foreground");
  return (
    <>
      <If when={e().icon}>
        <Icon name={e().icon!} size={14} class={tint()} />
      </If>
      {e().leading?.()}
      <View class="min-w-0 flex-1">
        {/* With a second line, the original's two texts: medium, each in its own line height. */}
        <Text class={`line-clamp-1 text-sm ${e().detail ? "font-medium leading-[20.3px]" : "leading-4"} ${e().disabled ? "text-disabled-foreground" : e().accent ? "text-brand" : "text-popover-foreground"}`}>
          {e().label}
        </Text>
        <If when={e().detail}>
          <Text class="line-clamp-1 text-xs leading-[16.8px] text-muted-foreground">
            {e().detail}
          </Text>
        </If>
      </View>
      <If when={e().checked}>
        <Icon name="check" size={14} class="tint-popover-foreground" />
      </If>
      <If when={e().shortcut}>
        <Text class={`${props.quiet ? "text-[11px]" : "text-xs"} text-muted-foreground`}>{e().shortcut}</Text>
      </If>
      <If when={props.more}>
        <Icon name="chevron-right" size={14} />
      </If>
    </>
  );
}

/** A Recent Library with its folder and the button that forgets it. */
function RecentRow(props: { glide: Glide; id: string; entry: Extract<MenuEntry, { label: string }>; remove: { label: string; onPress: () => void } }) {
  return (
    <View class="flex-row items-center gap-0.5 py-0.5 pl-2.5 pr-1">
      <MenuItem
        disabled={props.entry.disabled}
        class={`cursor-pointer disabled:cursor-default min-w-0 flex-1 gap-px rounded px-1 py-1.5 ${ROW_PRESS}`}
        style={PRESS}
        onSelect={() => props.entry.onSelect?.()}
        {...props.glide.item(props.id, props.entry.disabled)}
      >
        <GlideFill glide={props.glide} id={props.id} class="rounded bg-hover" />
        <View class="min-w-0 self-stretch">
          <Text class={`line-clamp-1 text-[13px] leading-[17px] ${props.entry.disabled ? "text-muted-foreground" : "text-popover-foreground"}`}>{props.entry.label}</Text>
          <Text class="mt-px line-clamp-1 text-[11px] leading-[14.3px] text-muted-foreground">{props.entry.detail}</Text>
        </View>
      </MenuItem>
      <Pressable
        accessibilityLabel={props.remove.label}
        onPress={() => props.remove.onPress()}
        class="size-6 items-center justify-center rounded-md hover:bg-hover focus:bg-hover"
      >
        <Icon name="x" size={12} class="tint-muted-foreground" />
      </Pressable>
    </View>
  );
}

/** `quiet` is the right-click look: smaller shortcuts. */
export function MenuEntries(props: { entries: MenuEntry[]; quiet?: boolean; submenuOffset?: () => number }) {
  // One per level: a submenu's rows are a list of their own.
  const glide = createGlide();
  return (
    <>
      {props.entries.map((entry, index) => {
        const id = String(index);
        if ("divider" in entry) return <MenuSeparator class="my-1 h-px bg-divider" />;
        if ("heading" in entry) {
          return <Text class="px-2.5 py-1 text-xs font-medium text-muted-foreground">{entry.heading}</Text>;
        }
        if (entry.submenu) {
          return (
            <Submenu
              disabled={entry.disabled}
              accessibilityLabel={entry.label}
              offset={props.submenuOffset?.() ?? 0}
              // The padding is the content's: the highlight fills the row.
              class={`${ITEM} p-0`}
              style={PRESS}
              {...glide.item(id, entry.disabled)}
              trigger={
                <View class="min-w-0 flex-1 flex-row items-center gap-1.5 px-2.5 py-[6.8px]">
                  <GlideFill glide={glide} id={id} />
                  <Face entry={entry} more quiet={props.quiet} />
                </View>
              }
              back={
                <View class={ITEM}>
                  <Icon name="chevron-left" size={14} />
                  <Text class="text-sm text-popover-foreground">Back</Text>
                </View>
              }
            >
              <MenuEntries entries={entry.submenu} quiet={props.quiet} />
            </Submenu>
          );
        }
        const remove = entry.remove;
        if (remove) return <RecentRow glide={glide} id={id} entry={entry} remove={remove} />;
        return (
          <MenuItem
            disabled={entry.disabled}
            checked={entry.checked}
            class={`${entry.detail ? TWO_LINES : ITEM} ${entry.active ? "bg-row-hover" : ""}`}
            style={PRESS}
            onSelect={() => entry.onSelect?.()}
            {...glide.item(id, entry.active || entry.disabled)}
          >
            <GlideFill glide={glide} id={id} />
            <Face entry={entry} quiet={props.quiet} />
          </MenuItem>
        );
      })}
    </>
  );
}

export function Menu(props: {
  trigger: JSX.Element;
  entries: MenuEntry[];
  width?: number;
  placement?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  onOpenChange?: (open: boolean) => void;
}) {
  const open = signal(false);
  // A menu cannot be anchored elsewhere: it lines up with the other edge instead.
  const atEnd = signal(false);
  const above = signal(false);
  return (
    <BaseMenu
      open={open()}
      onOpenChange={({ open: next }) => {
        if (next && props.entries.length === 0) return;
        open.set(next);
        props.onOpenChange?.(next);
      }}
      onClose={() => {
        atEnd.set(false);
        above.set(false);
      }}
      onPosition={({ placement, bounds }) => {
        if (beyond(bounds).right > 0.5) atEnd.set(true);
        if (fitsAbove(placement, bounds, 8, 36)) above.set(true);
      }}
      placement={above() ? "top" : (props.placement ?? "bottom")}
      align={atEnd() ? "end" : (props.align ?? "start")}
      offset={8}
      margin={EDGE}
      popupClass={POPUP}
      popupStyle={{ width: props.width ?? 220 }}
      trigger={props.trigger}
    >
      <If when={open()}>
        <MenuEntries entries={props.entries} />
      </If>
    </BaseMenu>
  );
}

/**
 * Right-click actions. `entries` is read when the menu opens. Not nsh's
 * `ContextMenu`, which keeps its popup on the screen, not in the window.
 */
export function RightClick(props: {
  trigger: JSX.Element;
  entries: () => MenuEntry[];
  width?: number;
  class?: string;
  onOpenChange?: (open: boolean) => void;
}) {
  const at = signal<{ x: number; y: number } | null>(null);
  const close = () => {
    at.set(null);
    props.onOpenChange?.(false);
  };
  const show = (position: { x: number; y: number }) => {
    // No menu without entries.
    if (props.entries().length === 0) return;
    at.set(position);
    props.onOpenChange?.(true);
  };
  let height = 0;
  const fromKeys = () => show({ x: 8, y: height });
  cleanup(() => releaseMenuKey(fromKeys));
  return (
    <View
      class={props.class}
      onLayout={({ bounds }) => (height = bounds.size.height)}
      onContextMenu={({ position }) => show(position)}
    >
      <MenuKey.Provider value={fromKeys}>{props.trigger}</MenuKey.Provider>
      <If when={at()}>
        <PointMenu x={at()!.x} y={at()!.y} width={props.width} entries={props.entries()} onClose={close} />
      </If>
    </View>
  );
}

export function Popover(props: {
  trigger: JSX.Element;
  children: JSX.Element;
  open?: boolean;
  width?: number;
  placement?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  class?: string;
  onOpenChange?: (open: boolean) => void;
}) {
  // It is placed against a stand-in as large as the trigger, which slides left
  // for as far as the popup would reach past the window.
  const anchor = signal<ViewRef | null>(null);
  const shift = signal(0);
  const above = signal(false);
  let height = 0;
  return (
    <View>
      <BasePopover
        open={props.open}
        onOpenChange={({ open }) => props.onOpenChange?.(open)}
        onClose={() => {
          shift.set(0);
          above.set(false);
        }}
        onPosition={({ placement, bounds }) => {
          // Once: a second report can come before the move took effect.
          const over = Math.min(beyond(bounds).right, bounds.origin.x - EDGE);
          if (over > 0.5 && shift() === 0) shift.set(over);
          if (fitsAbove(placement, bounds, 8, height)) above.set(true);
        }}
        anchor={anchor()}
        placement={above() ? "top" : (props.placement ?? "bottom")}
        align={props.align ?? "start"}
        offset={8}
        margin={EDGE}
        popupClass={`${POPUP} ${props.class ?? "p-3"}`}
        popupStyle={{ width: props.width ?? 300 }}
        trigger={props.trigger}
      >
        {props.children}
      </BasePopover>
      <View
        ref={(node) => anchor.set(node)}
        onLayout={({ bounds }) => (height = bounds.size.height)}
        class="pointer-events-none absolute bottom-0 top-0"
        style={{ left: -shift(), right: shift() }}
      />
    </View>
  );
}

/** How tall the rows draw (`ITEM`, `TWO_LINES`, the separator, a heading). */
const rowHeight = (entry: MenuEntry) =>
  "divider" in entry ? 9 : "heading" in entry ? 24 : "detail" in entry && entry.detail ? 45.1 : 29.6;
const popupHeight = (entries: MenuEntry[]) => entries.reduce((sum, e) => sum + rowHeight(e), 10);

/** The height a menu needs with each submenu opened beside its row. */
function withSubmenus(entries: MenuEntry[], height: number): number {
  let top = 0;
  let needed = height;
  for (const entry of entries) {
    if ("submenu" in entry && entry.submenu) needed = Math.max(needed, top + popupHeight(entry.submenu));
    top += rowHeight(entry);
  }
  return needed;
}

/** A menu at a point of the view around it (a right-click the text surface reports). */
export function PointMenu(props: { x: number; y: number; entries: MenuEntry[]; width?: number; onClose: () => void }) {
  // Moved left or up until it is in the window.
  const dx = signal(0);
  const dy = signal(0);
  const width = () => props.width ?? 220;
  // nsh only flips a submenu at the screen's edge. With no room in the window
  // to the right, its offset carries it across the menu to the left, or in a
  // narrow window only as far as keeps it inside.
  const submenu = signal(0);
  // No menu without entries: whoever asked is told it is closed.
  queueMicrotask(() => {
    if (untracked(() => props.entries.length) === 0) props.onClose();
  });
  return (
    <If when={props.entries.length > 0}>
    <View class="absolute size-0" style={{ left: props.x - dx(), top: props.y - dy() }}>
      <BaseMenu
        open
        onOpenChange={({ open }) => {
          if (!open) props.onClose();
        }}
        onPosition={({ bounds }) => {
          const over = beyond(bounds);
          const left = Math.min(over.right, bounds.origin.x - EDGE);
          const end = bounds.origin.x - Math.max(left, 0) + bounds.size.width;
          const spare = windowSize().width - EDGE - width() - end;
          submenu.set(spare >= 0 ? 0 : end - bounds.size.width - width() >= EDGE ? -2 * width() : spare);
          // Each once: a second report can come before the move took effect.
          if (left > 0.5 && dx() === 0) dx.set(left);
          // A submenu cannot be moved up by itself: the menu leaves it room.
          const needed = withSubmenus(props.entries, bounds.size.height);
          const under = over.bottom + needed - bounds.size.height;
          if (under > 0.5 && dy() === 0) {
            // Above the pointer if it fits there, else as far up as needed.
            const flip = bounds.size.height + 4;
            const flipped = bounds.origin.y - flip >= EDGE && under - flip <= 0;
            dy.set(flipped ? flip : Math.min(under, bounds.origin.y - EDGE));
          }
        }}
        placement="bottom"
        align="start"
        offset={2}
        margin={EDGE}
        popupClass={POPUP}
        popupStyle={{ width: width() }}
        trigger={<View class="size-0" />}
      >
        <MenuEntries entries={props.entries} quiet submenuOffset={submenu} />
      </BaseMenu>
    </View>
    </If>
  );
}
