//! Lines of one cell for one column width: glyph positions and caret stops.
//! Positions are relative to the column's left edge and the cell's top.

use std::ops::Range;

use unicode_bidi::{BidiInfo, Level};
use unicode_segmentation::UnicodeSegmentation;

use crate::breaking::{Break, Measure, break_segment};
use crate::fonts::{FaceId, FontStore};
use crate::input::{Align, Cell, LineBox};
use crate::shape::{Display, Glyph, Item, Segment, Shaped, shape_range};

#[derive(Debug, Clone, Copy)]
pub(crate) struct LineGlyph {
    pub face: FaceId,
    pub size: f32,
    pub color: u16,
    pub id: u16,
    pub x: f32,
    /// From the baseline.
    pub dy: f32,
    /// The text it stands for, in the source (UTF-8); empty for decoration
    /// and added hyphens.
    pub start: u32,
    pub end: u32,
    /// The cluster it draws, in the display text; empty for an added hyphen.
    pub from: u32,
    pub to: u32,
    /// Offset of the glyph from the pen, part of `x`.
    pub dx: f32,
    /// How far the pen moves (letter and justification space included).
    pub advance: f32,
    pub flags: u8,
}

pub(crate) const RTL: u8 = 1;
/// Letter spaced: each cluster is drawn on its own.
pub(crate) const TRACKED: u8 = 2;
pub(crate) const SPACE: u8 = 4;
pub(crate) const SMALL_CAPS: u8 = 8;
pub(crate) const COMPOSING: u8 = 16;
/// The hyphen added at a line end.
pub(crate) const HYPHEN: u8 = 32;

/// The room of one grapheme: where the caret goes before and after it.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Stop {
    pub start: u32,
    pub end: u32,
    pub x0: f32,
    pub x1: f32,
    pub rtl: bool,
}

impl Stop {
    /// Where the caret is before the grapheme, in reading order.
    pub fn leading(&self) -> f32 {
        if self.rtl { self.x1 } else { self.x0 }
    }

    pub fn trailing(&self) -> f32 {
        if self.rtl { self.x0 } else { self.x1 }
    }
}

#[derive(Debug, Clone)]
pub(crate) struct Line {
    pub top: f32,
    pub height: f32,
    pub baseline: f32,
    /// Left edge and width of the set content, without hanging space.
    pub x: f32,
    pub width: f32,
    /// The source text on this line, its trailing space included.
    pub start: u32,
    pub end: u32,
    /// The next line starts where this one ends (no `\n` between them).
    pub wraps: bool,
    pub rtl: bool,
    pub glyphs: Vec<LineGlyph>,
    /// In visual order, left to right.
    pub stops: Vec<Stop>,
}

#[derive(Debug, Default)]
pub(crate) struct CellLines {
    pub lines: Vec<Line>,
    pub height: f32,
    /// [`LineBox::Edge`]: the paragraph ends at its last baseline.
    edge: bool,
}

impl CellLines {
    /// Nothing to draw: no text and no printed label. Without height on pages.
    pub fn is_blank(&self) -> bool {
        self.lines.len() == 1 && self.lines[0].glyphs.is_empty()
    }

    /// Where the paragraph ends if line `index` is the last one.
    pub fn bottom(&self, index: usize) -> f32 {
        let line = &self.lines[index];
        if self.edge {
            line.baseline
        } else {
            line.top + line.height
        }
    }
}

/// A piece of one item on a line.
struct Fragment<'a> {
    item: &'a Item,
    range: Range<usize>,
    level: Level,
    glyphs: std::borrow::Cow<'a, [Glyph]>,
    /// Space at the line end, outside the column's content.
    hanging: bool,
}

/// How much of a character may stand outside the column (Typst's values).
fn overhang(c: char) -> f32 {
    match c {
        '–' | '—' => 0.2,
        '-' | '\u{ad}' => 0.55,
        '.' | ',' => 0.8,
        ':' | ';' => 0.3,
        '\u{60c}' | '\u{6d4}' => 0.4,
        _ => 0.0,
    }
}

