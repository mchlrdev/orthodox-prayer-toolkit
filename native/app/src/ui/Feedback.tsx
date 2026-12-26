/** Badges, inline alerts and the toast stack. */
import { createMotion, effect, Overlay, signal, Text, untracked, View, type JSX, cleanup } from "nsh";
import { Toast, ToastManager, ToastStack, type ToastEntry } from "nsh/base";
import { Button, IconButton } from "./Button";
import { Icon, type IconName } from "./Icon";
import { exit, leave, move, TOAST_TIMES, tween } from "./motion";

export function Badge(props: { children: string; variant?: "filled" | "light" | "gray"; icon?: IconName; class?: string }) {
  const variant = () => props.variant ?? "light";
  return (
    <View
      class={`h-[18px] flex-row items-center gap-1 rounded-full px-2 ${variant() === "filled" ? "bg-brand-strong" : variant() === "gray" ? "bg-hover-strong" : "bg-brand-soft"} ${props.class ?? ""}`}
    >
      <If when={props.icon}>
        <Icon
          name={props.icon!}
          size={11}
          class={variant() === "filled" ? "tint-on-brand" : variant() === "gray" ? "tint-muted-foreground" : "tint-brand"}
        />
      </If>
      <Text
        class={`text-[11px] font-semibold ${variant() === "filled" ? "text-on-brand" : variant() === "gray" ? "text-muted-foreground" : "text-brand"}`}
      >
        {props.children}
      </Text>
    </View>
  );
}

export function Alert(props: { title: string; children?: JSX.Element; icon?: IconName; class?: string }) {
  return (
    <View role="alert" class={`flex-row gap-2.5 rounded-lg bg-brand-soft p-2.5 ${props.class ?? ""}`}>
      <If when={props.icon}>
        <Icon name={props.icon!} size={16} class="tint-brand" />
      </If>
      <View class="min-w-0 flex-1 gap-1">
        <Text class="text-sm font-bold text-brand">{props.title}</Text>
        {props.children}
      </View>
    </View>
  );
}

export type Notice = {
  color: "dark" | "accent";
  title: string;
  message: string;
  autoClose?: number;
  /** A button on the toast ("Undo"); pressing it dismisses the toast. */
  action?: { label: string; onPress: () => void };
};

const manager = new ToastManager(TOAST_TIMES);
const shown = signal<ToastEntry[]>([]);
let ticker: ReturnType<typeof setInterval> | null = null;
let serial = 0;
/** The toasts' button callbacks, by id: the manager keeps JSON only. */
const actions = new Map<string, () => void>();

function sync(): void {
  shown.set(manager.visible(5));
  for (const id of actions.keys()) if (manager.get(id) === null) actions.delete(id);
  if (shown().length === 0 && ticker !== null) {
    clearInterval(ticker);
    ticker = null;
  } else if (shown().length > 0 && ticker === null) {
    // Runs only while a toast is up.
    ticker = setInterval(() => {
      if (manager.advance(false).changed) sync();
    }, 100);
  }
}

export function toast(notice: Notice): void {
  const id = `notice-${++serial}`;
  if (notice.action) actions.set(id, notice.action.onPress);
  manager.push(id, notice, { timeout: notice.autoClose ?? 4000 });
  sync();
}

function dismiss(id: string): void {
  manager.dismiss(id);
  sync();
}

/**
 * Another Library was opened: a toast's button was made for the one before
 * ("Undo" would act on this one), so those toasts go.
 */
export function dismissActionToasts(): void {
  for (const id of actions.keys()) manager.dismiss(id);
  actions.clear();
  sync();
}

/** How far out by the window's edge a toast starts and ends. */
const ASIDE = 24;

/**
 * One toast: in from the window's edge and out the way it came, as a swipe
 * takes it. The card slides inside nsh's `Toast`, which keeps that view's
 * `translate` for the swipe.
 */
function Card(props: { entry: () => ToastEntry }) {
  const entry = () => props.entry();
  const notice = () => entry().value as Notice;
  const slide = createMotion({ enter: { keyframes: { translateX: [ASIDE, 0] } }, ...tween("moderate") });
  effect(() => {
    if (entry().status !== "ending") return;
    untracked(() => void slide.play({ keyframes: { translateX: [0, ASIDE] }, ...exit("moderate") }));
  });
  return (
    <Toast
      transitionStatus={entry().status}
      accessibilityLabel={notice().message ? `${notice().title}. ${notice().message}` : notice().title}
      onDismissRequest={() => dismiss(entry().id)}
      style={entry().status === "ending" ? leave("opacity", "moderate") : move("opacity", "moderate")}
      startingClass="opacity-0"
      endingClass="opacity-0"
    >
      <View
        class="flex-row items-center gap-3 rounded-lg border border-border bg-popover py-2.5 pl-3.5 pr-2 shadow-lg"
        style={{ transform: slide.transform }}
      >
        <View class="min-w-0 flex-1">
          <Text class={`text-sm font-medium ${notice().color === "accent" ? "text-brand" : "text-popover-foreground"}`}>
            {notice().title}
          </Text>
          <If when={notice().message}>
            <Text class="text-sm text-muted-foreground">{notice().message}</Text>
          </If>
        </View>
        <If when={notice().action}>
          <Button
            size="compact-sm"
            testID="toast-action"
            onPress={() => {
              const onPress = actions.get(entry().id);
              dismiss(entry().id);
              onPress?.();
            }}
          >
            {notice().action?.label ?? ""}
          </Button>
        </If>
        <IconButton icon="x" label="Dismiss notification" iconSize={14} onPress={() => dismiss(entry().id)} />
      </View>
    </Toast>
  );
}

/** The mounted toasters, the window's first. The last one shows: over the topmost dialog. */
const hosts = signal<number[]>([]);
let host = 0;

export function Toaster() {
  const id = ++host;
  // A microtask later, as the dialog count (Modal.tsx).
  queueMicrotask(() => hosts.set([...untracked(hosts), id]));
  cleanup(() => queueMicrotask(() => hosts.set(untracked(hosts).filter((h) => h !== id))));
  return (
    <If when={shown().length > 0 && hosts()[hosts().length - 1] === id}>
      <Overlay class="antialiased bottom-4 right-4">
        <ToastStack placement="bottomRight" class="w-[400px] max-w-full">
          <Each of={shown()} key={(t: ToastEntry) => t.id}>
            {(entry) => <Card entry={entry} />}
          </Each>
        </ToastStack>
      </Overlay>
    </If>
  );
}
