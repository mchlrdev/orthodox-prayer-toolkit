/**
 * Print settings of the open Prayer, in the right sidebar while the print
 * view is on. Two tabs: **Selection** (what was picked on the pages: the Kind
 * of the Block with the caret, an Insert, a side of the cover) and **Book**
 * (the edition: page, text, colours, cover). Every field comes from Core's
 * property tables (`printProps.ts`): a value the layout does not set shows
 * what it inherits, quieter; a set value can inherit again (↺).
 * Changes are saved with the Prayer (Save).
 */
import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from "react";
import {
  ActionIcon,
  Autocomplete,
  Button,
  Menu,
  NumberInput,
  SegmentedControl,
  Select,
  Switch,
  Textarea,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import {
  IconArrowBackUp,
  IconArrowDown,
  IconArrowUp,
  IconChevronDown,
  IconChevronRight,
  IconDots,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import {
  addEdition,
  colorIdFor,
  COVER_PROPS,
  coverImageWidthMm,
  imageDpi,
  insertImageWidthMm,
  resolveCover,
  setCoverValue,
  spineWidthMm,
  type CoverImage,
  type CoverSettings,
  dataUrlBytes,
  dataUrlPixelSize,
  INSERT_LABELS,
  insertPropsFor,
  moveInsert,
  plainText,
  removeEdition,
  removeInsert,
  renameEdition,
  resolveInsert,
  sanitizeLayoutFile,
  setInsertValue,
  setLayoutInserts,
  updateInsert,
  type InsertSettings,
  type PrintInsert,
  copyLayoutStyle,
  restyleLayout,
  DEFAULT_PRINT_COLORS,
  isLayoutPath,
  kindDisplayLabel,
  kindPropsFor,
  LANGUAGE_SCALE_MAX,
  LANGUAGE_SCALE_MIN,
  PAGE_PROPS,
  PRINT_PSEUDO_KINDS,
  resetKind,
  resolvePrint,
  setKindFont,
  setKindValue,
  setLanguagePrint,
  setLayoutColor,
  setLayoutValue,
  TEXT_PROPS,
  EMPTY_LAYOUT,
  type PrayerLayout,
  type Prayer,
  type PrintColor,
  type PrintPropDef,
  type PrintValue,
  type ResolvedPrint,
  type StyleMap,
} from "@orthodox-prayer-toolkit/core";
import { getToolkitApi } from "../api";
import type { CoverSide, PrayerLayoutState } from "@orthodox-prayer-toolkit/editor/usePrayerLayout";
import { PRINT_IMAGE_ACCEPT, readPrintImage } from "../printImages";
import { libraryFontsReady } from "../printFonts";
import { languageName } from "@orthodox-prayer-toolkit/editor/languageName";
import type { ActiveVariant } from "@orthodox-prayer-toolkit/editor/variant";

type Props = {
  prayer: Prayer;
  /** Columns of the print view (the first two visible Variants). */
  columns: ActiveVariant[];
  styles: StyleMap;
  layoutState: PrayerLayoutState;
  libraryRoot: string | null;
  /** Prayer file of the open Prayer (to leave it out of "Use the look of"). */
  prayerPath: string | null;
  /** Shown above the tabs (the Content outline's button). */
  head?: ReactNode;
};

const CLOSED_KEY = "opt.printPane.closed";

/** Cover groups per side picked on the pages; the rest is in Book → Cover. */
const SIDE_GROUPS: Record<CoverSide, string[]> = {
  front: ["Front", "Front image"],
  back: ["Back", "Back image"],
  spine: ["Spine"],
};
const SIDE_TITLES: Record<CoverSide, string> = { front: "Front cover", back: "Back cover", spine: "Spine" };
const BOOK_COVER_GROUPS = ["Cover", "Print"];

/** Font families the print engine knows (bundled, installed, the Library's); empty until loaded. */
function useEngineFamilies(libraryRoot: string | null): string[] {
  const [families, setFamilies] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void libraryFontsReady(libraryRoot)
      .then(() => getToolkitApi().typesetFamilies())
      .then((list) => live && setFamilies(list))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [libraryRoot]);
  return families;
}

function fontCss(family: string): string {
  return `"${family.replace(/["\\]/g, "")}", var(--opt-prayer-font)`;
}

function kindLabel(id: string): string {
  return id in PRINT_PSEUDO_KINDS ? PRINT_PSEUDO_KINDS[id as keyof typeof PRINT_PSEUDO_KINDS] : kindDisplayLabel(id);
}

// ── Sections and rows ───────────────────────────────────────────────────

/** Section titles the user closed, remembered. */
function useClosedSections(): [Set<string>, (title: string) => void] {
  const [closed, setClosed] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const toggle = (title: string) =>
    setClosed((prev) => {
      const next = new Set(prev);
      if (next.has(title)) next.delete(title);
      else next.add(title);
      localStorage.setItem(CLOSED_KEY, JSON.stringify([...next]));
      return next;
    });
  return [closed, toggle];
}

const SectionsContext = createContext<{ closed: Set<string>; toggle: (title: string) => void }>({
  closed: new Set(),
  toggle: () => undefined,
});

/** Body attribute: a field of a section with guides has focus (the trim line shows). */
const GUIDES_ATTR = "data-print-guides";

/**
 * Focus in a section with guides marks the body, for the trim line on the
 * pages. Not a `body:has(… :focus-within)` rule: that one restyles every
 * page on any focus or DOM change.
 */
function useGuidesFocus(guides: boolean | undefined) {
  const inside = useRef(false);
  useEffect(
    () => () => {
      if (inside.current) document.body.removeAttribute(GUIDES_ATTR);
    },
    [],
  );
  if (!guides) return {};
  return {
    onFocus: () => {
      inside.current = true;
      document.body.setAttribute(GUIDES_ATTR, "true");
    },
    onBlur: (event: FocusEvent) => {
      const next = event.relatedTarget instanceof Element ? event.relatedTarget : null;
      if (next?.closest(".print-section[data-guides]")) return;
      inside.current = false;
      document.body.removeAttribute(GUIDES_ATTR);
    },
  };
}

function Section({ title, children, guides }: { title: string; children: ReactNode; guides?: boolean }) {
  const sections = useContext(SectionsContext);
  const open = !sections.closed.has(title);
  const focus = useGuidesFocus(guides);
  return (
    <section className="print-section" data-guides={guides ? "true" : undefined} {...focus}>
      <UnstyledButton className="print-section-head" aria-expanded={open} onClick={() => sections.toggle(title)}>
        <span>{title}</span>
        {open ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
      </UnstyledButton>
      {open ? <div className="print-section-body">{children}</div> : null}
    </section>
  );
}

function Row({
  label,
  set,
  onReset,
  children,
  wide,
}: {
  label: string;
  set: boolean;
  onReset?: () => void;
  children: ReactNode;
  /** Label above a full-width control (long text). */
  wide?: boolean;
}) {
  return (
    <div className="print-field" data-set={set ? "true" : undefined} data-wide={wide ? "true" : undefined}>
      <div className="print-field-label">
        <span>{label}</span>
        {set && onReset ? (
          <ActionIcon
            className="print-field-reset"
            size={18}
            variant="subtle"
            color="gray"
            aria-label={`Reset ${label}`}
            onClick={onReset}
          >
            <IconArrowBackUp size={12} />
          </ActionIcon>
        ) : null}
      </div>
      <div className="print-field-control">
        {children}
      </div>
    </div>
  );
}

function ValueInput({
  def,
  value,
  set,
  colors,
  onChange,
}: {
  def: PrintPropDef<never, never>;
  value: PrintValue;
  set: boolean;
  colors: Record<string, PrintColor>;
  onChange: (value: PrintValue | undefined) => void;
}) {
  const className = set ? undefined : "print-inherited";
  switch (def.type) {
    case "number":
      return (
        <NumberInput
          size="xs"
          className={className}
          aria-label={def.label}
          value={value as number}
          min={def.min}
          max={def.max}
          step={def.step}
          hideControls
          decimalScale={def.step < 0.01 ? 3 : def.step < 0.1 ? 2 : def.step < 1 ? 1 : 0}
          suffix={def.unit === "×" ? " ×" : ` ${def.unit}`}
          clampBehavior="blur"
          onChange={(v) => {
            if (typeof v === "number" && Number.isFinite(v)) onChange(v);
          }}
        />
      );
    case "enum":
      // Two or three short choices read at a glance; more go in a list.
      return def.options.length <= 3 && def.options.reduce((n, o) => n + o.label.length, 0) <= 16 ? (
        <SegmentedControl
          size="xs"
          fullWidth
          className={className}
          aria-label={def.label}
          data={def.options.map((o) => ({ value: o.value, label: o.label }))}
          value={value as string}
          onChange={(v) => onChange(v)}
        />
      ) : (
        <Select
          size="xs"
          className={className}
          aria-label={def.label}
          data={def.options.map((o) => ({ value: o.value, label: o.label }))}
          value={value as string}
          allowDeselect={false}
          comboboxProps={{ withinPortal: true }}
          onChange={(v) => v !== null && onChange(v)}
        />
      );
    case "bool":
      return (
        <Switch
          size="xs"
          className={className}
          aria-label={def.label}
          checked={value as boolean}
          onChange={(e) => onChange(e.currentTarget.checked)}
        />
      );
    case "color":
      return (
        <Select
          size="xs"
          className={className}
          aria-label={def.label}
          data={[
            ...(def.none ? [{ value: "none", label: def.none }] : []),
            ...Object.entries(colors).map(([id, c]) => ({ value: id, label: c.name })),
          ]}
          value={value as string}
          allowDeselect={false}
          comboboxProps={{ withinPortal: true }}
          leftSection={<Swatch color={colors[value as string]} />}
          renderOption={({ option }) => (
            <span className="print-color-option">
              <Swatch color={colors[option.value]} />
              {option.label}
            </span>
          )}
          onChange={(v) => v !== null && onChange(v)}
        />
      );
    case "text":
      return def.lines ? (
        <Textarea
          size="xs"
          className={className}
          aria-label={def.label}
          value={value as string}
          maxLength={def.maxLength}
          autosize
          minRows={def.lines}
          maxRows={12}
          onChange={(e) => onChange(e.currentTarget.value)}
        />
      ) : (
        <TextInput
          size="xs"
          className={className}
          aria-label={def.label}
          value={value as string}
          maxLength={def.maxLength}
          onChange={(e) => onChange(e.currentTarget.value)}
        />
      );
  }
}

/** Approximate screen colour of a CMYK swatch. */
function swatchCss(color: PrintColor | undefined): string {
  if (!color) return "transparent";
  const [c, m, y, k] = color.cmyk.map((v) => v / 100) as [number, number, number, number];
  const ch = (v: number) => Math.round(255 * (1 - v) * (1 - k));
  return `rgb(${ch(c)}, ${ch(m)}, ${ch(y)})`;
}

function Swatch({ color }: { color: PrintColor | undefined }) {
  return <span className="print-swatch" style={{ background: swatchCss(color) }} aria-hidden="true" />;
}

/**
 * Rows for a property table: one section per group (or all in one list with
 * `flat`). `before` / `after` add content to a group, by name.
 */
function PropRows<T>({
  defs,
  values,
  own,
  colors,
  onChange,
  before,
  after,
  groups: only,
  flat,
}: {
  defs: readonly PrintPropDef<T, never>[];
  values: T;
  own: Partial<T> | undefined;
  colors: Record<string, PrintColor>;
  onChange: (key: string, value: PrintValue | undefined) => void;
  before?: Record<string, ReactNode>;
  after?: Record<string, ReactNode>;
  /** Only these groups. */
  groups?: string[];
  flat?: boolean;
}) {
  const groups: { name: string; defs: PrintPropDef<T, never>[] }[] = [];
  for (const def of defs) {
    if (only && !only.includes(def.group)) continue;
    let group = groups.find((g) => g.name === def.group);
    if (!group) groups.push((group = { name: def.group, defs: [] }));
    if (!def.when || def.when(values)) group.defs.push(def);
  }
  const rows = (group: (typeof groups)[number]) => (
    <>
      {before?.[group.name]}
      {group.defs.map((def) => {
        const set = own?.[def.key] !== undefined;
        return (
          <Row
            key={def.key}
            label={def.label}
            set={set}
            wide={def.type === "text" && Boolean(def.lines)}
            onReset={() => onChange(def.key, undefined)}
          >
            <ValueInput
              def={def as PrintPropDef<never, never>}
              value={values[def.key] as PrintValue}
              set={set}
              colors={colors}
              onChange={(v) => onChange(def.key, v)}
            />
          </Row>
        );
      })}
      {after?.[group.name]}
    </>
  );
  const shown = groups.filter((g) => g.defs.length > 0 || before?.[g.name] || after?.[g.name]);
  if (flat) return <>{shown.map((g) => <div key={g.name}>{rows(g)}</div>)}</>;
  return (
    <>
      {shown.map((group) => (
        <Section key={group.name} title={group.name} guides={group.name === "Margins" || group.name === "Page"}>
          {rows(group)}
        </Section>
      ))}
    </>
  );
}

const NO_FAMILIES: string[] = [];

/**
 * A font name with the engine's families as suggestions. The list (up to 200
 * options, each in its own font) is built only while the dropdown is open, and
 * the input skips renders while its own props are unchanged: callers pass a new
 * `onChange` every render, so it is read from a ref.
 */
export const FontInput = memo(function FontInput({
  label,
  value,
  inherited,
  families,
  onChange,
}: {
  label: string;
  value: string | undefined;
  inherited: string;
  families: string[];
  onChange: (font: string | undefined) => void;
}) {
  const [draft, setDraft] = useState(value ?? "");
  const [open, setOpen] = useState(false);
  useEffect(() => setDraft(value ?? ""), [value]);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const commit = (name: string) => {
    const trimmed = name.trim();
    onChangeRef.current(trimmed === "" ? undefined : trimmed);
  };
  return (
    <Row label={label} set={value !== undefined} onReset={() => onChangeRef.current(undefined)}>
      <Autocomplete
        size="xs"
        aria-label={label}
        placeholder={inherited}
        data={open ? families : NO_FAMILIES}
        limit={200}
        maxDropdownHeight={260}
        comboboxProps={{ withinPortal: true, keepMounted: false }}
        onDropdownOpen={() => setOpen(true)}
        onDropdownClose={() => setOpen(false)}
        classNames={{ option: "font-option" }}
        renderOption={({ option }) => <span style={{ fontFamily: fontCss(option.value) }}>{option.value}</span>}
        value={draft}
        onChange={setDraft}
        onOptionSubmit={commit}
        onBlur={() => commit(draft)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit(draft);
        }}
        styles={{ input: { fontFamily: value ? fontCss(value) : undefined } }}
      />
    </Row>
  );
}, (prev, next) =>
  prev.label === next.label &&
  prev.value === next.value &&
  prev.inherited === next.inherited &&
  prev.families === next.families,
);

/** The subject of a tab: what the settings below change. */
function Subject({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="print-subject">
      <div className="print-subject-title">{title}</div>
      {children}
    </div>
  );
}

// ── Selection: Kind ─────────────────────────────────────────────────────

function KindSelection({
  kind,
  columns,
  layout,
  print,
  families,
  update,
}: {
  kind: string;
  columns: ActiveVariant[];
  layout: PrayerLayout;
  print: ResolvedPrint;
  families: string[];
  update: PrayerLayoutState["update"];
}) {
  const own = layout.kinds?.[kind];
  const values = print.kind(kind);
  const defs = kindPropsFor(kind);
  const hasFonts = kind === "@title" || !(kind in PRINT_PSEUDO_KINDS);
  const languages = [...new Set(columns.map((c) => c.lang))];
  return (
    <>
      <Subject title={kindLabel(kind)}>
        {own ? (
          <Button
            size="compact-xs"
            variant="subtle"
            color="gray"
            leftSection={<IconArrowBackUp size={12} />}
            onClick={() => update((l) => resetKind(l, kind))}
          >
            Reset
          </Button>
        ) : null}
      </Subject>
      {hasFonts ? (
        <div className="print-section-body">
          {languages.map((lang) => (
            <FontInput
              key={lang}
              label={languages.length > 1 ? `${languageName(lang)} font` : "Font"}
              value={own?.fonts?.[lang]}
              inherited={print.language(lang).font}
              families={families}
              onChange={(font) => update((l) => setKindFont(l, kind, lang, font))}
            />
          ))}
        </div>
      ) : null}
      <PropRows
        defs={defs as never}
        values={values as never}
        own={own as never}
        colors={print.colors}
        onChange={(key, value) => update((l) => setKindValue(l, kind, key, value))}
      />
    </>
  );
}

// ── Selection: Insert ───────────────────────────────────────────────────

/**
 * An image of the layout: preview, size, resolution at `widthMm` (printed
 * width), and a button to choose another. Without `image`, only the button.
 */
function ImageField({
  image,
  widthMm,
  onPick,
  onRemove,
}: {
  image: CoverImage | undefined;
  widthMm: number;
  onPick: (read: CoverImage) => void;
  onRemove?: () => void;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const data = image?.data ?? null;
  const pixels = useMemo(() => (data ? dataUrlPixelSize(data) : null), [data]);
  const dpi = useMemo(() => (data ? imageDpi(data, widthMm) : null), [data, widthMm]);
  const megabytes = data ? dataUrlBytes(data) / 1024 / 1024 : 0;
  return (
    <div className="print-image-field">
      {data ? (
        <UnstyledButton className="print-image-well" aria-label="Replace image" onClick={() => fileInput.current?.click()}>
          {data.startsWith("data:application/pdf") ? <span>PDF</span> : <img src={data} alt="" />}
        </UnstyledButton>
      ) : (
        <UnstyledButton className="print-image-well" data-empty="true" onClick={() => fileInput.current?.click()}>
          <IconPlus size={14} />
          <span>Image</span>
        </UnstyledButton>
      )}
      {data ? (
        <div className="print-image-meta">
          <span>{image?.name ?? "Image"}</span>
          <span>
            {megabytes < 1 ? `${Math.max(1, Math.round(megabytes * 1024))} KB` : `${megabytes.toFixed(1)} MB`}
            {pixels ? ` · ${pixels.width} × ${pixels.height} px` : ""}
          </span>
          {dpi !== null ? <span>{dpi} dpi</span> : null}
          {onRemove ? (
            <Button size="compact-xs" variant="subtle" color="red" leftSection={<IconTrash size={12} />} onClick={onRemove}>
              Remove
            </Button>
          ) : null}
        </div>
      ) : null}
      <input
        ref={fileInput}
        type="file"
        hidden
        accept={PRINT_IMAGE_ACCEPT}
        onChange={(e) => {
          const picked = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (!picked) return;
          setMessage(null);
          void readPrintImage(picked).then((read) => {
            if ("error" in read) setMessage(read.error);
            else onPick(read);
          });
        }}
      />
      {message ? <div className="print-field-problem">{message}</div> : null}
    </div>
  );
}

/** The first words of a Block in the first column, to name a place in the text. */
function blockWords(prayer: Prayer, blockId: string, column: ActiveVariant | undefined): string {
  const block = prayer.structure.find((b) => b.id === blockId);
  if (!block) return "";
  const t =
    block.translations.find((x) => x.lang === column?.lang && x.variant === column?.variant) ?? block.translations[0];
  const text = (t?.text !== undefined ? plainText(t.text) : (t?.lines ?? []).map(plainText).join(" ")).replace(/\s+/g, " ").trim();
  return text.length > 40 ? `${text.slice(0, 38).trimEnd()}…` : text || kindDisplayLabel(block.kind);
}

function InsertSelection({
  insert,
  prayer,
  columns,
  print,
  layoutState,
}: {
  insert: PrintInsert;
  prayer: Prayer;
  columns: ActiveVariant[];
  print: ResolvedPrint;
  layoutState: PrayerLayoutState;
}) {
  const { update, selectInsert } = layoutState;
  const blockIds = prayer.structure.map((b) => b.id);
  const values = resolveInsert(insert);
  const change = (fn: (i: PrintInsert) => PrintInsert) =>
    update((l) => setLayoutInserts(l, updateInsert(l.inserts, insert.id, fn)));
  const defs = insertPropsFor(insert.type).filter((d) => d.key !== "column" || columns.length === 2);
  const lost = insert.after !== null && !blockIds.includes(insert.after);
  const image = insert.type === "image" && insert.data ? insert.data : null;
  const move = (direction: -1 | 1) => update((l) => setLayoutInserts(l, moveInsert(l.inserts, insert.id, direction, blockIds)));

  return (
    <>
      <Subject title={INSERT_LABELS[insert.type]} />
      <div className="print-section-body">
        <Row label="After" set={false}>
          <span className="print-insert-words">
            {insert.after === null ? "Start of the prayer" : lost ? "End of the prayer" : blockWords(prayer, insert.after, columns[0])}
          </span>
        </Row>
        <div className="print-actions" data-under="control">
          <Button size="compact-xs" variant="default" leftSection={<IconArrowUp size={12} />} onClick={() => move(-1)}>
            Earlier
          </Button>
          <Button size="compact-xs" variant="default" leftSection={<IconArrowDown size={12} />} onClick={() => move(1)}>
            Later
          </Button>
        </div>
        {image ? (
          <ImageField
            image={{ data: image, name: insert.name }}
            widthMm={insertImageWidthMm(values, print, columns.length)}
            onPick={(read) => change((i) => ({ ...i, ...read }))}
          />
        ) : null}
        <PropRows
          flat
          defs={defs as never}
          values={values as never}
          own={insert as never}
          colors={print.colors}
          onChange={(key, value) => change((i) => setInsertValue(i, key as keyof InsertSettings, value))}
        />
        <div className="print-actions">
          <Button
            size="compact-xs"
            variant="subtle"
            color="red"
            leftSection={<IconTrash size={12} />}
            onClick={() => {
              update((l) => setLayoutInserts(l, removeInsert(l.inserts, insert.id)));
              selectInsert(null);
            }}
          >
            Remove
          </Button>
        </div>
      </div>
    </>
  );
}

// ── Cover ───────────────────────────────────────────────────────────────

/** Cover fields of some groups, with the images and the spine's width where they belong. */
function CoverRows({
  prayer,
  layout,
  print,
  layoutState,
  groups,
  flat,
}: {
  prayer: Prayer;
  layout: PrayerLayout;
  print: ResolvedPrint;
  layoutState: PrayerLayoutState;
  groups: string[];
  /** In one list (inside a section of its own). */
  flat?: boolean;
}) {
  const { update, bookPages } = layoutState;
  const own = layout.cover;
  const title = prayer.variants[0]?.title ?? "";
  const values = resolveCover(own, { title });
  const spine = bookPages !== null ? spineWidthMm(values, bookPages) : null;
  // An image's settings show once there is an image.
  const noImage = (group: string) =>
    (group === "Front image" && !own?.frontImage) || (group === "Back image" && !own?.backImage);
  const defs = COVER_PROPS.filter((d) => d.key !== "mode").map((d) => (noImage(d.group) ? { ...d, when: () => false } : d));
  const imageField = (key: "frontImage" | "backImage", widthMm: number) => (
    <ImageField
      image={own?.[key]}
      widthMm={widthMm}
      onPick={(read) => update((l) => setCoverValue(l, key, read))}
      onRemove={() => update((l) => setCoverValue(l, key, undefined))}
    />
  );
  const spineRow =
    values.mode === "separate" ? (
      <Row label="Spine width" set={false}>
        <span className="print-readout">{spine === null ? "—" : `${spine.toFixed(1)} mm · ${bookPages} pages`}</span>
      </Row>
    ) : null;
  return (
    <PropRows<CoverSettings>
      defs={defs as never}
      values={values}
      own={own}
      colors={print.colors}
      groups={groups}
      flat={flat}
      onChange={(key, value) => update((l) => setCoverValue(l, key as keyof CoverSettings, value))}
      before={{
        "Front image": imageField("frontImage", coverImageWidthMm("front", values, print)),
        "Back image": imageField("backImage", coverImageWidthMm("back", values, print)),
      }}
      // A fixed width is its own field there: no second row of that name.
      after={{ Spine: values.spine === "fixed" ? null : spineRow, Cover: spineRow }}
    />
  );
}

/** Small pictures of the three cover choices. */
function CoverChoice({ value, onChange }: { value: CoverSettings["mode"]; onChange: (mode: CoverSettings["mode"]) => void }) {
  const choices: { value: CoverSettings["mode"]; label: string; shape: ReactNode }[] = [
    { value: "none", label: "None", shape: <span className="cover-thumb-page" /> },
    {
      value: "separate",
      label: "Separate sheet",
      shape: (
        <>
          <span className="cover-thumb-page" />
          <span className="cover-thumb-spine" />
          <span className="cover-thumb-page" data-filled="true" />
        </>
      ),
    },
    {
      value: "pages",
      label: "First & last page",
      shape: (
        <>
          <span className="cover-thumb-page" data-filled="true" />
          <span className="cover-thumb-page" />
          <span className="cover-thumb-page" data-filled="true" />
        </>
      ),
    },
  ];
  return (
    <div className="cover-choice" role="radiogroup" aria-label="Cover">
      {choices.map((c) => (
        <UnstyledButton
          key={c.value}
          role="radio"
          aria-checked={value === c.value}
          className="cover-choice-item"
          data-active={value === c.value ? "true" : undefined}
          onClick={() => onChange(c.value)}
        >
          <span className="cover-thumb">{c.shape}</span>
          <span>{c.label}</span>
        </UnstyledButton>
      ))}
    </div>
  );
}

// ── Book ────────────────────────────────────────────────────────────────

function ColorRow({
  id,
  color,
  own,
  onChange,
}: {
  id: string;
  color: PrintColor;
  /** The layout sets this colour (base and accent exist without it). */
  own: boolean;
  onChange: (color: PrintColor | null) => void;
}) {
  const builtIn = id in DEFAULT_PRINT_COLORS;
  const [name, setName] = useState(color.name);
  useEffect(() => setName(color.name), [color.name]);
  return (
    <div className="print-color" data-set={own ? "true" : undefined}>
      <div className="print-color-head">
        <Swatch color={color} />
        <TextInput
          size="xs"
          aria-label="Color name"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.currentTarget.value)}
          onBlur={() => {
            const trimmed = name.trim();
            if (trimmed === "") setName(color.name);
            else if (trimmed !== color.name) onChange({ ...color, name: trimmed });
          }}
        />
        <Switch
          size="xs"
          label="Own ink"
          checked={color.spot}
          onChange={(e) => onChange({ ...color, spot: e.currentTarget.checked })}
        />
        {builtIn ? (
          own ? (
            <ActionIcon size="sm" variant="subtle" color="gray" aria-label={`Reset ${color.name}`} onClick={() => onChange(null)}>
              <IconArrowBackUp size={14} />
            </ActionIcon>
          ) : (
            <span className="print-color-spacer" />
          )
        ) : (
          <ActionIcon size="sm" variant="subtle" color="gray" aria-label={`Remove ${color.name}`} onClick={() => onChange(null)}>
            <IconTrash size={14} />
          </ActionIcon>
        )}
      </div>
      <div className="print-color-cmyk">
        {(["C", "M", "Y", "K"] as const).map((ch, i) => (
          <NumberInput
            key={ch}
            size="xs"
            aria-label={`${color.name} ${ch}`}
            leftSection={<span className="print-cmyk-letter">{ch}</span>}
            leftSectionWidth={18}
            min={0}
            max={100}
            step={5}
            decimalScale={1}
            clampBehavior="strict"
            hideControls
            value={color.cmyk[i]}
            onChange={(v) => {
              if (typeof v !== "number" || !Number.isFinite(v)) return;
              const cmyk = [...color.cmyk] as PrintColor["cmyk"];
              cmyk[i] = v;
              onChange({ ...color, cmyk });
            }}
          />
        ))}
      </div>
    </div>
  );
}

