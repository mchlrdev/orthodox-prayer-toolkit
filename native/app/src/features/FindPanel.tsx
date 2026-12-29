/**
 * Find and replace of one document: the bar under its header and the question
 * before "Replace all". The open Prayer and an Import draft each have their own.
 */
import { cleanup, keymap, Text, View, type InputRef } from "nsh";
import { flushPendingEdits } from "@orthodox-prayer-toolkit/editor/appCommands";
import type { Finder } from "../app/store";
import { shortcut } from "../platform/shortcut";
import { Button, IconButton } from "../ui/Button";
import { TextField } from "../ui/Field";
import { ConfirmDialog } from "../ui/Modal";
import { Tip } from "../ui/Tip";
import { Pressable } from "../ui/Pressable";

export function FindPanel(props: { finder: Finder }) {
  const { now: find, live: liveFind, pick: pickFind } = props.finder;
  const query = pickFind((f) => f.state.query);
  const replaceWith = pickFind((f) => f.state.replaceWith);
  const matchCase = pickFind((f) => f.state.matchCase);
  const wholeWord = pickFind((f) => f.state.wholeWord);
  const expanded = pickFind((f) => f.state.replaceExpanded);
  const count = pickFind((f) => f.matches.length);
  const index = pickFind((f) => f.activeIndex);
  const counter = () => (count() === 0 ? "0 / 0" : `${index() + 1} / ${count()}`);

  // The hook focuses these through its refs.
  const findRef = (input: InputRef) => {
    liveFind().findInputRef.current = input as never;
    setTimeout(() => input.focus(), 0);
  };
  const replaceRef = (input: InputRef) => {
    find().replaceInputRef.current = input as never;
  };
  // Shift+Enter goes back while a field of the bar has the focus; the text keeps
  // the key otherwise. Bound, it never reaches the field's own submit.
  let unbind: (() => void) | null = null;
  const findField = (focused: boolean) => {
    unbind?.();
    unbind = focused ? keymap.bind("shift+enter", () => find().goPrev(), { when: "always" }) : null;
  };
  cleanup(() => unbind?.());

  return (
    // Without the Replace row the original keeps its gap below the Find row.
    <View testID="find-panel" accessibilityLabel="Find and replace" class={expanded() ? "gap-[5px] px-5 pb-3 pt-1" : "gap-[5px] px-5 pb-4 pt-1"}>
      <View class="flex-row items-center gap-2">
        <TextField
          size="find"
          icon="search"
          name="Find"
          testID="find-input"
          placeholder="Find"
          class="min-w-12 flex-1"
          ref={findRef}
          value={query()}
          onChange={(q) => find().patch({ query: q, currentIndex: 0 })}
          onSubmit={() => find().goNext()}
          onFocus={() => findField(true)}
          onBlur={() => findField(false)}
        />
        <View class="flex-row items-center gap-1.5">
          <View class="flex-row gap-1">
            <IconButton
              icon="letter-case"
              iconSize={15}
              size={22}
              label="Match case"
              tip
              pressed={matchCase()}
              onPress={() => find().patch({ matchCase: !matchCase(), currentIndex: 0 })}
            />
            <Pressable
              accessibilityLabel="Whole word"
              accessibilityState={{ pressed: wholeWord() }}
              tooltip={<Tip>Whole word</Tip>}
              onPress={() => find().patch({ wholeWord: !wholeWord(), currentIndex: 0 })}
              class={`size-[22px] items-center justify-center rounded-lg ${wholeWord() ? "bg-brand-soft" : "hover:bg-hover"}`}
            >
              <Text class={`text-[11px] font-bold ${wholeWord() ? "text-brand" : "text-muted-foreground"}`}>W</Text>
            </Pressable>
          </View>
          <Text
            testID="find-counter"
            class={`w-[72px] text-center text-xs ${query() && count() === 0 ? "text-muted-foreground" : "text-foreground"}`}
          >
            {counter()}
          </Text>
          <View class="flex-row gap-0.5">
            <IconButton
              icon="chevron-up"
              size={22}
              label="Previous match"
              tip="Previous (Shift+Enter)"
              disabled={count() === 0}
              onPress={() => find().goPrev()}
            />
            <IconButton
              icon="chevron-down"
              size={22}
              label="Next match"
              tip="Next (Enter)"
              disabled={count() === 0}
              onPress={() => find().goNext()}
            />
          </View>
          <IconButton
            icon="replace"
            iconSize={15}
            size={22}
            label="Toggle replace"
            tip={expanded() ? "Hide replace" : `Replace (${shortcut("Mod+Alt+F")})`}
            pressed={expanded()}
            onPress={() => {
              if (!expanded()) flushPendingEdits();
              find().patch({ replaceExpanded: !expanded() });
            }}
          />
          <IconButton icon="x" size={22} label="Close find" tip="Close (Esc)" onPress={() => find().closeFind()} />
        </View>
      </View>
      <If when={expanded()}>
        <View class="flex-row items-center gap-2">
          <TextField
            size="find"
            icon="replace"
            name="Replace with"
            testID="replace-input"
            placeholder="Replace"
            class="min-w-12 flex-1"
            ref={replaceRef}
            value={replaceWith()}
            onChange={(v) => find().patch({ replaceWith: v })}
            onSubmit={() => find().goNext()}
            onFocus={() => findField(true)}
            onBlur={() => findField(false)}
          />
          <View class="flex-row gap-2">
            <Button size="xs" class="h-7" disabled={count() === 0} onPress={() => { flushPendingEdits(); find().replaceCurrent(); }}>
              Replace
            </Button>
            <Button size="xs" class="h-7" disabled={count() === 0} onPress={() => { flushPendingEdits(); find().requestReplaceAll(); }}>
              Replace all
            </Button>
          </View>
        </View>
      </If>
    </View>
  );
}

export function ReplaceAllDialog(props: { finder: Finder }) {
  const { now: find, pick: pickFind } = props.finder;
  const open = pickFind((f) => f.replaceAllOpen);
  const summary = pickFind((f) => f.replaceAllSummary);
  const message = () => {
    const { count, blockCount } = summary();
    return `Replace ${count} occurrence${count === 1 ? "" : "s"} in ${blockCount} block${blockCount === 1 ? "" : "s"}?`;
  };
  return (
    <ConfirmDialog
      open={open()}
      title="Replace all?"
      message={message()}
      confirmLabel="Replace all"
      removes={false}
      onClose={() => find().cancelReplaceAll()}
      onConfirm={() => find().confirmReplaceAll()}
    />
  );
}
