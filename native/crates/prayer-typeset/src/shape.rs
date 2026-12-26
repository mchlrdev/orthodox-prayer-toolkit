//! Shaping: from a cell's runs to glyphs, independent of the column width.
//!
//! The result ([`Shaped`]) holds everything line breaking needs: the glyphs of
//! each hard line, cumulative widths and the places a line may end. Resizing a
//! column only breaks lines again.

use std::cell::RefCell;
use std::collections::HashMap;
use std::ops::Range;
use std::sync::Arc;

use rustybuzz::ttf_parser::Tag;
use rustybuzz::{Direction, Feature, GlyphBuffer, Language, Script, ShapePlan, UnicodeBuffer};
use unicode_bidi::{BidiInfo, Level};
use unicode_linebreak::{BreakOpportunity, linebreaks};
use unicode_script::{Script as UniScript, UnicodeScript};
use unicode_segmentation::UnicodeSegmentation;

use crate::fonts::{FaceId, FontFace, FontStore};
use crate::input::{Caps, Cell, Dir};

pub(crate) const SOFT_HYPHEN: char = '\u{ad}';
/// Size of capitals that stand in for small capitals a font does not have.
const SYNTHETIC_SMALL_CAPS: f32 = 0.75;

/// A stretch of the display text in one run of the input.
#[derive(Debug, Clone)]
pub(crate) struct Span {
    pub range: Range<usize>,
    pub weight: u16,
    pub italic: bool,
    pub color: u16,
    pub tracking: f32,
    pub small_caps: bool,
    pub decoration: bool,
    pub composing: bool,
    /// Factor on the cell size (synthetic small capitals).
    pub scale: f32,
}

/// The text as it is set: decoration and capitals applied.
#[derive(Debug, Default)]
pub(crate) struct Display {
    pub text: String,
    /// For each byte boundary of `text`: the offset in the source text (UTF-8).
    pub to_source: Vec<u32>,
    pub spans: Vec<Span>,
    /// Hyphenation points given with the input, as offsets into `text`.
    pub breaks: Vec<usize>,
}

