import {
  Document,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
  type ICharacterStyleOptions,
  type IParagraphStyleOptions,
} from "docx";
import {
  buildLayoutPairStory,
  buildLayoutStory,
  type ExportLayoutOptions,
  type ExportLayoutParallelOptions,
  type LayoutParagraph,
  type LayoutSpeaker,
  type LayoutPairStory,
  type LayoutRun,
  type LayoutStory,
} from "./layoutModel.js";
import {
  INLINE_SPEAKER_GAP,
  inlineSpeakerText,
} from "./speakerExport.js";
import type { Prayer } from "./types.js";

/** Text width of the page (DXA). Word scales the grid with 100% table width. */
const TEXT_DXA = 9360;
/** Narrow empty column (~0.5 in): between the languages, and after the speakers. */
const GUTTER_DXA = 720;
/** Speaker column (~1 in). */
const SPEAKER_DXA = 1440;

function cellWidth(size: number): { size: number; type: typeof WidthType.DXA } {
  return { size, type: WidthType.DXA };
}

function runsToDocxChildren(
  lines: LayoutRun[][],
  noteStyleName: string,
  inline?: { speaker: LayoutSpeaker; separator: string },
): TextRun[] {
  const children: TextRun[] = [];
  if (inline) {
    children.push(
      new TextRun({
        text: inlineSpeakerText(inline.speaker.label, inline.separator),
        style: inline.speaker.styleName,
      }),
      new TextRun({ text: INLINE_SPEAKER_GAP }),
    );
  }
  lines.forEach((line, lineIndex) => {
    if (lineIndex > 0) {
      children.push(new TextRun({ break: 1 }));
    }
    for (const run of line) {
      if (run.t === "note") {
        children.push(
          new TextRun({
            text: run.v,
            style: noteStyleName,
          }),
        );
      } else {
        children.push(new TextRun({ text: run.v }));
      }
    }
  });
  return children;
}

/** `separator` set -> inline speaker lead; undefined -> no speaker run. */
function paragraphFromLayout(
  paragraph: LayoutParagraph,
  noteStyleName: string,
  separator?: string,
): Paragraph {
  return new Paragraph({
    style: paragraph.styleName,
    children: runsToDocxChildren(
      paragraph.lines,
      noteStyleName,
      paragraph.speaker && separator !== undefined
        ? { speaker: paragraph.speaker, separator }
        : undefined,
    ),
  });
}

function collectParagraphStyleNames(
  names: Iterable<string>,
): IParagraphStyleOptions[] {
  return [...new Set(names)].map((name) => ({
    id: name,
    name,
    basedOn: "Normal",
    next: "Normal",
    quickFormat: true,
  }));
}

function characterStyleDefs(names: string[]): ICharacterStyleOptions[] {
  return names.map((name) => ({
    id: name,
    name,
    basedOn: "DefaultParagraphFont",
    quickFormat: true,
  }));
}

function documentOf(styleNames: string[], characterStyles: string[], children: (Paragraph | Table)[]): Document {
  return new Document({
    styles: {
      paragraphStyles: collectParagraphStyleNames(styleNames),
      characterStyles: characterStyleDefs(characterStyles),
    },
    sections: [{ properties: {}, children }],
  });
}

function speakerCell(
  speaker: LayoutSpeaker | undefined,
  separator: string,
  width: number,
): TableCell {
  return new TableCell({
    width: cellWidth(width),
    children: [
      speaker
        ? new Paragraph({
            children: [
              new TextRun({
                text: inlineSpeakerText(speaker.label, separator),
                style: speaker.styleName,
              }),
            ],
          })
        : new Paragraph({}),
    ],
  });
}

/** Column placement: Speaker | Text, one row per block, no inline lead. */
function buildSpeakerColumnDocument(story: LayoutStory): Document {
  const columnWidths = [SPEAKER_DXA, TEXT_DXA - SPEAKER_DXA];
  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    columnWidths,
    rows: story.paragraphs.map(
      (p) =>
        new TableRow({
          children: [
            speakerCell(p.speaker, story.speakerSeparator, columnWidths[0]!),
            new TableCell({
              width: cellWidth(columnWidths[1]!),
              children: [paragraphFromLayout(p, story.noteStyleName)],
            }),
          ],
        }),
    ),
  });
  return documentOf(story.paragraphs.map((p) => p.styleName), story.characterStyles, [table]);
}

