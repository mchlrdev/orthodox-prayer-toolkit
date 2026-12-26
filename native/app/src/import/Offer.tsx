/**
 * "Give Priest to 3 more" beside the Block that was just changed by hand: one line
 * with the action and a dismiss button. It is drawn in the gap under the
 * Block's Source paragraphs, so it moves no text and covers none, and it never
 * takes the focus by itself (`focusOffer` is the keyboard's way to it).
 */
import { cleanup, keymap, Text, View, type ViewRef } from "nsh";
import { kindDisplayLabel, type ImportSuggestion } from "@orthodox-prayer-toolkit/core";
import { Icon } from "../ui/Icon";
import { Tip } from "../ui/Tip";
import { PRESS } from "../ui/motion";
import { shortcut } from "../platform/shortcut";
import { Pressable } from "../ui/Pressable";

export const OFFER_SHORTCUT = "Mod+Alt+J";
/** Half of the line stands in the padding above, half in the padding below. */
export const OFFER_HEIGHT = 24;

export type OfferView = {
  suggestion: () => ImportSuggestion | null;
  speakerName: (id: string) => string;
  accept: () => void;
  dismiss: () => void;
  /** Escape, after the keyboard went to it. */
  leave: () => void;
  /** The pointer or the focus is on it: the Blocks it means are marked. */
  point: (on: boolean) => void;
};

/** What the button does, and to how many: "Give Priest to 3 more". */
export function offerAction(suggestion: ImportSuggestion, speakerName: (id: string) => string): string {
  const edit = suggestion.edit;
  const more = `${suggestion.targets.length} more`;
  switch (edit.what) {
    case "kind":
      return `Set ${more} to ${kindDisplayLabel(edit.kind)}`;
    case "speaker":
      return `Give ${speakerName(edit.speaker)} to ${more}`;
    case "leaveOut":
      return `Leave out ${more}`;
    case "restore":
      return `Restore ${more}`;
    case "label":
      return `Remove label from ${more}`;
    case "note":
      return edit.note ? `Mark ${more} as annotation` : `Remove annotation from ${more}`;
  }
}

let action: ViewRef | null = null;

/** ⌥⌘J: the keyboard goes to the suggestion's button. */
export function focusOffer(): void {
  action?.focus();
}

export function Offer(props: { view: OfferView }) {
  const suggestion = () => props.view.suggestion();
  const name = () => (suggestion() ? offerAction(suggestion()!, props.view.speakerName) : "");
  let unbind: (() => void) | null = null;
  const blur = () => {
    unbind?.();
    unbind = null;
    props.view.point(false);
  };
  const focus = () => {
    props.view.point(true);
    unbind ??= keymap.bind("escape", () => props.view.leave(), { when: "always", passThrough: true });
  };
  cleanup(() => {
    blur();
    action = null;
  });
  return (
    <View
      testID="offer"
      role="status"
      class="flex-row items-center gap-1.5 self-start rounded-md border border-border bg-popover px-0.5"
      style={{ height: OFFER_HEIGHT }}
      onMouseEnter={() => props.view.point(true)}
      onMouseLeave={() => props.view.point(false)}
    >
      <View tooltip={<Tip>{shortcut(OFFER_SHORTCUT)}</Tip>}>
        <Pressable
          testID="offer-accept"
          ref={(node: ViewRef) => void (action = node)}
          accessibilityLabel={name()}
          onPress={() => props.view.accept()}
          onFocusIn={focus}
          onFocusOut={blur}
          class="justify-center rounded px-1 hover:bg-hover focus-visible:bg-hover-strong"
          style={PRESS}
        >
          <Text class="text-[11px] font-medium leading-4 text-brand">{name()}</Text>
        </Pressable>
      </View>
      <Pressable
        testID="offer-dismiss"
        accessibilityLabel="Dismiss suggestion"
        onPress={() => props.view.dismiss()}
        onFocusIn={focus}
        onFocusOut={blur}
        class="size-6 items-center justify-center rounded hover:bg-hover focus-visible:bg-hover-strong"
      >
        <Icon name="x" size={10} />
      </Pressable>
    </View>
  );
}