fn fragments<'a>(
    fonts: &FontStore,
    shaped: &Shaped,
    lang: &str,
    segment: &'a Segment,
    range: Range<usize>,
    hanging: bool,
    out: &mut Vec<Fragment<'a>>,
) {
    for item in &segment.items {
        let start = item.range.start.max(range.start);
        let end = item.range.end.min(range.end);
        if start >= end {
            continue;
        }
        let from = item
            .glyphs
            .partition_point(|g| (g.cluster as usize) < start);
        let to = item.glyphs.partition_point(|g| (g.cluster as usize) < end);
        // A cut inside a ligature or a kerned pair needs shaping again.
        let cut_unsafe = |index: usize, at: usize| {
            at != item.range.start
                && at != item.range.end
                && item
                    .glyphs
                    .get(index)
                    .is_none_or(|g| g.cluster as usize != at || g.unsafe_to_break)
        };
        let glyphs = if cut_unsafe(from, start) || cut_unsafe(to, end) {
            shape_range(fonts, &shaped.display, lang, item, start..end).into()
        } else {
            item.glyphs[from..to].into()
        };
        let level = if hanging { segment.level } else { item.level };
        out.push(Fragment {
            item,
            range: start..end,
            level,
            glyphs,
            hanging,
        });
    }
}

struct Placer<'a> {
    shaped: &'a Shaped,
    cell: &'a Cell,
    width: f32,
    lines: Vec<Line>,
    y: f32,
}

