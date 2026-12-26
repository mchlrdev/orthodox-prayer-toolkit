/**
 * Fluid Functionalism's fluid hover: one highlight per list, which glides from
 * row to row with the pointer. It is drawn inside the row it is on, so it
 * scrolls with that row, and nsh moves it from the last row's place (a shared
 * element). The rows have no `hover:` or `focus:` fill of their own.
 */
import { createMotion, signal, View, type MouseEvent } from "nsh";
import { leave, TRAVEL, tween } from "./motion";

/** How the highlight comes to a row: out of nothing, from the last row, or at once. */
type Arrival = "fade" | "glide" | "place";

/** Long enough to cross what lies between two rows, short enough to read as gone. */
const GAP_MS = 30;

let lists = 0;

export function createGlide() {
  const list = ++lists;
  const on = signal<string | null>(null);
  const lit = signal(false);
  // A new session is a new shared element: nothing glides in from the old one.
  let session = 0;
  let arrival: Arrival = "place";
  let pointer = "";
  let going: ReturnType<typeof setTimeout> | undefined;

  const show = (id: string, how: Arrival) => {
    clearTimeout(going);
    if (on() === id && lit()) return;
    if (how !== "glide") session++;
    arrival = how;
    lit.set(true);
    on.set(id);
  };
  const hide = () => {
    clearTimeout(going);
    going = setTimeout(() => lit.set(false), GAP_MS);
  };
  const moved = (e: MouseEvent) => {
    pointer = `${e.pagePosition.x},${e.pagePosition.y}`;
  };
  /** A row under a pointer at rest came there by scrolling: no glide after it. */
  const enter = (id: string, e: MouseEvent) => {
    const before = pointer;
    moved(e);
    show(id, pointer === before ? "place" : lit() ? "glide" : "fade");
  };

  return {
    on,
    lit,
    hide,
    take: () => {
      const taken = { how: arrival, key: `glide-${list}-${session}` };
      // Drawn again (a list made the row anew), it is simply there.
      arrival = "place";
      return taken;
    },
    /** A list row's handlers. `apart`: the row takes no part (chosen, it has its own fill). */
    row: (id: () => string, apart?: () => boolean) => ({
      onMouseEnter: (e: MouseEvent) => (apart?.() ? hide() : enter(id(), e)),
      onMouseMove: moved,
      onMouseLeave: hide,
    }),
    /**
     * A menu item's: the highlight is the focus, which the pointer and the keys
     * share. Focus that no pointer brought is the keys', and jumps.
     */
    item: (id: string, apart?: boolean) => ({
      onMouseEnter: (e: MouseEvent) => (apart ? hide() : enter(id, e)),
      onMouseMove: moved,
      onFocusIn: () => (apart ? hide() : show(id, "place")),
      onFocusOut: hide,
    }),
  };
}

export type Glide = ReturnType<typeof createGlide>;

function Highlight(props: { glide: Glide; class: string }) {
  const { how, key } = props.glide.take();
  const appear = how === "fade" ? createMotion({ enter: "fadeIn", ...tween("fast") }) : undefined;
  return (
    <View testID="glide" class="pointer-events-none absolute inset-0" sharedElement={key} sharedTransition={TRAVEL} style={{ opacity: appear?.opacity ?? 1 }}>
      <View class={`absolute inset-0 ${props.class}`} style={{ ...leave("opacity"), opacity: props.glide.lit() ? 1 : 0 }} />
    </View>
  );
}

/** The row's first child, so it lies behind what the row shows. */
export function GlideFill(props: { glide: Glide; id: string; class?: string; off?: boolean }) {
  return (
    <If when={!props.off && props.glide.on() === props.id}>
      <Highlight glide={props.glide} class={props.class ?? "rounded-md bg-row-hover"} />
    </If>
  );
}
