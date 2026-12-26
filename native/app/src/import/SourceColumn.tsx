/**
 * The Source beside the preview (ImportWorkspace.tsx's lead cells and rows
 * after): per Block its Source paragraphs, what the model decided, pairing,
 * and left-out text with "Restore". It is drawn over the editor surface and
 * scrolls with it; the surface keeps room under (and above) its rows for it.
 */
import { computed, effect, Scroll, signal, Text, untracked, View, windowSize, type JSX } from "nsh";
import {
  draftBlockGroup,
  draftBlockPlainText,
  draftBlockSegments,
  draftBlockVisible,
  draftChecks,
  leaveOutOps,
  kindDisplayLabel,
  pickerKinds,
  type DraftBlock,
  type ImportDraft,
  type ImportOp,
  type Prayer,
} from "@orthodox-prayer-toolkit/core";
import {
  markedPieces,
  sample,
  segmentIndex,
  sourceParts,
  type SegmentInfo,
  type SourcePart,
} from "@orthodox-prayer-toolkit/import/importDraft/sourceView";
import {
  pairItems,
  pairOps,
  pairVariants,
  type PairItem,
} from "@orthodox-prayer-toolkit/import/importDraft/editorOps";
import { variantName } from "@orthodox-prayer-toolkit/editor/languageName";
import type { RowRect } from "../editor/types";
import { Icon } from "../ui/Icon";
import { Menu, type MenuEntry } from "../ui/Menu";
import { Spinner } from "../ui/Spinner";
import { IconButton } from "../ui/Button";
import { speakerEntries } from "../features/blockEntries";
import { PRESS } from "../ui/motion";
import { Offer, OFFER_HEIGHT, type OfferView } from "./Offer";
import { Pressable } from "../ui/Pressable";

/** The column's width and the gap to the text, narrower in a narrow window. */
export const sourceWidth = (): number => (windowSize().width < 1100 ? 240 : 340);
export const sourceGap = (): number => (windowSize().width < 1100 ? 20 : 32);

export type ChatMarks = { lines: ReadonlyMap<string, string> };

export type SourceView = {
  draft: () => ImportDraft | null;
  prayer: () => Prayer | null;
  /** The Variant key the preview shows. */
  shown: () => string;
  /** The Block with the caret. */
  active: () => string | null;
  /** The Block in hand as a whole: a left-out one, which has no text to hold the caret. */
  held: () => string | null;
  /** The Block the model looks at now. */
  pending: () => string | null;
  marks: () => ChatMarks | null;
  /** A PDF or picture: the page is the Source column, chips go under Blocks. */
  pages: () => boolean;
  apply: (ops: ImportOp[]) => void;
  /** Its own way: the sorting looks at the pairs this makes anew. */
  pairInOrder: (op: Extract<ImportOp, { op: "pairInOrder" }>) => void;
  select: (blockId: string) => void;
  /** To the Block's first unclear word in this language. */
  showWord: (blockId: string, variant: string) => void;
  /** The suggestion for the Block changed last. */
  offer: OfferView;
  /** The Blocks the suggestion means, while it is pointed at. */
  pointed: () => ReadonlySet<string>;
};

/** What a row's column shows, worked out once per draft. */
function sourceModel(view: SourceView) {
  const draft = view.draft;
  const segments = computed(() => {
    const d = draft();
    return d ? segmentIndex({ ...d, sources: d.sources }) : new Map<string, SegmentInfo>();
  });
  /** Most common font size = body text; larger segments read as headings. */
  const bodySize = computed(() => {
    const counts = new Map<number, number>();
    for (const seg of segments().values()) {
      const size = pxSize(seg.look);
      if (size !== null) counts.set(size, (counts.get(size) ?? 0) + seg.text.length);
    }
    let best: number | null = null;
    for (const [size, n] of counts) if (best === null || n > counts.get(best)!) best = size;
    return best;
  });
  const byId = computed(() => new Map((draft()?.blocks ?? []).map((b) => [b.id, b] as const)));
  /** Left-out blocks (their paragraph, or they alone), under the visible block before them. */
  const excludedAfter = computed(() => {
    const out = new Map<string | null, DraftBlock[]>();
    const d = draft();
    if (!d) return out;
    const excluded = new Set(d.excluded);
    let anchor: string | null = null;
    for (const block of d.blocks) {
      if (draftBlockVisible(d, block)) {
        anchor = block.id;
        continue;
      }
      const own = block.out || draftBlockSegments(block).some((id) => excluded.has(id));
      if (!own) continue;
      const list = out.get(anchor);
      if (list) list.push(block);
      else out.set(anchor, [block]);
    }
    return out;
  });
  const activeGroup = computed(() => {
    const d = draft();
    const block = view.active() ? byId().get(view.active()!) : undefined;
    return d && block ? draftBlockGroup(d, block) : undefined;
  });
  return { segments, bodySize, byId, excludedAfter, activeGroup };
}