impl Placer<'_> {
    /// Top, height and baseline of the next line.
    fn line_box(&mut self) -> (f32, f32, f32) {
        let pitch = self.cell.pitch;
        let (ascender, descender) = (self.shaped.ascender, -self.shaped.descender);
        match self.cell.line_box {
            LineBox::Centered => {
                let top = self.y;
                self.y += pitch;
                (
                    top,
                    pitch,
                    top + (pitch - ascender - descender) / 2.0 + ascender,
                )
            }
            LineBox::Edge { top: edge } => {
                let above = edge * self.cell.size;
                let baseline = self.lines.last().map_or(above, |l| l.baseline + pitch);
                self.y = baseline;
                (baseline - above, above + descender, baseline)
            }
        }
    }

    fn place(
        &mut self,
        fonts: &FontStore,
        segment: &Segment,
        br: Break,
        first: bool,
        last_of_segment: bool,
    ) {
        let display = &self.shaped.display;
        let cell = self.cell;
        let end = br.line.end.max(br.start);
        let next = if last_of_segment {
            segment.range.end
        } else {
            br.line.next
        };
        let rtl = segment.level.is_rtl();

        let mut frags: Vec<Fragment> = Vec::new();
        fragments(
            fonts,
            self.shaped,
            &cell.lang,
            segment,
            br.start..end,
            false,
            &mut frags,
        );
        let content = frags.len();
        fragments(
            fonts,
            self.shaped,
            &cell.lang,
            segment,
            end..next.max(end),
            true,
            &mut frags,
        );

        let trailing = segment.trailing_tracking(end);
        let mut natural: f32 = frags[..content]
            .iter()
            .flat_map(|f| f.glyphs.iter())
            .map(|g| g.advance)
            .sum::<f32>();
        if natural != 0.0 {
            natural -= trailing;
        }
        let hyphen = br.line.hyphen;
        natural += hyphen.map_or(0.0, |h| h.2);

        let first_indent = if first { cell.first_indent } else { 0.0 };
        let room = (self.width - cell.indent - first_indent).max(0.0);
        let hang = if cell.hanging_punctuation {
            match hyphen {
                Some((_, _, advance)) => overhang('-') * advance,
                None => display.text[br.start..end]
                    .chars()
                    .next_back()
                    .map_or(0.0, |c| {
                        let advance = frags[..content]
                            .last()
                            .and_then(|f| f.glyphs.last())
                            .map_or(0.0, |g| g.advance);
                        overhang(c) * advance
                    }),
            }
        } else {
            0.0
        };

        // Justified lines: the space left (or missing) goes into the spaces.
        let justify = cell.align == Align::Justify && !last_of_segment;
        let (space_width, spaces) = segment.spaces(br.start, end);
        let delta = room + hang - natural;
        let per_space = if spaces > 0 && (justify || (cell.align == Align::Justify && delta < 0.0))
        {
            delta.max(-space_width * cell.shrink()) / spaces as f32
        } else {
            0.0
        };
        let width = natural + per_space * spaces as f32;
        let free = room + hang - width;
        let lead = match cell.align {
            Align::Start | Align::Justify => 0.0,
            Align::Center => free / 2.0,
            Align::End => free,
        };
        // `lead` is the free room on the start side.
        let x = if rtl {
            self.width - cell.indent - first_indent - lead - width
        } else {
            cell.indent + first_indent + lead
        };

        let (top, height, baseline) = self.line_box();

        let levels: Vec<Level> = frags.iter().map(|f| f.level).collect();
        let order: Vec<usize> = BidiInfo::reorder_visual(&levels);
        let hanging_width: f32 = frags[content..]
            .iter()
            .flat_map(|f| f.glyphs.iter())
            .map(|g| g.advance)
            .sum();
        // Space at the line end hangs past the content, on the paragraph's end side.
        let mut pen = if rtl { x - hanging_width } else { x };

        let mut glyphs: Vec<LineGlyph> = Vec::new();
        let mut stops: Vec<Stop> = Vec::new();
        let source = |at: usize| display.to_source[at.min(display.to_source.len() - 1)];
        let set_hyphen = |pen: &mut f32, glyphs: &mut Vec<LineGlyph>| {
            if let Some((face, id, advance)) = hyphen {
                let span = display.span_at(end.saturating_sub(1));
                let size = frags.last().map_or(cell.size, |f| f.item.size);
                let at = source(end);
                glyphs.push(LineGlyph {
                    face,
                    size,
                    color: span.color,
                    id,
                    x: *pen,
                    dy: 0.0,
                    start: at,
                    end: at,
                    from: 0,
                    to: 0,
                    dx: 0.0,
                    advance,
                    flags: HYPHEN | if rtl { RTL } else { 0 },
                });
                *pen += advance;
            }
        };
        if rtl {
            // Left of the text: the hanging space, then the hyphen.
            for &i in &order {
                if frags[i].hanging {
                    emit(display, &frags[i], &mut pen, 0.0, &mut glyphs, &mut stops);
                }
            }
            set_hyphen(&mut pen, &mut glyphs);
            for &i in &order {
                if !frags[i].hanging {
                    emit(
                        display,
                        &frags[i],
                        &mut pen,
                        per_space,
                        &mut glyphs,
                        &mut stops,
                    );
                }
            }
        } else {
            for &i in &order {
                if !frags[i].hanging {
                    emit(
                        display,
                        &frags[i],
                        &mut pen,
                        per_space,
                        &mut glyphs,
                        &mut stops,
                    );
                }
            }
            set_hyphen(&mut pen, &mut glyphs);
            for &i in &order {
                if frags[i].hanging {
                    emit(display, &frags[i], &mut pen, 0.0, &mut glyphs, &mut stops);
                }
            }
        }

        // Capitals that grew (ß → SS) leave two stops for one letter.
        stops.dedup_by(|next, prev| {
            let same = next.start == prev.start && next.end == prev.end;
            if same {
                prev.x0 = prev.x0.min(next.x0);
                prev.x1 = prev.x1.max(next.x1);
            }
            same
        });

        self.lines.push(Line {
            top,
            height,
            baseline,
            x,
            width,
            start: source(br.start),
            end: source(next.max(end)),
            wraps: !last_of_segment,
            rtl,
            glyphs,
            stops,
        });
    }
}