type LayoutSource = { path: string; editions: { id: string; name: string; layout: PrayerLayout }[] };

/**
 * The edition shown (its name; a list once there are several) and what can
 * be done with editions and the look as a whole.
 */
function EditionSubject({
  layoutState,
  libraryRoot,
  prayerPath,
}: {
  layoutState: PrayerLayoutState;
  libraryRoot: string | null;
  prayerPath: string | null;
}) {
  const { file, layout, update, updateFile, selectEdition } = layoutState;
  const editions = file.editions.length > 0 ? file.editions : [layout];
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [sources, setSources] = useState<LayoutSource[] | null>(null);

  const load = () => {
    setConfirmDelete(false);
    if (!libraryRoot) return;
    const api = getToolkitApi();
    void api
      .listJsonFiles(libraryRoot)
      .then(async (files) => {
        const own = prayerPath?.replace(/\.json$/i, ".layout.json");
        const paths = files.filter((f) => isLayoutPath(f) && f !== own).sort();
        const out: LayoutSource[] = [];
        for (const path of paths) {
          try {
            const read = sanitizeLayoutFile(JSON.parse(await api.readText(libraryRoot, path)));
            out.push({ path, editions: read.file.editions.map((e) => ({ id: e.id, name: e.name, layout: e })) });
          } catch {
            // Not readable: not offered.
          }
        }
        setSources(out);
      })
      .catch(() => setSources([]));
  };

  const create = (from?: PrayerLayout) => {
    const name = from ? `${layout.name} copy` : `Edition ${editions.length + 1}`;
    const made = addEdition(file, name, from);
    updateFile(() => made.file);
    selectEdition(made.id);
    setRenaming(made.id);
  };

  const title = renaming ? (
    <TextInput
      size="xs"
      aria-label="Edition name"
      defaultValue={editions.find((e) => e.id === renaming)?.name ?? ""}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => {
        const name = e.currentTarget.value;
        updateFile((f) => renameEdition(f, renaming, name));
        setRenaming(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          e.currentTarget.value = editions.find((x) => x.id === renaming)?.name ?? "";
          e.currentTarget.blur();
        }
      }}
    />
  ) : editions.length > 1 ? (
    <Select
      size="xs"
      variant="unstyled"
      className="print-edition-select"
      aria-label="Edition"
      data={editions.map((e) => ({ value: e.id, label: e.name }))}
      value={layout.id}
      allowDeselect={false}
      comboboxProps={{ withinPortal: true }}
      onChange={(v) => v && selectEdition(v)}
    />
  ) : (
    layout.name
  );

  return (
    <Subject title={title}>
      {/* No focus back to the button: "Rename…" puts it in the name field. */}
      <Menu position="bottom-end" withinPortal shadow="md" onOpen={load} returnFocus={false}>
        <Menu.Target>
          <ActionIcon size="sm" variant="subtle" color="gray" aria-label="Edition">
            <IconDots size={14} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown mah={420} style={{ overflowY: "auto" }}>
          <Menu.Item onClick={() => create()}>New edition</Menu.Item>
          <Menu.Item onClick={() => create(layout)}>Duplicate</Menu.Item>
          <Menu.Item onClick={() => setRenaming(layout.id)}>Rename…</Menu.Item>
          {editions.length > 1 ? (
            <Menu.Item
              color="red"
              closeMenuOnClick={confirmDelete}
              onClick={() => {
                if (!confirmDelete) {
                  setConfirmDelete(true);
                  return;
                }
                updateFile((f) => removeEdition(f, layout.id));
                setConfirmDelete(false);
              }}
            >
              {confirmDelete ? `Delete “${layout.name}”` : "Delete…"}
            </Menu.Item>
          ) : null}
          <Menu.Divider />
          <Menu.Label>Use the look of</Menu.Label>
          {sources === null ? (
            <Menu.Item disabled>…</Menu.Item>
          ) : sources.length === 0 ? (
            <Menu.Item disabled>No other prayer yet</Menu.Item>
          ) : (
            sources.flatMap((source) =>
              source.editions.map((e) => (
                <Menu.Item key={`${source.path}\n${e.id}`} onClick={() => update((l) => restyleLayout(l, copyLayoutStyle(e.layout)))}>
                  {source.path.replace(/\.layout\.json$/i, "")}
                  {source.editions.length > 1 ? ` · ${e.name}` : ""}
                </Menu.Item>
              )),
            )
          )}
          <Menu.Divider />
          <Menu.Item
            color="red"
            disabled={Object.keys(layout).every((k) => k === "id" || k === "name" || k === "inserts")}
            onClick={() => update((l) => restyleLayout(l, {}))}
          >
            Reset the look
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </Subject>
  );
}