impl Display {
    pub fn span_at(&self, at: usize) -> &Span {
        let i = self.spans.partition_point(|s| s.range.end <= at);
        &self.spans[i.min(self.spans.len() - 1)]
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Glyph {
    pub id: u16,
    /// Byte offset of the cluster in the display text.
    pub cluster: u32,
    pub advance: f32,
    pub dx: f32,
    pub dy: f32,
    pub unsafe_to_break: bool,
    pub space: bool,
}

/// A stretch with one face, size, direction and script.
#[derive(Debug, Clone)]
pub(crate) struct Item {
    pub range: Range<usize>,
    pub face: FaceId,
    pub size: f32,
    pub level: Level,
    pub script: UniScript,
    pub small_caps: bool,
    pub tracking: f32,
    /// Colour and composing state, where they separate shaping: a shell that
    /// draws word by word gets no ligature or kerning across them.
    pub style: Option<(u16, bool)>,
    /// In logical order (ascending clusters), also for right-to-left text.
    pub glyphs: Vec<Glyph>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BreakKind {
    Space,
    /// A visible hyphen is added; letters of the word before and after.
    Hyphen(u8, u8),
    /// After a dash the text already has.
    Dash,
    /// Inside a word that is longer than a line.
    Emergency,
    /// The end of the hard line.
    End,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Opportunity {
    /// Where the line's content ends (trailing space left out).
    pub end: usize,
    /// Where the next line starts.
    pub next: usize,
    pub kind: BreakKind,
    /// The hyphen to set, if one is added.
    pub hyphen: Option<(FaceId, u16, f32)>,
}

/// One hard line of a cell (between `\n`s).
#[derive(Debug)]
pub(crate) struct Segment {
    pub range: Range<usize>,
    pub level: Level,
    pub items: Vec<Item>,
    /// Width of everything before each byte of the segment.
    pub widths: Vec<f32>,
    /// Width and number of the spaces before each byte of the segment.
    pub space_widths: Vec<f32>,
    pub space_counts: Vec<u32>,
    pub opportunities: Vec<Opportunity>,
}

impl Segment {
    pub fn width(&self, start: usize, end: usize) -> f32 {
        self.widths[end - self.range.start] - self.widths[start - self.range.start]
    }

    pub fn spaces(&self, start: usize, end: usize) -> (f32, u32) {
        let (a, b) = (start - self.range.start, end - self.range.start);
        (
            self.space_widths[b] - self.space_widths[a],
            self.space_counts[b] - self.space_counts[a],
        )
    }

    /// Letter spacing after the last cluster before `end`, which a line end drops.
    pub fn trailing_tracking(&self, end: usize) -> f32 {
        self.items
            .iter()
            .rev()
            .find(|i| i.range.start < end)
            .map_or(0.0, |i| i.tracking)
    }
}

#[derive(Debug)]
pub(crate) struct Shaped {
    pub display: Display,
    pub colors: Vec<String>,
    pub segments: Vec<Segment>,
    /// Of the cell's own font, in units at the cell size.
    pub ascender: f32,
    pub descender: f32,
}

/// Letter spacing would break the joining of these.
fn joins_letters(script: UniScript) -> bool {
    matches!(
        script,
        UniScript::Arabic | UniScript::Syriac | UniScript::Nko | UniScript::Mongolian
    )
}

pub(crate) fn is_breaking_space(c: char) -> bool {
    c.is_whitespace() && !matches!(c, '\u{a0}' | '\u{202f}' | '\u{2007}')
}

/// Characters that need no glyph of their own.
fn is_ignorable(c: char) -> bool {
    c.is_control()
        || matches!(c, SOFT_HYPHEN | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{2069}' | '\u{fe00}'..='\u{fe0f}' | '\u{feff}')
}

fn upper(c: char, turkic: bool, out: &mut String) {
    if turkic && c == 'i' {
        out.push('İ');
    } else {
        out.extend(c.to_uppercase());
    }
}

/// Puts the runs together as they are set.
fn display(cell: &Cell, smcp: impl Fn(u16, bool) -> bool) -> (Display, Vec<String>) {
    let mut d = Display::default();
    let mut colors: Vec<String> = Vec::new();
    let turkic = matches!(cell.lang.get(..2), Some("tr" | "az"));
    let mut source = 0usize;
    for run in &cell.runs {
        let color = match colors.iter().position(|c| *c == run.color) {
            Some(i) => i,
            None => {
                colors.push(run.color.clone());
                colors.len() - 1
            }
        } as u16;
        let real_small = run.caps == Caps::Small && smcp(run.weight, run.italic);
        let synthetic = run.caps == Caps::Small && !real_small;
        let mut span = Span {
            range: d.text.len()..d.text.len(),
            weight: run.weight,
            italic: run.italic,
            color,
            tracking: run.tracking,
            small_caps: real_small,
            decoration: run.decoration,
            composing: run.composing,
            scale: 1.0,
        };
        let mut utf16 = 0u32;
        let mut breaks = run.breaks.iter().copied().peekable();
        for c in run.text.chars() {
            // Offsets count the text as it came.
            let (units, bytes) = (c.len_utf16() as u32, c.len_utf8());
            // Pasted separators end a line; other controls must not show as boxes.
            let c = match c {
                '\u{b}' | '\u{c}' | '\u{85}' | '\u{2028}' | '\u{2029}' => '\n',
                '\t' | '\r' => ' ',
                c => c,
            };
            while breaks.peek().is_some_and(|b| *b <= utf16) {
                if breaks.next() == Some(utf16) && utf16 > 0 {
                    d.breaks.push(d.text.len());
                }
            }
            let scale = if synthetic && c.is_lowercase() {
                SYNTHETIC_SMALL_CAPS
            } else {
                1.0
            };
            if scale != span.scale {
                if !span.range.is_empty() {
                    d.spans.push(span.clone());
                }
                span.scale = scale;
                span.range = d.text.len()..d.text.len();
            }
            if run.caps == Caps::Upper || (synthetic && c.is_lowercase()) {
                upper(c, turkic, &mut d.text);
            } else {
                d.text.push(c);
            }
            d.to_source.resize(d.text.len(), source as u32);
            span.range.end = d.text.len();
            utf16 += units;
            if !run.decoration {
                source += bytes;
            }
        }
        if !span.range.is_empty() {
            d.spans.push(span);
        }
    }
    d.to_source.push(source as u32);
    (d, colors)
}

type PlanKey = (usize, Direction, Option<Script>, Option<Language>, bool);

thread_local! {
    /// Making a shape plan costs far more than shaping a word with it. Keyed by
    /// the face's address, which lives as long as the process.
    static PLANS: RefCell<HashMap<PlanKey, ShapePlan>> = RefCell::new(HashMap::new());
}

fn script_of(script: UniScript) -> Option<Script> {
    let tag: [u8; 4] = script.short_name().as_bytes().try_into().ok()?;
    Script::from_iso15924_tag(Tag::from_bytes(&tag))
}

/// Shapes `text[range]` with the item's face; glyphs in logical order.
pub(crate) fn shape_range(
    fonts: &FontStore,
    display: &Display,
    lang: &str,
    item: &Item,
    range: Range<usize>,
) -> Vec<Glyph> {
    let entry = fonts.face(item.face);
    let text = &display.text[range.clone()];
    let mut buffer = UnicodeBuffer::new();
    buffer.push_str(text);
    let direction = if item.level.is_rtl() {
        Direction::RightToLeft
    } else {
        Direction::LeftToRight
    };
    buffer.set_direction(direction);
    let script = script_of(item.script);
    if let Some(script) = script {
        buffer.set_script(script);
    }
    let language = lang.parse::<Language>().ok();
    if let Some(language) = language.clone() {
        buffer.set_language(language);
    }
    let features: &[Feature] = if item.small_caps {
        &[Feature::new(Tag::from_bytes(b"smcp"), 1, ..)]
    } else {
        &[]
    };
    let key: PlanKey = (
        Arc::as_ptr(&entry) as usize,
        direction,
        script,
        language.clone(),
        item.small_caps,
    );
    let output: GlyphBuffer = PLANS.with_borrow_mut(|plans| {
        let plan = plans.entry(key).or_insert_with(|| {
            ShapePlan::new(&entry.face, direction, script, language.as_ref(), features)
        });
        rustybuzz::shape_with_plan(&entry.face, plan, buffer)
    });
    let scale = item.size / entry.units_per_em;
    let mut glyphs: Vec<Glyph> = output
        .glyph_infos()
        .iter()
        .zip(output.glyph_positions())
        .map(|(info, pos)| {
            let cluster = range.start as u32 + info.cluster;
            let c = display.text[cluster as usize..]
                .chars()
                .next()
                .unwrap_or(' ');
            Glyph {
                id: info.glyph_id as u16,
                cluster,
                advance: pos.x_advance as f32 * scale,
                dx: pos.x_offset as f32 * scale,
                dy: -(pos.y_offset as f32) * scale,
                unsafe_to_break: info.unsafe_to_break(),
                space: matches!(c, ' ' | '\u{a0}' | '\u{3000}'),
            }
        })
        .collect();
    if item.level.is_rtl() {
        glyphs.reverse();
    }
    if item.tracking != 0.0 {
        let n = glyphs.len();
        for i in 0..n {
            // Once per cluster, on its last glyph.
            if i + 1 == n || glyphs[i + 1].cluster != glyphs[i].cluster {
                glyphs[i].advance += item.tracking;
            }
        }
    }
    glyphs
}

/// The script of each char, with shared characters (space, punctuation, marks)
/// joining what is around them.
fn scripts(text: &str) -> Vec<(usize, UniScript)> {
    let mut out: Vec<(usize, UniScript)> =
        text.char_indices().map(|(i, c)| (i, c.script())).collect();
    let neutral = |s: UniScript| {
        matches!(
            s,
            UniScript::Common | UniScript::Inherited | UniScript::Unknown
        )
    };
    let mut last = None;
    for (_, script) in &mut out {
        if neutral(*script) {
            if let Some(s) = last {
                *script = s;
            }
        } else {
            last = Some(*script);
        }
    }
    let mut next = None;
    for (_, script) in out.iter_mut().rev() {
        if neutral(*script) {
            *script = next.unwrap_or(UniScript::Latin);
        } else {
            next = Some(*script);
        }
    }
    out
}

/// Splits a segment into items and shapes them.
fn itemize(
    fonts: &FontStore,
    cell: &Cell,
    display: &Display,
    range: Range<usize>,
    level: Level,
) -> Vec<Item> {
    let text = &display.text[range.clone()];
    if text.is_empty() {
        return Vec::new();
    }
    let bidi = BidiInfo::new(text, Some(level));
    let script = scripts(text);
    let script_at = |at: usize| script[script.partition_point(|(i, _)| *i <= at) - 1].1;

    let mut items: Vec<Item> = Vec::new();
    // The store locks on every lookup, and all cores shape at once: keep what
    // this segment has used.
    let mut primaries: Vec<((u16, bool), Option<FaceId>)> = Vec::new();
    let used: RefCell<Vec<(FaceId, Arc<FontFace>)>> = RefCell::default();
    for (offset, grapheme) in text.grapheme_indices(true) {
        let at = range.start + offset;
        let span = display.span_at(at);
        let size = cell.size * span.scale;
        let covers = |id: FaceId| {
            let mut used = used.borrow_mut();
            let i = used.iter().position(|(f, _)| *f == id).unwrap_or_else(|| {
                used.push((id, fonts.face(id)));
                used.len() - 1
            });
            let face = &used[i].1;
            grapheme
                .chars()
                .filter(|c| !is_ignorable(*c) && !is_breaking_space(*c))
                .all(|c| face.covers(c))
        };
        let style = (span.weight, span.italic);
        let primary = match primaries.iter().find(|(s, _)| *s == style) {
            Some((_, face)) => *face,
            None => {
                let face = fonts.query(&cell.font, span.weight, span.italic);
                primaries.push((style, face));
                face
            }
        };
        let has_all = primary
            .filter(|f| covers(*f))
            .or_else(|| {
                cell.fallback_fonts
                    .iter()
                    .filter_map(|name| fonts.query(name, span.weight, span.italic))
                    .find(|f| covers(*f))
            })
            .or_else(|| {
                // Stay with the fallback the text before used.
                items.last().map(|i| i.face).filter(|f| covers(*f))
            });
        let face = has_all.or_else(|| {
            let chars: Vec<char> = grapheme
                .chars()
                .filter(|c| !is_ignorable(*c) && !is_breaking_space(*c))
                .collect();
            // A letter with a mark takes a face with both; failing that,
            // the letter's own.
            let face = (chars.len() > 1)
                .then(|| fonts.fallback_all(&chars, span.weight, span.italic))
                .flatten()
                .or_else(|| fonts.fallback(*chars.first()?, span.weight, span.italic))
                .or(primary)
                .or_else(|| fonts.fallback('a', span.weight, span.italic));
            // What still shows as a box is said, marks as whole characters.
            if let Some(face) = face.map(|f| fonts.face(f)) {
                chars
                    .iter()
                    .filter(|c| !face.covers(**c))
                    .for_each(|c| fonts.missing(*c));
            }
            face
        });
        let Some(face) = face else { continue };
        let level = bidi.levels[offset];
        let script = script_at(offset);
        let tracking = if joins_letters(script) {
            0.0
        } else {
            span.tracking
        };
        let end = at + grapheme.len();
        // Cursive scripts shape across a colour change, or the letters fall apart.
        let own = (!joins_letters(script)).then_some((span.color, span.composing));
        match items.last_mut() {
            Some(last)
                if last.face == face
                    && last.size == size
                    && last.level == level
                    && last.script == script
                    && last.small_caps == span.small_caps
                    && last.tracking == tracking
                    && last.style == own
                    && last.range.end == at =>
            {
                last.range.end = end;
            }
            _ => items.push(Item {
                range: at..end,
                face,
                size,
                level,
                script,
                small_caps: span.small_caps,
                tracking,
                style: own,
                glyphs: Vec::new(),
            }),
        }
    }
    for item in &mut items {
        item.glyphs = shape_range(fonts, display, &cell.lang, item, item.range.clone());
    }
    items
}

fn hyphen_of(fonts: &FontStore, items: &[Item], at: usize) -> Option<(FaceId, u16, f32)> {
    let item = items.iter().rev().find(|i| i.range.start < at)?;
    let face = fonts.face(item.face);
    let glyph = face.face.glyph_index('-')?;
    let advance = f32::from(face.face.glyph_hor_advance(glyph)?) / face.units_per_em * item.size;
    Some((item.face, glyph.0, advance + item.tracking))
}

fn hyphen_lang(lang: &str) -> Option<hypher::Lang> {
    let base = lang.split(['-', '_']).next()?.to_ascii_lowercase();
    hypher::Lang::from_iso(base.as_bytes().try_into().ok()?)
}

/// The places a line of `segment` may end, in order; the last is its end.
fn opportunities(
    fonts: &FontStore,
    cell: &Cell,
    display: &Display,
    items: &[Item],
    range: Range<usize>,
) -> Vec<Opportunity> {
    let text = &display.text[range.clone()];
    let trimmed = |end: usize| {
        range.start
            + text[..end - range.start]
                .trim_end_matches(is_breaking_space)
                .len()
    };
    let mut out: Vec<Opportunity> = Vec::new();
    for (pos, kind) in linebreaks(text) {
        if pos >= text.len() || matches!(kind, BreakOpportunity::Mandatory) {
            continue;
        }
        let next = range.start + pos;
        let end = trimmed(next);
        let kind = match text[..pos].chars().next_back() {
            Some(SOFT_HYPHEN) => BreakKind::Hyphen(5, 5),
            Some('-' | '‐' | '–' | '—') => BreakKind::Dash,
            _ => BreakKind::Space,
        };
        let hyphen = matches!(kind, BreakKind::Hyphen(..))
            .then(|| hyphen_of(fonts, items, next))
            .flatten();
        out.push(Opportunity {
            end,
            next,
            kind,
            hyphen,
        });
    }

    if cell.first_fit {
        // A browser also breaks after a space where UAX #14 does not, as in
        // "word /".
        for (pos, _) in text.match_indices(' ') {
            let pos = pos + 1;
            if pos < text.len() && !text[pos..].starts_with(' ') {
                let next = range.start + pos;
                out.push(Opportunity {
                    end: trimmed(next),
                    next,
                    kind: BreakKind::Space,
                    hyphen: None,
                });
            }
        }
    }

    if cell.hyphenate {
        // The input's points (our own patterns) where it gives any for the
        // word, else hypher's for the languages it knows.
        let lang = hyphen_lang(&cell.lang);
        for (start, word) in words(text) {
            let (from, to) = (range.start + start, range.start + start + word.len());
            let first = display.breaks.partition_point(|b| *b <= from);
            let mut points: Vec<usize> = display.breaks[first..]
                .iter()
                .copied()
                .take_while(|b| *b < to)
                .collect();
            if points.is_empty()
                && !word.contains(SOFT_HYPHEN)
                && let Some(lang) = lang
            {
                let mut at = from;
                for syllable in hypher::hyphenate(word, lang) {
                    at += syllable.len();
                    if at < to {
                        points.push(at);
                    }
                }
            }
            if !points.is_empty() {
                // The patterns see characters: a mark stays with its letter.
                let whole: Vec<usize> =
                    word.grapheme_indices(true).map(|(i, _)| from + i).collect();
                points.retain(|at| whole.binary_search(at).is_ok());
            }
            let letters = word.chars().count();
            for at in points {
                let before = display.text[from..at].chars().count();
                let few = |n: usize| n.min(255) as u8;
                let kind = BreakKind::Hyphen(few(before), few(letters - before));
                out.push(Opportunity {
                    end: at,
                    next: at,
                    kind,
                    hyphen: hyphen_of(fonts, items, at),
                });
            }
        }
    }

    out.sort_by_key(|o| (o.next, o.end));
    out.dedup_by_key(|o| o.next);
    let end = trimmed(range.end);
    out.push(Opportunity {
        end,
        next: range.end,
        kind: BreakKind::End,
        hyphen: None,
    });
    out
}

/// Maximal stretches of letters and their marks.
fn words(text: &str) -> impl Iterator<Item = (usize, &str)> {
    text.split_word_bound_indices()
        .filter(|(_, w)| w.chars().next().is_some_and(char::is_alphabetic))
}

pub(crate) fn shape(fonts: &FontStore, cell: &Cell) -> Shaped {
    let smcp = |weight, italic| {
        fonts
            .query(&cell.font, weight, italic)
            .is_some_and(|f| fonts.face(f).small_caps)
    };
    let (display, colors) = display(cell, smcp);
    let level = if cell.dir == Dir::Rtl {
        Level::rtl()
    } else {
        Level::ltr()
    };
    let mut segments = Vec::new();
    let mut start = 0;
    for line in display.text.split('\n') {
        let range = start..start + line.len();
        start = range.end + 1;
        let items = itemize(fonts, cell, &display, range.clone(), level);
        let mut widths = vec![0.0f32; line.len() + 1];
        let mut space_widths = vec![0.0f32; line.len() + 1];
        let mut space_counts = vec![0u32; line.len() + 1];
        for item in &items {
            for glyph in &item.glyphs {
                let i = glyph.cluster as usize - range.start + 1;
                widths[i] += glyph.advance;
                if glyph.space {
                    space_widths[i] += glyph.advance;
                    space_counts[i] += 1;
                }
            }
        }
        for i in 1..=line.len() {
            widths[i] += widths[i - 1];
            space_widths[i] += space_widths[i - 1];
            space_counts[i] += space_counts[i - 1];
        }
        let opportunities = opportunities(fonts, cell, &display, &items, range.clone());
        segments.push(Segment {
            range,
            level,
            items,
            widths,
            space_widths,
            space_counts,
            opportunities,
        });
    }
    let (ascender, descender) = fonts
        .query(&cell.font, 400, false)
        .or_else(|| {
            segments
                .iter()
                .flat_map(|s| &s.items)
                .next()
                .map(|i| i.face)
        })
        .or_else(|| fonts.fallback('a', 400, false))
        .map(|id| fonts.face(id))
        .map_or((0.8, -0.2), |f| (f.ascender, f.descender));
    Shaped {
        display,
        colors,
        segments,
        ascender: ascender * cell.size,
        descender: descender * cell.size,
    }
}