/// Appends a fragment's glyphs and caret stops, left to right.
fn emit(
    display: &Display,
    frag: &Fragment,
    pen: &mut f32,
    per_space: f32,
    glyphs: &mut Vec<LineGlyph>,
    stops: &mut Vec<Stop>,
) {
    let rtl = frag.item.level.is_rtl();
    let n = frag.glyphs.len();
    let mut index = 0;
    while index < n {
        // Glyphs of one cluster, walked left to right.
        let at = |i: usize| &frag.glyphs[if rtl { n - 1 - i } else { i }];
        let cluster = at(index).cluster as usize;
        let mut last = index;
        while last + 1 < n && at(last + 1).cluster as usize == cluster {
            last += 1;
        }
        // The cluster's text ends where the next one (in reading order) starts.
        let next_cluster = if rtl {
            (index > 0).then(|| at(index - 1).cluster as usize)
        } else {
            (last + 1 < n).then(|| at(last + 1).cluster as usize)
        };
        let cluster_end = next_cluster.unwrap_or(frag.range.end);
        let span = display.span_at(cluster);
        let (start, end) = if span.decoration {
            (display.to_source[cluster], display.to_source[cluster])
        } else {
            (display.to_source[cluster], display.to_source[cluster_end])
        };
        let x0 = *pen;
        for i in index..=last {
            let g = at(i);
            let color = display.span_at(g.cluster as usize).color;
            glyphs.push(LineGlyph {
                face: frag.item.face,
                size: frag.item.size,
                color,
                id: g.id,
                x: *pen + g.dx,
                dy: g.dy,
                start,
                end,
                from: cluster as u32,
                to: cluster_end as u32,
                dx: g.dx,
                // With the justification space, so the pen moves by this much.
                advance: g.advance
                    + if g.space && !frag.hanging {
                        per_space
                    } else {
                        0.0
                    },
                flags: if rtl { RTL } else { 0 }
                    | if frag.item.tracking != 0.0 {
                        TRACKED
                    } else {
                        0
                    }
                    | if g.space { SPACE } else { 0 }
                    | if frag.item.small_caps { SMALL_CAPS } else { 0 }
                    | if span.composing { COMPOSING } else { 0 },
            });
            *pen += g.advance
                + if g.space && !frag.hanging {
                    per_space
                } else {
                    0.0
                };
        }
        let x1 = *pen;
        if !span.decoration {
            // Several letters in one glyph (a ligature) share its width.
            let text = &display.text[cluster..cluster_end];
            let letters: Vec<usize> = text
                .grapheme_indices(true)
                .map(|(i, _)| cluster + i)
                .collect();
            let share = (x1 - x0) / letters.len().max(1) as f32;
            for k in 0..letters.len() {
                let k = if rtl { letters.len() - 1 - k } else { k };
                let start = display.to_source[letters[k]];
                let end = display.to_source[letters.get(k + 1).copied().unwrap_or(cluster_end)];
                let slot = if rtl { letters.len() - 1 - k } else { k } as f32;
                let left = x0 + share * slot;
                // Capitals that grew: both halves stand for the same letter.
                let end = if end == start {
                    display.to_source[cluster_end]
                } else {
                    end
                };
                stops.push(Stop {
                    start,
                    end,
                    x0: left,
                    x1: left + share,
                    rtl,
                });
            }
        }
        index = last + 1;
    }
}

/// Breaks the shaped paragraph to `width` and places its lines.
pub(crate) fn layout_cell(
    fonts: &FontStore,
    cell: &Cell,
    shaped: &Shaped,
    width: f32,
) -> CellLines {
    let mut placer = Placer {
        shaped,
        cell,
        width,
        lines: Vec::new(),
        y: 0.0,
    };
    for (index, segment) in shaped.segments.iter().enumerate() {
        let rest = (width - cell.indent).max(1.0);
        let measure = Measure {
            first: if index == 0 {
                (rest - cell.first_indent).max(1.0)
            } else {
                rest
            },
            rest,
            optimize: cell.align == Align::Justify && !cell.first_fit,
            shrink: cell.shrink(),
            size: cell.size,
        };
        let breaks = break_segment(segment, &shaped.display, &measure);
        let count = breaks.len();
        for (i, br) in breaks.into_iter().enumerate() {
            let first = index == 0 && i == 0;
            placer.place(fonts, segment, br, first, i + 1 == count);
        }
    }
    let mut lines = CellLines {
        lines: placer.lines,
        height: 0.0,
        edge: matches!(cell.line_box, LineBox::Edge { .. }),
    };
    lines.height = lines
        .lines
        .len()
        .checked_sub(1)
        .map_or(0.0, |last| lines.bottom(last));
    lines
}