function BookTab({
  prayer,
  columns,
  layout,
  print,
  families,
  layoutState,
  libraryRoot,
  prayerPath,
}: {
  prayer: Prayer;
  columns: ActiveVariant[];
  layout: PrayerLayout;
  print: ResolvedPrint;
  families: string[];
  layoutState: PrayerLayoutState;
  libraryRoot: string | null;
  prayerPath: string | null;
}) {
  const { update, select } = layoutState;
  const languages = [...new Set(prayer.variants.map((v) => v.lang))];
  const cover = resolveCover(layout.cover, { title: prayer.variants[0]?.title ?? "" });
  const pageDefs = PAGE_PROPS.filter((d) => d.group !== "Columns" || columns.length > 1);
  return (
    <>
      <EditionSubject layoutState={layoutState} libraryRoot={libraryRoot} prayerPath={prayerPath} />
      <PropRows
        defs={pageDefs as never}
        values={print.page as never}
        own={layout.page as never}
        colors={print.colors}
        onChange={(key, value) =>
          update((l) => {
            let next = setLayoutValue(l, "page", key, value);
            // A custom format starts from the size shown.
            if (key === "format" && value === "custom") {
              next = setLayoutValue(next, "page", "width", print.page.width);
              next = setLayoutValue(next, "page", "height", print.page.height);
            } else if (key === "format") {
              next = setLayoutValue(next, "page", "width", undefined);
              next = setLayoutValue(next, "page", "height", undefined);
            }
            return next;
          })
        }
      />
      <PropRows
        defs={TEXT_PROPS as never}
        values={print.text as never}
        own={layout.text as never}
        colors={print.colors}
        onChange={(key, value) => update((l) => setLayoutValue(l, "text", key, value))}
        after={{
          Text: (
            <>
              {Object.keys(PRINT_PSEUDO_KINDS).map((id) => (
                <UnstyledButton
                  key={id}
                  className="print-link-row"
                  data-set={layout.kinds?.[id] ? "true" : undefined}
                  onClick={() => select({ type: "kind", kind: id }, true)}
                >
                  <span>{kindLabel(id)}</span>
                  <IconChevronRight size={12} />
                </UnstyledButton>
              ))}
            </>
          ),
        }}
      />
      <Section title="Languages">
        {languages.map((lang) => {
          const own = layout.languages?.[lang];
          const resolved = print.language(lang);
          const name = languageName(lang);
          return (
            <div key={lang} className="print-language">
              <FontInput
                label={name}
                value={own?.font}
                inherited={resolvePrint(EMPTY_LAYOUT, {}).language(lang).font}
                families={families}
                onChange={(font) => update((l) => setLanguagePrint(l, lang, { font }))}
              />
              <Row
                label={`${name} size`}
                set={own?.scale !== undefined}
                onReset={() => update((l) => setLanguagePrint(l, lang, { scale: undefined }))}
              >
                <NumberInput
                  size="xs"
                  aria-label={`${name} size`}
                  className={own?.scale !== undefined ? undefined : "print-inherited"}
                  value={Math.round(resolved.scale * 100)}
                  min={LANGUAGE_SCALE_MIN * 100}
                  max={LANGUAGE_SCALE_MAX * 100}
                  step={5}
                  hideControls
                  suffix=" %"
                  clampBehavior="blur"
                  onChange={(v) => {
                    if (typeof v === "number" && Number.isFinite(v)) {
                      update((l) => setLanguagePrint(l, lang, { scale: v / 100 }));
                    }
                  }}
                />
              </Row>
            </div>
          );
        })}
      </Section>
      <Section title="Colors">
        {Object.entries(print.colors).map(([id, color]) => (
          <ColorRow
            key={id}
            id={id}
            color={color}
            own={layout.colors?.[id] !== undefined}
            onChange={(next) => update((l) => setLayoutColor(l, id, next))}
          />
        ))}
        <Button
          size="compact-xs"
          variant="subtle"
          color="gray"
          leftSection={<IconPlus size={12} />}
          onClick={() =>
            update((l) =>
              setLayoutColor(l, colorIdFor("Color", Object.keys(print.colors)), {
                name: "Color",
                cmyk: [0, 0, 0, 50],
                spot: false,
              }),
            )
          }
        >
          Add color
        </Button>
      </Section>
      <Section title="Cover">
        <CoverChoice value={cover.mode} onChange={(mode) => update((l) => setCoverValue(l, "mode", mode === "none" ? undefined : mode))} />
        {cover.mode !== "none" ? (
          <>
            <div className="print-cover-sides">
              {(cover.mode === "separate" ? (["front", "spine", "back"] as const) : (["front", "back"] as const)).map((side) => (
                <UnstyledButton key={side} className="print-link-row" onClick={() => select({ type: "cover", side }, true)}>
                  <span>{SIDE_TITLES[side]}</span>
                  <IconChevronRight size={12} />
                </UnstyledButton>
              ))}
            </div>
            <CoverRows prayer={prayer} layout={layout} print={print} layoutState={layoutState} groups={BOOK_COVER_GROUPS} flat />
          </>
        ) : null}
      </Section>
    </>
  );
}

