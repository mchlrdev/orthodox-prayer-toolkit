/** What floats over a typing surface: the note button and the speaker choice. */
import { cleanup, View } from "nsh";
import { IconButton } from "../ui/Button";
import { Popover, type MenuEntry } from "../ui/Menu";
import { SpeakerList } from "./SpeakerList";
import type { SpeakerScope } from "./blockEntries";
import type { Rect } from "../editor/types";

export type Box = Rect;

/** Marks the selection (or takes the note under it), centred above its text. */
export function NoteButton(props: {
  /** Where it goes, in the surface's host. */
  style: { left: number; top?: number; bottom?: number };
  over: boolean;
  onPress: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onFocusIn?: () => void;
  onFocusOut?: () => void;
  /** It went away: the pointer or the focus may never have left it. */
  onUnmount?: () => void;
}) {
  cleanup(() => props.onUnmount?.());
  return (
    <View
      testID="note-toolbar"
      class="absolute rounded-lg border border-border bg-popover p-[3px] shadow-sm"
      style={props.style}
      onMouseEnter={() => props.onMouseEnter?.()}
      onMouseLeave={() => props.onMouseLeave?.()}
      onFocusIn={() => props.onFocusIn?.()}
      onFocusOut={() => props.onFocusOut?.()}
    >
      <IconButton
        icon="note"
        tint="tint-brand"
        pressed={props.over}
        label={props.over ? "Remove inline note" : "Mark as inline note"}
        tip
        onPress={() => props.onPress()}
      />
    </View>
  );
}

export function SpeakerPicker(props: {
  x: number;
  y: number;
  entries: MenuEntry[];
  /** An Import draft: the same speaker for all like it. */
  scope?: SpeakerScope | null;
  onClose: () => void;
}) {
  return (
    <View class="absolute" style={{ left: props.x, top: props.y }}>
      <Popover
        open
        width={220}
        class="p-1"
        onOpenChange={(open) => {
          if (!open) props.onClose();
        }}
        trigger={<View class="size-0" />}
      >
        <SpeakerList entries={props.entries} scope={props.scope} onDone={() => props.onClose()} />
      </Popover>
    </View>
  );
}