function buildDocument(story: LayoutStory): Document {
  if (story.speakerColumn) return buildSpeakerColumnDocument(story);
  const children = story.paragraphs.map((p) =>
    paragraphFromLayout(p, story.noteStyleName, story.speakerSeparator),
  );

  return documentOf(story.paragraphs.map((p) => p.styleName), story.characterStyles, children);
}

function pairCell(
  paragraph: LayoutParagraph,
  noteStyleName: string,
  separator: string,
  width: number,
): TableCell {
  return new TableCell({
    width: cellWidth(width),
    children: [paragraphFromLayout(paragraph, noteStyleName, separator)],
  });
}

function emptyGutterCell(width: number): TableCell {
  return new TableCell({
    width: cellWidth(width),
    children: [new Paragraph({})],
  });
}

/** Speaker | [speaker gutter] | Left | [language gutter] | Right; the two languages share what is left. */
function parallelColumnWidths(opts: { withSpeaker: boolean; languageGutter: boolean; speakerGutter: boolean }): number[] {
  const start = [...(opts.withSpeaker ? [SPEAKER_DXA] : []), ...(opts.speakerGutter ? [GUTTER_DXA] : [])];
  const middle = opts.languageGutter ? [GUTTER_DXA] : [];
  const side = (TEXT_DXA - [...start, ...middle].reduce((a, b) => a + b, 0)) / 2;
  return [...start, side, ...middle, side];
}

function buildPairDocument(
  story: LayoutPairStory,
  languageGutter: boolean,
  speakerGutter: boolean,
): Document {
  const styleNames = story.rows.flatMap((row) => [
    row.left.styleName,
    row.right.styleName,
  ]);

  const withSpeaker = story.speakerColumn;
  const useSpeakerGutter = withSpeaker && speakerGutter;
  const columnWidths = parallelColumnWidths({
    withSpeaker,
    languageGutter,
    speakerGutter: useSpeakerGutter,
  });

  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    columnWidths,
    rows: story.rows.map((row) => {
      const cells: TableCell[] = [];
      let i = 0;
      if (withSpeaker) {
        cells.push(
          speakerCell(row.speaker, story.speakerSeparator, columnWidths[i++]!),
        );
        if (useSpeakerGutter) {
          cells.push(emptyGutterCell(columnWidths[i++]!));
        }
      }
      cells.push(
        pairCell(
          row.left,
          story.noteStyleName,
          story.speakerSeparator,
          columnWidths[i++]!,
        ),
      );
      if (languageGutter) {
        cells.push(emptyGutterCell(columnWidths[i++]!));
      }
      cells.push(
        pairCell(
          row.right,
          story.noteStyleName,
          story.speakerSeparator,
          columnWidths[i++]!,
        ),
      );
      return new TableRow({ children: cells });
    }),
  });

  return documentOf(styleNames, story.characterStyles, [table]);
}

/**
 * Export a Place-friendly DOCX story: blank named kind paragraph styles,
 * character style for notes, soft breaks, no document meta/title.
 */
export async function exportLayoutDocx(
  prayer: Prayer,
  options: ExportLayoutOptions,
): Promise<Uint8Array> {
  const story = buildLayoutStory(prayer, options);
  const doc = buildDocument(story);
  const arrayBuffer = await Packer.toArrayBuffer(doc);
  return new Uint8Array(arrayBuffer);
}

/**
 * Word-only table (one structure block per row). Language gutter
 * (`gutterColumn`) is on by default; pass `false` to omit it. Own-column
 * speaker gutter (`speakerGutterColumn`) is on by default when placement is
 * `column`; ignored otherwise. Table chrome is the library default (½ pt
 * grid); cells keep blank named kind styles and explicit DXA widths so
 * empty gutters stay. Not for Affinity Place — tables do not flow as story
 * text.
 */
export async function exportLayoutDocxParallel(
  prayer: Prayer,
  options: ExportLayoutParallelOptions,
): Promise<Uint8Array> {
  const story = buildLayoutPairStory(prayer, options);
  const doc = buildPairDocument(
    story,
    options.gutterColumn !== false,
    story.speakerColumn && options.speakerGutterColumn !== false,
  );
  const arrayBuffer = await Packer.toArrayBuffer(doc);
  return new Uint8Array(arrayBuffer);
}