// ── Pane ────────────────────────────────────────────────────────────────

export function PrintPane({ prayer, columns, styles, layoutState, libraryRoot, prayerPath, head }: Props) {
  const { layout, selection, revealed } = layoutState;
  const print = useMemo(() => resolvePrint(layout, styles), [layout, styles]);
  const families = useEngineFamilies(libraryRoot);
  const [closed, toggle] = useClosedSections();
  const sections = useMemo(() => ({ closed, toggle }), [closed]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = useState<"selection" | "book">("book");
  // Something picked with the pointer shows; the caret moving while typing does not switch.
  useEffect(() => {
    if (revealed > 0) setTab("selection");
  }, [revealed]);
  const insert = selection?.type === "insert" ? layout.inserts?.find((i) => i.id === selection.id) : undefined;
  const shown = selection ? tab : "book";

  return (
    <div className="print-pane">
      <div className="print-pane-head">
        {head}
        <SegmentedControl
          size="xs"
          fullWidth
          className="print-pane-tabs"
          value={shown}
          onChange={(v) => setTab(v as "selection" | "book")}
          data={[
            { value: "selection", label: "Selection", disabled: !selection },
            { value: "book", label: "Book" },
          ]}
        />
      </div>
      <SectionsContext.Provider value={sections}>
      <div className="print-pane-body">
        {shown === "book" ? (
          <BookTab
            prayer={prayer}
            columns={columns}
            layout={layout}
            print={print}
            families={families}
            layoutState={layoutState}
            libraryRoot={libraryRoot}
            prayerPath={prayerPath}
          />
        ) : selection?.type === "kind" ? (
          <KindSelection
            kind={selection.kind}
            columns={columns}
            layout={layout}
            print={print}
            families={families}
            update={layoutState.update}
          />
        ) : insert ? (
          <InsertSelection insert={insert} prayer={prayer} columns={columns} print={print} layoutState={layoutState} />
        ) : selection?.type === "cover" ? (
          <>
            <Subject title={SIDE_TITLES[selection.side]} />
            <div className="print-section-body">
              <CoverRows prayer={prayer} layout={layout} print={print} layoutState={layoutState} groups={SIDE_GROUPS[selection.side]} flat />
            </div>
          </>
        ) : null}
      </div>
      </SectionsContext.Provider>
    </div>
  );
}