type Model = ReturnType<typeof sourceModel>;

function pxSize(look: SegmentInfo["look"]): number | null {
  const n = typeof look.size === "string" ? Number.parseFloat(look.size) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Source-like emphasis: weight, style, larger size. */
function lookClass(look: SegmentInfo["look"], bodySize: number | null): string {
  const size = pxSize(look);
  const tag = typeof look.tag === "string" ? look.tag : "";
  const large = (size !== null && bodySize !== null && size >= bodySize * 1.15) || /^h[1-3]$/.test(tag);
  const italic = look.style === "italic" || look.style === "oblique";
  return [
    large ? "text-sm leading-5" : "text-[13px] leading-5",
    look.weight === "bold" ? "font-semibold" : "",
    italic ? "italic text-muted-foreground" : "text-foreground",
  ].join(" ");
}

/** Segment text with its marks (inline runs that look different). */
function MarkedText(props: { part: SourcePart; class: string }) {
  const pieces = () => markedPieces(props.part.text, props.part.marks);
  return (
    <Text class={props.class}>
      {pieces().map((piece) =>
        piece.mark ? (
          <Text
            class={[
              "bg-brand-faint",
              piece.mark.look.weight === "bold" ? "font-semibold" : "",
              piece.mark.look.style === "italic" ? "italic" : "",
              piece.mark.look.color ? "text-brand" : "",
            ].join(" ")}
          >
            {piece.text}
          </Text>
        ) : (
          piece.text
        ),
      )}
    </Text>
  );
}

function SourceRow(props: {
  part: SourcePart;
  bodySize: number | null;
  peer?: boolean;
  other?: boolean;
  excluded?: boolean;
  title?: string;
  onPress?: () => void;
}) {
  return (
    <Pressable
      testID="source-row"
      accessibilityLabel={`Source ${props.part.n}: ${sample(props.part.text, 60)}`}
      accessibilityDescription={props.title}
      onPress={() => props.onPress?.()}
      class={`w-full flex-row items-start gap-2.5 rounded-md ${props.peer ? "bg-brand-faint" : ""}`}
    >
      <Text class={`w-5 shrink-0 text-right text-[11px] leading-5 ${props.peer ? "text-brand" : "text-faint-foreground"}`}>
        {String(props.part.n)}
      </Text>
      <View class="min-w-0 flex-1">
        <MarkedText
          part={props.part}
          class={`${lookClass(props.part.look, props.bodySize)} ${props.excluded ? "line-through" : ""} ${props.excluded || props.other ? "text-muted-foreground" : ""}`}
        />
      </View>
    </Pressable>
  );
}

const CHIP = "h-6 flex-row items-center gap-1 rounded-lg px-1.5";
const LINK = "cursor-pointer text-xs font-medium text-brand";

function Chip(props: { warning?: boolean; children: JSX.Element; class?: string; testID?: string }) {
  return <View testID={props.testID} class={`${CHIP} ${props.warning ? "bg-warning-soft" : "bg-hover-strong"} ${props.class ?? ""}`}>{props.children}</View>;
}

const chipText = (warning = false) => `text-[11px] leading-4 ${warning ? "text-warning" : "text-muted-foreground"}`;

/** `name` says which Block, for the accessible name ("Restore block 2"). */
function Link(props: { label: string; name: string; testID?: string; onPress: () => void }) {
  return (
    <Pressable testID={props.testID} accessibilityLabel={props.name} onPress={() => props.onPress()} class="justify-center rounded">
      <Text class={LINK}>{props.label}</Text>
    </Pressable>
  );
}

/** The chips and lines under a Block's Source paragraphs. */
function Extras(props: { view: SourceView; model: Model; blockId: string }) {
  const block = () => props.model.byId().get(props.blockId);
  const variant = () => {
    const d = props.view.draft()!;
    return d.variants.find((v) => v.key === props.view.shown()) ?? d.variants[0]!;
  };
  const multilingual = () => (props.view.draft()?.variants.length ?? 0) > 1;

  const firstN = (b: DraftBlock) =>
    (sourceParts(b, props.model.segments(), variant().key)[0] ?? sourceParts(b, props.model.segments())[0])?.n;

  const named = (d: ImportDraft, key: string) => variantName(d.variants.find((v) => v.key === key)!, d.variants);

  /**
   * The menu for the Block's pair in these languages (not the first): take one
   * line, or pair in order from here on (this paragraph with the line chosen,
   * or with none; those after it with the lines that follow). One language's
   * lines: those a paragraph of the first language can take; from a line
   * without one, the paragraphs it can go to.
   */
  const pairMenu = (d: ImportDraft, b: DraftBlock, keys: readonly string[]): MenuEntry[] => {
    const first = d.variants[0]!.key;
    /** By its number and first words. */
    const entry = (item: PairItem, onSelect: () => void, checked = false): MenuEntry => {
      const key = item.from === item.other.id ? item.variant : first;
      const n = sourceParts(item.other, props.model.segments(), key)[0]?.n;
      const words = sample(draftBlockPlainText(d, item.other, key), 28);
      const language = keys.length > 1 ? `${named(d, item.variant)} ` : "";
      return { label: `${language}${n === undefined ? "" : `${n}: `}${words}`, checked, onSelect };
    };
    const items = keys.flatMap((key) => pairItems(d, b, key));
    const one = items.map((item) => entry(item, () => props.view.apply(pairOps(d, item))));
    const after = d.blocks.slice(d.blocks.indexOf(b) + 1).filter((x) => draftBlockVisible(d, x));
    /** The pairs it has, to go on from as they are, or to give on. */
    const current: PairItem[] = b.content[first] ? keys.filter((key) => b.content[key]).map((key) => ({ block: b.id, variant: key, from: b.id, other: b })) : [];
    const rest = [...current, ...items].map((item) =>
      entry(item, () => props.view.pairInOrder({ op: "pairInOrder", block: item.block, variant: item.variant, from: item.from }), current.includes(item)),
    );
    if (after.some((x) => x.content[first])) {
      for (const { variant: key } of current) {
        rest.push({ label: `No ${named(d, key)}`, onSelect: () => props.view.pairInOrder({ op: "pairInOrder", block: b.id, variant: key }) });
      }
    }
    if (after.length === 0 || rest.length === 0) return one;
    return [...one, ...(one.length > 0 ? [{ divider: true } as const] : []), { label: "Pair in order from here on", submenu: rest }];
  };

  const pairs = computed(() => {
    const d = props.view.draft();
    const b = block();
    if (!d || !b || !multilingual() || !draftBlockVisible(d, b)) return null;
    const first = d.variants[0]!.key;
    const shown = variant().key;
    const missing = d.variants.filter((v) => !b.content[v.key]);
    // The other languages of the Block: the first words of each, so a shift shows while scrolling.
    const paired = b.content[shown] ? d.variants.filter((v) => v.key !== shown && b.content[v.key]) : [];
    const active = props.view.active() === b.id;
    if (missing.length === 0 && paired.length === 0) return null;
    return {
      active,
      missing: missing.map((v) => variantName(v, d.variants)),
      entries: pairMenu(d, b, pairVariants(d, b)),
      paired: paired.map((v) => {
        const part = sourceParts(b, props.model.segments(), v.key)[0];
        const language = variantName(v, d.variants);
        // The first language never moves: from its line, the shown one gets another partner.
        const moving = v.key === first ? shown : v.key;
        const words = sample(draftBlockPlainText(d, b, v.key), 60);
        return {
          key: v.key,
          moving,
          words: d.variants.length > 2 ? `${language}: ${words}` : words,
          label: `${language}${part ? ` ${part.n}` : ""}: ${words}`,
          entries: active ? pairMenu(d, b, [moving]) : [],
        };
      }),
    };
  });

  const decided = computed(() => {
    const d = props.view.draft();
    const b = block();
    if (!d || !b) return null;
    const pending = props.view.pending() === b.id;
    const check = draftChecks(d).byBlock.get(b.id);
    const unsure = check?.decisions ?? [];
    // From a printed label in the first draft (the chat's changes carry no confidence).
    const speakerByModel =
      b.speaker !== undefined && b.origin.speaker?.by === "model" && b.origin.speaker.confidence !== undefined;
    const kind = unsure.some((u) => u.what === "kind");
    const speakerUnsure = unsure.some((u) => u.what === "speaker");
    const words = check?.words.get(variant().key)?.map((w) => w.word) ?? [];
    const doubted = check?.pairs ?? [];
    if (!pending && !speakerByModel && !kind && !speakerUnsure && words.length === 0 && doubted.length === 0) return null;
    const speakerName = speakerByModel
      ? (variant().speakers?.[b.speaker!]?.name ??
        d.variants.find((v) => v.speakers?.[b.speaker!])?.speakers?.[b.speaker!]?.name ??
        b.speaker!)
      : null;
    return {
      pending,
      speaker: speakerName,
      speakerUnsure,
      kind: kind ? b.kind : null,
      words,
      pairs: doubted.map(({ variant: key }) => ({
        key,
        label: d.variants.length > 2 ? `Check ${named(d, key)} pair` : "Check pair",
        entries: pairMenu(d, b, [key]),
      })),
    };
  });

  const line = () => props.view.marks()?.lines.get(props.blockId) ?? null;
  /** ✓ beside what it confirms, and only that. */
  const Right = (check: { testID: string; what: string; op: () => ImportOp }) => (
    <IconButton
      icon="check"
      iconSize={12}
      size={20}
      testID={check.testID}
      label={`${check.what} of paragraph ${firstN(block()!) ?? ""} is right`}
      tip="Right as it is"
      onPress={() => props.view.apply([check.op()])}
    />
  );

  return (
    <>
      <If when={decided()}>
        <View class="flex-row flex-wrap items-center gap-1.5 pb-1 pl-[30px] pt-0.5">
          <If when={decided()?.pending}>
            <View accessibilityLabel="Checking">
              <Chip>
                <Spinner size={10} />
              </Chip>
            </View>
          </If>
          <If
            when={decided()?.speaker && decided()!.speakerUnsure}
            else={
              <If when={decided()?.speaker}>
                <Chip>
                  <Icon name="user" size={11} />
                  <Text class={chipText()}>{decided()!.speaker!}</Text>
                </Chip>
              </If>
            }
          >
            <View class="flex-row items-center">
            <Menu
              width={180}
              align="start"
              entries={speakerEntries(
                props.view.prayer()!,
                { lang: variant().lang, variant: variant().variant },
                props.view.prayer()!.structure.find((x) => x.id === props.blockId)!,
                (speaker) => props.view.apply([{ op: "setSpeaker", block: props.blockId, speaker }]),
              )}
              trigger={
                <Pressable
                  testID="unsure-speaker"
                  accessibilityLabel={`${decided()!.speaker}? Paragraph ${firstN(block()!) ?? ""}`}
                  class={`${CHIP} bg-warning-soft hover:opacity-80`}
                  style={PRESS}
                >
                  <View class="size-[5px] rounded-full bg-warning" />
                  <Text class={chipText(true)}>{`${decided()!.speaker}?`}</Text>
                  <Icon name="chevron-down" size={10} />
                </Pressable>
              }
            />
            <Right testID="confirm-speaker" what="Speaker" op={() => ({ op: "confirm", block: props.blockId, what: "speaker" })} />
            </View>
          </If>
          <If when={decided()?.kind}>
            <View class="flex-row items-center">
            <Menu
              width={180}
              align="start"
              entries={pickerKinds(props.view.prayer()!).map((kind) => ({
                label: kindDisplayLabel(kind),
                checked: kind === decided()!.kind,
                onSelect: () => props.view.apply([{ op: "setKind", target: { block: props.blockId }, kind }]),
              }))}
              trigger={
                <Pressable
                  testID="unsure-kind"
                  accessibilityLabel={`${kindDisplayLabel(decided()!.kind!)}? Paragraph ${firstN(block()!) ?? ""}`}
                  class={`${CHIP} bg-warning-soft hover:opacity-80`}
                  style={PRESS}
                >
                  <View class="size-[5px] rounded-full bg-warning" />
                  <Text class={chipText(true)}>{`${kindDisplayLabel(decided()!.kind!)}?`}</Text>
                  <Icon name="chevron-down" size={10} />
                </Pressable>
              }
            />
            <Right testID="confirm-kind" what="Kind" op={() => ({ op: "confirm", block: props.blockId, what: "kind" })} />
            </View>
          </If>
          <Each of={decided()?.pairs ?? []} key={(pair) => pair.key}>
            {(pair) => (
              <View class="flex-row items-center">
                <Menu
                  width={240}
                  align="start"
                  entries={pair().entries}
                  trigger={
                    <Pressable
                      testID="check-pair"
                      accessibilityLabel={`${pair().label} of paragraph ${firstN(block()!) ?? ""}`}
                      class={`${CHIP} bg-warning-soft hover:opacity-80`}
                      style={PRESS}
                    >
                      <View class="size-[5px] rounded-full bg-warning" />
                      <Text class={chipText(true)}>{pair().label}</Text>
                      <Icon name="chevron-down" size={10} />
                    </Pressable>
                  }
                />
                <Right testID="confirm-pair" what="The pair" op={() => ({ op: "confirm", block: props.blockId, what: "pair", variant: pair().key })} />
              </View>
            )}
          </Each>
          <If when={decided()?.words.length}>
            <View class="flex-row items-center">
              <Pressable
                testID="unclear-here"
                accessibilityLabel={`Go to the first unclear word of paragraph ${firstN(block()!) ?? ""}`}
                onPress={() => props.view.showWord(props.blockId, variant().key)}
                class={`${CHIP} bg-warning-soft hover:opacity-80`}
                style={PRESS}
              >
                <View class="size-[5px] rounded-full bg-warning" />
                <Text class={chipText(true)}>{`${decided()!.words.length} unclear`}</Text>
              </Pressable>
              <Right testID="confirm-words" what="The unclear words" op={() => ({ op: "confirmWords", words: decided()!.words })} />
            </View>
          </If>
        </View>
      </If>
      <If when={line()}>
        <Text testID="answer-line" class="py-0.5 pl-[30px] text-[11px] leading-[14px] text-brand">{line()!}</Text>
      </If>
      <If when={pairs()}>
        <View class="flex-row flex-wrap items-center gap-1.5 pb-1 pl-[30px] pt-0.5">
          <If when={pairs()!.missing.length > 0}>
            <View class="flex-row items-center gap-1.5">
            <Chip warning testID="no-partner">
              <View class="size-[5px] rounded-full bg-warning" />
              <Text class={chipText(true)}>{`No ${pairs()!.missing.join(", ")}`}</Text>
            </Chip>
            <If when={pairs()!.entries.length > 0}>
              <Menu
                width={240}
                align="start"
                entries={pairs()!.entries}
                trigger={
                  <Pressable
                    testID="pair-with"
                    accessibilityLabel={`Pair paragraph ${firstN(block()!) ?? ""} with`}
                    class={`${CHIP} bg-hover-strong hover:opacity-80`}
                    style={PRESS}
                  >
                    <Text class={chipText()}>Pair with</Text>
                    <Icon name="chevron-down" size={10} />
                  </Pressable>
                }
              />
            </If>
          </View>
          </If>
          <Each of={pairs()?.paired ?? []} key={(p) => p.key}>
            {(pair) => (
              // As high with the caret as without, so nothing moves when it arrives.
              <View class="h-[22px] w-full flex-row items-center gap-2">
                <If
                  when={pairs()!.active}
                  else={
                    <Text testID="partner" class="min-w-0 flex-1 px-1.5 line-clamp-1 text-[11px] leading-[14px] text-muted-foreground">
                      {pair().words}
                    </Text>
                  }
                >
                  <Menu
                    width={240}
                    align="start"
                    entries={pair().entries}
                    trigger={
                      <Pressable
                        testID="paired-with"
                        accessibilityLabel={`${pair().label}, change the pair`}
                        class={`${CHIP} min-w-0 shrink bg-hover-strong hover:opacity-80`}
                        style={PRESS}
                      >
                        <Text class={`${chipText()} min-w-0 line-clamp-1`}>{pair().words}</Text>
                        <Icon name="chevron-down" size={10} />
                      </Pressable>
                    }
                  />
                  <Link
                    label="Unpair"
                    name={`Unpair ${named(props.view.draft()!, pair().moving)} from paragraph ${firstN(block()!) ?? ""}`}
                    onPress={() => props.view.apply([{ op: "unpairVariant", block: props.blockId, variant: pair().moving }])}
                  />
                </If>
              </View>
            )}
          </Each>
        </View>
      </If>
    </>
  );
}

/** The Source paragraphs of one Block. */
function LeadCell(props: { view: SourceView; model: Model; blockId: string }) {
  const shown = computed(() => {
    const d = props.view.draft();
    const block = props.model.byId().get(props.blockId);
    if (!d || !block) return null;
    const multilingual = d.variants.length > 1;
    const variant = d.variants.find((v) => v.key === props.view.shown()) ?? d.variants[0]!;
    const own = sourceParts(block, props.model.segments(), multilingual ? variant.key : undefined);
    // A block without the shown language: its other language's source, dimmed.
    const parts = own.length > 0 ? own : multilingual ? sourceParts(block, props.model.segments()) : [];
    const other = own.length === 0 && parts.length > 0;
    const group = props.model.activeGroup();
    const peer = group !== undefined && props.view.active() !== block.id && draftBlockGroup(d, block) === group;
    const title = other
      ? `Only in ${Object.keys(block.content)
          .map((key) => {
            const found = d.variants.find((v) => v.key === key);
            return found ? variantName(found, d.variants) : key;
          })
          .join(", ")}`
      : undefined;
    return { parts, other, peer, title };
  });
  return (
    <View class="gap-1.5 pb-2 pl-2 pt-2.5">
      {(shown()?.parts ?? []).map((part) => (
        <SourceRow
          part={part}
          bodySize={props.model.bodySize()}
          peer={shown()!.peer}
          other={shown()!.other}
          title={shown()!.title}
          onPress={() => props.view.select(props.blockId)}
        />
      ))}
      <Extras view={props.view} model={props.model} blockId={props.blockId} />
    </View>
  );
}

/** Beside a page picture there is no source column: a Block without the shown language shows its own words here. */
function StrayCell(props: { view: SourceView; model: Model; blockId: string }) {
  const parts = computed(() => {
    const d = props.view.draft();
    const block = props.model.byId().get(props.blockId);
    if (!d || !block || block.content[props.view.shown()] !== undefined) return [];
    return sourceParts(block, props.model.segments());
  });
  return (
    <View class="gap-1.5">
      {parts().map((part) => (
        <SourceRow part={part} bodySize={props.model.bodySize()} other onPress={() => props.view.select(props.blockId)} />
      ))}
    </View>
  );
}

/** Left-out text after a Block (or before the first one). */
function LeftOut(props: { view: SourceView; model: Model; anchor: string | null }) {
  const blocks = () => props.model.excludedAfter().get(props.anchor) ?? [];
  const parts = (block: DraftBlock) => sourceParts(block, props.model.segments());
  return (
    <View>
      <Each of={blocks()} key={(b) => b.id}>
        {(block) => {
          const marked = () => props.view.marks()?.lines.has(block().id) || props.view.pointed().has(block().id);
          /** Left out by the sorting, and not yet said to be right. */
          const guess = () => Boolean(block().origin.out);
          return (
            // Over the next row, which the offer reaches into.
            <View class={props.view.offer.suggestion()?.block === block().id ? "z-10" : ""}>
            <View
              testID="left-out"
              class={`gap-1.5 rounded-lg py-2 pl-2 ${marked() ? "bg-brand-faint" : props.view.held() === block().id ? "bg-hover-strong" : ""}`}
            >
              {parts(block()).map((part) => (
                <SourceRow part={part} bodySize={props.model.bodySize()} excluded />
              ))}
              <View class="flex-row items-center gap-2 pl-[30px]">
                <View class="flex-row items-center gap-1">
                  <Icon name="circle-off" size={11} />
                  <Text class="text-[11px] text-muted-foreground">{guess() ? "Left out?" : "Left out"}</Text>
                </View>
                <If when={guess()}>
                  <IconButton
                    icon="check"
                    iconSize={12}
                    size={20}
                    testID="confirm-out"
                    label={`Leaving out paragraph ${parts(block())[0]?.n ?? ""} is right`}
                    tip="Right as it is"
                    onPress={() => props.view.apply([{ op: "confirm", block: block().id, what: "out" }])}
                  />
                </If>
                <Link
                  label="Restore"
                  testID="restore"
                  name={`Restore paragraph ${parts(block())[0]?.n ?? ""}`}
                  onPress={() => props.view.apply(leaveOutOps(props.view.draft()!, [block().id], false))}
                />
              </View>
              <If when={props.view.marks()?.lines.get(block().id) && props.view.marks()!.lines.get(block().id) !== "Left out"}>
                <Text class="pl-[30px] text-[11px] text-brand">{props.view.marks()!.lines.get(block().id)!}</Text>
              </If>
            </View>
            <If when={props.view.offer.suggestion()?.block === block().id}>
              <View class="absolute left-[22px] right-0" style={{ bottom: -OFFER_HEIGHT / 2 }}>
                <Offer view={props.view.offer} />
              </View>
            </If>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

/**
 * The column for `EditorHost`: what to draw over the surface, and the room the
 * rows have to leave for it, worked out from what was drawn.
 */
export function sourceColumn(view: SourceView) {
  const model = sourceModel(view);
  /** Measured heights by Block: the lead cell, what follows, what precedes. */
  const sizes = { lead: new Map<string, number>(), after: new Map<string, number>(), head: new Map<string, number>() };
  const measured = signal(0);
  let pending = false;
  const measure = (map: Map<string, number>, id: string, height: number) => {
    if (Math.abs((map.get(id) ?? 0) - height) < 0.5) return;
    map.set(id, height);
    if (pending) return;
    pending = true;
    // One update of the rows for all that was measured in this frame.
    queueMicrotask(() => {
      pending = false;
      measured.set(untracked(measured) + 1);
    });
  };
  const tails = signal<ReadonlyMap<string, number>>(new Map());
  const heads = signal<ReadonlyMap<string, number>>(new Map());
  let rects: () => RowRect[] = () => [];
  const attached = signal(0);

  // The room each row in view needs, from its own height and the column's.
  effect(() => {
    attached();
    measured();
    const rows = rects();
    untracked(() => {
      const oldTails = tails();
      const oldHeads = heads();
      const nextTails = new Map(oldTails);
      const nextHeads = new Map(oldHeads);
      let changed = false;
      for (const row of rows) {
        const id = row.blockId;
        // Of the report itself: it may be some frames older than the newest room.
        const text = row.height - row.head - row.tail;
        const lead = view.pages() ? 0 : (sizes.lead.get(id) ?? 0);
        const after = sizes.after.get(id) ?? 0;
        const tail = Math.round(Math.max(0, lead - text) + after);
        // Only what still has something above it keeps the room.
        const above = id === firstBlock() && model.excludedAfter().has(null);
        const head = above ? Math.round(sizes.head.get(id) ?? 0) : 0;
        if (Math.abs((oldTails.get(id) ?? 0) - tail) >= 1) {
          nextTails.set(id, tail);
          changed = true;
        }
        if (Math.abs((oldHeads.get(id) ?? 0) - head) >= 1) {
          nextHeads.set(id, head);
          changed = true;
        }
      }
      if (!changed) return;
      tails.set(nextTails);
      heads.set(nextHeads);
    });
  });

  const firstBlock = () => view.prayer()?.structure[0]?.id;

  function Row(props: { row: () => RowRect }): JSX.Element {
    const id = () => props.row().blockId;
    const head = () => props.row().head;
    const textHeight = () => props.row().height - props.row().tail - head();
    const beside = () => (view.pages() ? 0 : (sizes.lead.get(id()) ?? 0));
    const marked = () => view.marks()?.lines.has(id()) === true;
    const offered = () => view.offer.suggestion()?.block === id();
    const pointed = () => view.pointed().has(id());
    const column = () => (view.pages() ? props.row().x : props.row().x - sourceWidth() - sourceGap());
    const columnWidth = () => (view.pages() ? props.row().width : sourceWidth());
    return (
      <>
        <If when={pointed()}>
          <View
            testID="offered-row"
            class="pointer-events-none absolute rounded-[10px] bg-brand-faint"
            style={{ left: column(), top: props.row().top + head(), width: props.row().x + props.row().width - column(), height: textHeight() }}
          />
        </If>
        <If when={marked()}>
          <View
            testID="marked-row"
            class="pointer-events-none absolute rounded-[10px] bg-brand-faint"
            style={{ left: props.row().x, top: props.row().top + head(), width: props.row().width, height: textHeight() }}
          />
        </If>
        <If when={id() === firstBlock() && model.excludedAfter().has(null)}>
          <View class="absolute" style={{ left: column(), top: props.row().top, width: columnWidth() }}>
            <View onLayout={({ bounds }) => measure(sizes.head, id(), bounds.size.height)}>
              <LeftOut view={view} model={model} anchor={null} />
            </View>
          </View>
        </If>
        <If when={!view.pages()}>
          <View class="absolute" style={{ left: column(), top: props.row().top + head(), width: sourceWidth() }}>
            <View onLayout={({ bounds }) => measure(sizes.lead, id(), bounds.size.height)}>
              <LeadCell view={view} model={model} blockId={id()} />
            </View>
          </View>
        </If>
        <View
          class="absolute"
          style={{
            left: column(),
            top: props.row().top + head() + Math.max(textHeight(), measured() >= 0 ? beside() : 0),
            width: columnWidth(),
          }}
        >
          <View onLayout={({ bounds }) => measure(sizes.after, id(), bounds.size.height)}>
            <If when={view.pages()}>
              <StrayCell view={view} model={model} blockId={id()} />
              <Extras view={view} model={model} blockId={id()} />
            </If>
            <LeftOut view={view} model={model} anchor={id()} />
          </View>
        </View>
        <If when={offered()}>
          {/* Over the next row: its lower half reaches there, and its buttons must take the press. */}
          <View
            class={`absolute z-10 flex-row ${view.pages() ? "justify-end" : ""}`}
            style={{
              left: column() + (view.pages() ? 0 : 22),
              width: columnWidth() - (view.pages() ? 0 : 22),
              top: props.row().top + head() + (view.pages() ? textHeight() : measured() >= 0 ? beside() : 0) - OFFER_HEIGHT / 2,
            }}
          >
            <Offer view={view.offer} />
          </View>
        </If>
      </>
    );
  }

  return {
    tails,
    heads,
    /** Everything is left out: no row is there to hang the text on, so it is listed by itself. */
    alone: (): JSX.Element => (
      <Scroll testID="all-left-out" class="flex-1" contentClass="px-6 py-6">
        <View style={{ maxWidth: sourceWidth() + 200 }}>
          <LeftOut view={view} model={model} anchor={null} />
        </View>
      </Scroll>
    ),
    layer: (rows: () => RowRect[]): JSX.Element => {
      rects = rows;
      queueMicrotask(() => attached.set(untracked(attached) + 1));
      return (
        <View testID="source-column">
          <Each of={rows()} key={(r) => r.blockId}>
            {(row) => <Row row={row} />}
          </Each>
        </View>
      );
    },
  };
}
