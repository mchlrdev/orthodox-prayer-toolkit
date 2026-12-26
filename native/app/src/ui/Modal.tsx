/** Mantine's centred Modal: title row with close button, scrolling body. */
import { cleanup, effect, keymap, Scroll, Text, untracked, View, windowSize, type JSX, type ScrollRef } from "nsh";
import { Dialog } from "nsh/base";
import { Button, IconButton } from "./Button";
import { Toaster } from "./Feedback";
import { dialogTurn, type DialogRank } from "./dialogStack";
import { Reveal, revealIn } from "./reveal";

const WIDTH = { sm: 380, md: 440, lg: 620, xl: 760 } as const;

export { modalCount } from "./dialogStack";

export function Modal(props: {
  open: boolean;
  title: string;
  size?: keyof typeof WIDTH;
  /** A dialog that may not be dismissed (busy, or a decision). */
  locked?: boolean;
  /** "guard": asked before something is lost. "waits": opens by itself. */
  rank?: DialogRank;
  children: JSX.Element;
  footer?: JSX.Element;
  /** Space between the footer buttons: Mantine's Group gap of that dialog. */
  footerGap?: "xs" | "sm" | "md";
  /** Short dialogs: the buttons follow the content, by Mantine's Stack gap. */
  footerFlush?: boolean;
  /** The body lays itself out (no padding, no scrolling of its own). */
  bare?: boolean;
  /** A rule under the title (the settings dialogs). */
  divided?: boolean;
  /** A fixed height, for panes with their own scrolling. */
  height?: number;
  /** A cap below the window's own (What's new). */
  cap?: number;
  onClose: () => void;
  /** Shortcuts of this dialog ("mod+enter"): no other way binds keys for one. */
  keys?: Record<string, () => void>;
}) {
  let scroll: ScrollRef | null = null;
  let offset = 0;
  const reveal = revealIn(
    () => scroll,
    () => offset,
  );
  const maxHeight = () => Math.max(240, Math.min(props.cap ?? Infinity, windowSize().height - (props.cap ? 64 : 84)));
  const footerClass = () =>
    `flex-row justify-end pb-4 ${props.footerFlush ? "pt-4" : "pt-2"} ${props.footerGap === "xs" ? "gap-1.5" : props.footerGap === "sm" ? "gap-2.5" : "gap-4"}`;
  const turn = dialogTurn(() => props.rank ?? "user", () => props.open);
  // Keys of the dialog, bound only while it is the one in front.
  effect(() => {
    if (!props.keys || !turn.shown()) return;
    cleanup(keymap.bind(untracked(() => props.keys)!, { when: "always" }));
  });
  const locked = () => props.locked || !turn.shown();
  return (
    // Another one has its place: this one keeps what was typed, not drawn and
    // out of the pointer's way (the dialogs stack in the tree's order).
    <View class={turn.shown() ? "absolute" : "absolute hidden"}>
    <Dialog
      open={props.open && turn.mounted()}
      animation="fade"
      accessibilityLabel={props.title}
      closeOnEscape={!locked()}
      closeOnBackdropPress={!locked()}
      onOpenChange={({ open }) => {
        if (!open) props.onClose();
      }}
      testID={`dialog:${props.title}`}
      backdropClass="bg-scrim"
      class="antialiased m-auto max-w-[94%] overflow-hidden rounded-2xl bg-popover shadow-lg dark:border dark:border-border dark:bg-background"
      style={{ width: WIDTH[props.size ?? "md"], maxHeight: maxHeight() }}
    >
      <If when={props.open && turn.mounted()}>
        <View
          class="shrink"
          style={props.height ? { height: Math.min(props.height, maxHeight()) } : { maxHeight: maxHeight() }}
          onLayout={() => {}}
        >
          <View
            class={`flex-row items-center justify-between pl-4 pr-2 h-[60px] ${props.divided ? "border-b border-border" : ""}`}
          >
            <Text role="header" class="text-base text-popover-foreground">
              {props.title}
            </Text>
            <IconButton icon="x" label="Close" size={34} iconSize={21} disabled={props.locked} onPress={() => props.onClose()} />
          </View>
          <Reveal.Provider value={reveal}>
            <If
              when={props.bare}
              else={
                // Only the content scrolls: the buttons stay in sight.
                <Scroll
                  ref={(node: ScrollRef) => (scroll = node)}
                  class="min-h-0 shrink"
                  contentClass={props.footer ? "px-4" : "px-4 pb-4"}
                  onScroll={(e) => (offset = e.offset.y)}
                >
                  {props.children}
                </Scroll>
              }
            >
              <View class="min-h-0 flex-1">{props.children}</View>
            </If>
            <If when={props.footer}>
              <View class={`shrink-0 px-4 ${footerClass()}`}>{props.footer}</View>
            </If>
          </Reveal.Provider>
          {/* A toast's button must be in reach while the dialog is open. */}
          <Toaster />
        </View>
      </If>
    </Dialog>
    </View>
  );
}

export function ConfirmDialog(props: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** The brand color: what it does removes something. Else the neutral primary. */
  removes?: boolean;
  loading?: boolean;
  rank?: DialogRank;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      footerGap="xs"
      footerFlush
      open={props.open}
      title={props.title}
      size="sm"
      rank={props.rank}
      locked={props.loading}
      onClose={() => props.onClose()}
      footer={
        <>
          <Button variant="default" disabled={props.loading} onPress={() => props.onClose()}>
            {props.cancelLabel ?? "Cancel"}
          </Button>
          <Button variant={props.removes === false ? "filled" : "accent"} testID="confirm" loading={props.loading} onPress={() => props.onConfirm()}>
            {props.confirmLabel ?? "Delete"}
          </Button>
        </>
      }
    >
      <Text class="text-sm text-popover-foreground">{props.message}</Text>
    </Modal>
  );
}
