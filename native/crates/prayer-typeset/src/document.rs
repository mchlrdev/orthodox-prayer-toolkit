//! A document: rows of cells, their layout for the current column widths and
//! the caches that make edits, undo and resizing cheap.
//!
//! Layout is lazy. A changed or resized row keeps an estimated height until it
//! is laid out; [`Document::layout_range`] lays out what is on screen first,
//! [`Document::layout_some`] the rest in slices.

use std::collections::HashMap;
use std::ops::Range;
use std::sync::{Arc, Mutex};

use rayon::prelude::*;

use crate::fonts::FontStore;
use crate::input::{BreakBefore, Cell, Column, DocumentInput, INPUT_VERSION, Row, Run};
use crate::layout::{CellLines, layout_cell};
use crate::offsets::Text;
use crate::pages::Pages;
use crate::shape::{Shaped, shape};

/// Widths a shaped cell remembers its lines for (undoing a resize).
const WIDTHS_KEPT: usize = 3;
/// Shaped cells kept beyond the ones on the document, for undo.
const SPARE_CELLS: usize = 1024;

#[derive(Debug)]
pub enum Error {
    Version(u32),
    UnknownRow(String),
    DuplicateRow(String),
    UnknownColumn(usize),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Version(v) => write!(f, "input version {v}, expected {INPUT_VERSION}"),
            Self::UnknownRow(id) => write!(f, "no row {id:?}"),
            Self::DuplicateRow(id) => write!(f, "row {id:?} is there already"),
            Self::UnknownColumn(c) => write!(f, "no cell in column {c}"),
        }
    }
}

impl std::error::Error for Error {}

#[derive(Debug)]
pub(crate) struct ShapedCell {
    pub shaped: Shaped,
    /// Lines by column width (its bits), the newest last.
    lines: Mutex<Vec<(u32, Arc<CellLines>)>>,
}

impl ShapedCell {
    fn lines(&self, fonts: &FontStore, cell: &Cell, width: f32) -> Arc<CellLines> {
        let key = width.to_bits();
        if let Some((_, found)) = self
            .lines
            .lock()
            .expect("cache lock")
            .iter()
            .find(|(k, _)| *k == key)
        {
            return found.clone();
        }
        let made = Arc::new(layout_cell(fonts, cell, &self.shaped, width));
        let mut kept = self.lines.lock().expect("cache lock");
        if kept.len() == WIDTHS_KEPT {
            kept.remove(0);
        }
        kept.push((key, made.clone()));
        made
    }
}

#[derive(Clone, Debug)]
pub(crate) struct CellState {
    /// What is shown: the committed input, or with a composition in it.
    pub input: Arc<Cell>,
    pub committed: Arc<Cell>,
    pub text: Arc<Text>,
    pub shaped: Option<Arc<ShapedCell>>,
    /// Lines for the current width; `None` until laid out.
    pub lines: Option<Arc<CellLines>>,
    /// The last lines there were, for the height estimate.
    estimate: f32,
}

impl CellState {
    fn new(cell: Arc<Cell>) -> Self {
        let text = Arc::new(Text::new(cell.source_text()));
        Self {
            input: cell.clone(),
            committed: cell,
            text,
            shaped: None,
            lines: None,
            estimate: 0.0,
        }
    }

    fn set_input(&mut self, input: Arc<Cell>) {
        if let Some(lines) = &self.lines {
            self.estimate = lines.height;
        }
        self.text = Arc::new(Text::new(input.source_text()));
        self.input = input;
        self.shaped = None;
        self.lines = None;
    }

    /// A new committed input; the setting stays when nothing changed.
    fn replace(&mut self, cell: Cell) {
        if *self.input == cell {
            self.committed = self.input.clone();
        } else {
            let cell = Arc::new(cell);
            self.committed = cell.clone();
            self.set_input(cell);
        }
    }

    fn height(&self, width: f32) -> f32 {
        if let Some(lines) = &self.lines {
            return lines.height;
        }
        if self.estimate > 0.0 {
            return self.estimate;
        }
        // Not laid out yet: from the number of characters.
        let per_line = (width / (self.input.size * 0.46)).max(1.0);
        let lines = self
            .text
            .text
            .split('\n')
            .map(|l| (l.chars().count() as f32 / per_line).ceil().max(1.0))
            .sum::<f32>();
        lines * self.input.pitch
    }
}

#[derive(Clone, Debug)]
pub(crate) struct RowState {
    pub id: String,
    pub before: f32,
    pub after: f32,
    pub marker: Option<Arc<str>>,
    pub keep_with_next: bool,
    pub keep_together: bool,
    pub break_before: BreakBefore,
    /// A box of this height in place of text.
    pub height: Option<f32>,
    /// Keeps its height on pages while blank ([`Document::hold_blank`]).
    pub held: bool,
    pub cells: Vec<Option<CellState>>,
}

impl RowState {
    fn new(mut row: Row) -> Self {
        if row.height.is_some() {
            row.cells.clear();
        }
        Self {
            height: row.height,
            held: false,
            id: row.id,
            before: row.before,
            after: row.after,
            marker: row.marker.map(Arc::from),
            keep_with_next: row.keep_with_next,
            keep_together: row.keep_together,
            break_before: row.break_before,
            cells: row
                .cells
                .into_iter()
                .map(|c| c.map(|c| CellState::new(Arc::new(c))))
                .collect(),
        }
    }

    /// The state for `row`, taking over the cells that stayed as they are.
    fn update(self, mut row: Row) -> Self {
        if row.height.is_some() {
            row.cells.clear();
        }
        let mut old = self.cells.into_iter();
        Self {
            height: row.height,
            held: self.held,
            id: row.id,
            before: row.before,
            after: row.after,
            marker: row.marker.map(Arc::from),
            keep_with_next: row.keep_with_next,
            keep_together: row.keep_together,
            break_before: row.break_before,
            cells: row
                .cells
                .into_iter()
                .map(|cell| {
                    let old = old.next().flatten();
                    cell.map(|cell| match old {
                        Some(mut state) => {
                            state.replace(cell);
                            state
                        }
                        None => CellState::new(Arc::new(cell)),
                    })
                })
                .collect(),
        }
    }

    fn galley_height(&self, columns: &[Column]) -> f32 {
        if let Some(height) = self.height {
            return self.before + height + self.after;
        }
        let inner = self
            .cells
            .iter()
            .zip(columns)
            .filter_map(|(cell, column)| cell.as_ref().map(|c| c.height(column.width)))
            .fold(0.0f32, f32::max);
        self.before + inner + self.after
    }

    pub fn laid_out(&self, columns: &[Column]) -> bool {
        self.cells
            .iter()
            .take(columns.len())
            .flatten()
            .all(|c| c.lines.is_some())
    }
}

/// Text the input method has not committed yet, shown in place of a range.
#[derive(Debug, Clone)]
pub struct Composition {
    pub row: String,
    pub column: usize,
    /// The committed text it replaces, UTF-16.
    pub range: Range<usize>,
    pub text: String,
}

#[derive(Clone)]
pub struct Document {
    pub(crate) fonts: Arc<FontStore>,
    pub(crate) columns: Vec<Column>,
    pub(crate) rows: Vec<RowState>,
    index: HashMap<String, usize>,
    /// Top of every row, and after the last one the height.
    tops: Vec<f32>,
    tops_stale: bool,
    /// `None`: one endless page.
    pub(crate) paged: Option<Pages>,
    pub(crate) pages_stale: bool,
    cache: HashMap<Arc<Cell>, (Arc<ShapedCell>, u64)>,
    generation: u64,
    /// The cell that shows a composition.
    composing: Option<(String, usize)>,
}

impl Document {
    pub fn new(fonts: Arc<FontStore>, columns: Vec<Column>) -> Self {
        Self {
            fonts,
            columns,
            rows: Vec::new(),
            index: HashMap::new(),
            tops: vec![0.0],
            tops_stale: false,
            paged: None,
            pages_stale: false,
            cache: HashMap::new(),
            generation: 0,
            composing: None,
        }
    }

    pub fn fonts(&self) -> &Arc<FontStore> {
        &self.fonts
    }

    pub fn columns(&self) -> &[Column] {
        &self.columns
    }

    pub fn row_count(&self) -> usize {
        self.rows.len()
    }

    pub fn row_index(&self, id: &str) -> Option<usize> {
        self.index.get(id).copied()
    }

    pub fn row_id(&self, index: usize) -> Option<&str> {
        self.rows.get(index).map(|r| r.id.as_str())
    }

    /// The text of a cell as offsets count it (with a composition, if any).
    pub fn cell_text(&self, row: &str, column: usize) -> Option<&str> {
        let row = &self.rows[self.row_index(row)?];
        Some(&row.cells.get(column)?.as_ref()?.text.text)
    }

    /// Replaces the whole document. Cells that stayed the same are not set again.
    pub fn set_input(&mut self, input: DocumentInput) -> Result<(), Error> {
        if input.version != INPUT_VERSION {
            return Err(Error::Version(input.version));
        }
        let mut seen = std::collections::HashSet::new();
        if let Some(row) = input.rows.iter().find(|r| !seen.insert(r.id.clone())) {
            return Err(Error::DuplicateRow(row.id.clone()));
        }
        self.set_composition(None)?;
        // Cells that did not change keep their setting.
        let mut old: HashMap<String, RowState> =
            self.rows.drain(..).map(|r| (r.id.clone(), r)).collect();
        self.rows = input
            .rows
            .into_iter()
            .map(|row| match old.remove(&row.id) {
                Some(state) => state.update(row),
                None => RowState::new(row),
            })
            .collect();
        self.reindex();
        self.trim_cache();
        Ok(())
    }

    /// Rows in a new order, with `changed` new or replaced. Every other row
    /// named keeps what it holds, so a change of the order costs no typesetting
    /// for the rows it did not touch.
    pub fn set_order(&mut self, order: &[String], changed: Vec<Row>) -> Result<(), Error> {
        let mut changed: HashMap<String, Row> =
            changed.into_iter().map(|r| (r.id.clone(), r)).collect();
        let mut seen = std::collections::HashSet::with_capacity(order.len());
        for id in order {
            if !seen.insert(id.as_str()) {
                return Err(Error::DuplicateRow(id.clone()));
            }
            if !changed.contains_key(id) && !self.index.contains_key(id) {
                return Err(Error::UnknownRow(id.clone()));
            }
        }
        self.set_composition(None)?;
        let mut old: HashMap<String, RowState> =
            self.rows.drain(..).map(|r| (r.id.clone(), r)).collect();
        self.rows = order
            .iter()
            .filter_map(|id| match (changed.remove(id), old.remove(id)) {
                (Some(row), Some(state)) => Some(state.update(row)),
                (Some(row), None) => Some(RowState::new(row)),
                (None, state) => state,
            })
            .collect();
        self.reindex();
        self.trim_cache();
        Ok(())
    }

    fn reindex(&mut self) {
        self.index = self
            .rows
            .iter()
            .enumerate()
            .map(|(i, r)| (r.id.clone(), i))
            .collect();
        self.changed();
    }

    /// Rows, lines or spacing changed: heights and pages are worked out again
    /// when next needed.
    fn changed(&mut self) {
        self.tops_stale = true;
        self.pages_stale = true;
    }

    fn known(&self, id: &str) -> Result<usize, Error> {
        self.row_index(id)
            .ok_or_else(|| Error::UnknownRow(id.to_owned()))
    }

    /// The row that keeps its height on pages while it has nothing to draw:
    /// the one being typed in, so that the caret has a line of its own.
    pub fn hold_blank(&mut self, row: Option<&str>) {
        let held = row.and_then(|id| self.row_index(id));
        let mut changed = false;
        for (index, state) in self.rows.iter_mut().enumerate() {
            let now = Some(index) == held;
            changed |= state.held != now;
            state.held = now;
        }
        if changed {
            self.changed();
        }
    }

    /// Replaces one cell; `None` empties the column in this row.
    pub fn set_cell(&mut self, row: &str, column: usize, cell: Option<Cell>) -> Result<(), Error> {
        let index = self.known(row)?;
        if self
            .composing
            .as_ref()
            .is_some_and(|c| c.0 == row && c.1 == column)
        {
            self.composing = None;
        }
        let slot = self.rows[index]
            .cells
            .get_mut(column)
            .ok_or(Error::UnknownColumn(column))?;
        match (slot.as_mut(), cell) {
            (Some(state), Some(cell)) => state.replace(cell),
            (_, cell) => *slot = cell.map(|c| CellState::new(Arc::new(c))),
        }
        self.changed();
        Ok(())
    }

    /// Inserts a row before the row at `index` (`row_count()`: at the end).
    pub fn insert_row(&mut self, index: usize, row: Row) -> Result<(), Error> {
        if self.index.contains_key(&row.id) {
            return Err(Error::DuplicateRow(row.id));
        }
        self.rows
            .insert(index.min(self.rows.len()), RowState::new(row));
        self.reindex();
        Ok(())
    }

    pub fn remove_row(&mut self, id: &str) -> Result<(), Error> {
        let index = self.known(id)?;
        if self.composing.as_ref().is_some_and(|c| c.0 == id) {
            self.composing = None;
        }
        self.rows.remove(index);
        self.reindex();
        self.trim_cache();
        Ok(())
    }

    /// Moves a row so that it ends up at `index`.
    pub fn move_row(&mut self, id: &str, index: usize) -> Result<(), Error> {
        let from = self.known(id)?;
        let row = self.rows.remove(from);
        self.rows.insert(index.min(self.rows.len()), row);
        self.reindex();
        Ok(())
    }

    /// Replaces a row's spacing, marker and cells (e.g. after a Kind change).
    pub fn replace_row(&mut self, mut row: Row) -> Result<(), Error> {
        let index = self.known(&row.id)?;
        if row.height.is_some() {
            row.cells.clear();
        }
        let state = &mut self.rows[index];
        state.before = row.before;
        state.after = row.after;
        state.marker = row.marker.map(Arc::from);
        state.keep_with_next = row.keep_with_next;
        state.keep_together = row.keep_together;
        state.break_before = row.break_before;
        state.height = row.height;
        state.cells.truncate(row.cells.len());
        state.cells.resize_with(row.cells.len(), || None);
        let id = row.id;
        for (column, cell) in row.cells.into_iter().enumerate() {
            self.set_cell(&id, column, cell)?;
        }
        self.changed();
        Ok(())
    }

    /// New column positions and widths. Shaping is kept; only lines are broken
    /// again, and only when a row is next needed.
    pub fn set_columns(&mut self, columns: Vec<Column>) {
        let old = std::mem::replace(&mut self.columns, columns);
        for row in &mut self.rows {
            for (column, cell) in row.cells.iter_mut().enumerate() {
                let Some(cell) = cell else { continue };
                let (was, is) = (old.get(column), self.columns.get(column));
                if was.map(|c| c.width.to_bits()) == is.map(|c| c.width.to_bits()) {
                    continue;
                }
                if let Some(lines) = cell.lines.take() {
                    let factor = match (was, is) {
                        (Some(a), Some(b)) => a.width / b.width.max(1.0),
                        _ => 1.0,
                    };
                    let count = (lines.lines.len() as f32 * factor).ceil();
                    cell.estimate = count.max(lines.lines.len().min(1) as f32) * cell.input.pitch;
                }
            }
        }
        self.changed();
    }

    /// Shapes and breaks the rows that are not laid out yet, on all cores.
    fn layout_rows(&mut self, rows: &[usize]) {
        struct Job {
            row: usize,
            column: usize,
            input: Arc<Cell>,
            shaped: Option<Arc<ShapedCell>>,
            width: f32,
        }
        let jobs: Vec<Job> = rows
            .iter()
            .flat_map(|&row| {
                let cache = &self.cache;
                self.rows[row]
                    .cells
                    .iter()
                    .zip(&self.columns)
                    .enumerate()
                    .filter_map(move |(column, (cell, c))| {
                        let cell = cell.as_ref().filter(|cell| cell.lines.is_none())?;
                        let shaped = cell
                            .shaped
                            .clone()
                            .or_else(|| cache.get(&cell.input).map(|(s, _)| s.clone()));
                        Some(Job {
                            row,
                            column,
                            input: cell.input.clone(),
                            shaped,
                            width: c.width,
                        })
                    })
            })
            .collect();
        if jobs.is_empty() {
            return;
        }
        self.generation += 1;
        let fonts = &self.fonts;
        let run = |job: Job| {
            let shaped = job.shaped.unwrap_or_else(|| {
                Arc::new(ShapedCell {
                    shaped: shape(fonts, &job.input),
                    lines: Mutex::default(),
                })
            });
            let lines = shaped.lines(fonts, &job.input, job.width);
            (job.row, job.column, job.input, shaped, lines)
        };
        // A keystroke is one cell: not worth waking other threads for.
        let done: Vec<_> = if jobs.len() < 8 {
            jobs.into_iter().map(run).collect()
        } else {
            jobs.into_par_iter().map(run).collect()
        };
        for (row, column, input, shaped, lines) in done {
            self.cache.insert(input, (shaped.clone(), self.generation));
            let cell = self.rows[row].cells[column].as_mut().expect("job cell");
            cell.shaped = Some(shaped);
            cell.lines = Some(lines);
        }
        self.changed();
        // Typing makes a new cell per key stroke.
        self.trim_cache();
    }

    /// Shaped cells held, for the ones shown and for undo.
    pub fn cached_cells(&self) -> usize {
        self.cache.len()
    }

    /// Forgets shaped cells the document no longer holds, oldest first.
    fn trim_cache(&mut self) {
        let live = self.rows.len() * self.columns.len().max(1);
        if self.cache.len() <= live + SPARE_CELLS {
            return;
        }
        let mut ages: Vec<u64> = self.cache.values().map(|(_, g)| *g).collect();
        ages.sort_unstable();
        let cut = ages[ages.len() - (live + SPARE_CELLS / 2).min(ages.len())];
        self.cache.retain(|_, (_, g)| *g >= cut);
    }

    fn update_tops(&mut self) {
        if !self.tops_stale {
            return;
        }
        self.tops.clear();
        let mut y = 0.0;
        for row in &self.rows {
            self.tops.push(y);
            y += row.galley_height(&self.columns);
        }
        self.tops.push(y);
        self.tops_stale = false;
    }

    pub(crate) fn tops(&mut self) -> &[f32] {
        self.update_tops();
        &self.tops
    }

    /// The document's height; an estimate until everything is laid out.
    pub fn height(&mut self) -> f32 {
        *self.tops().last().expect("tops")
    }

    /// Top and height of a row.
    pub fn row_rect(&mut self, id: &str) -> Option<(f32, f32)> {
        let index = self.row_index(id)?;
        let tops = self.tops();
        Some((tops[index], tops[index + 1] - tops[index]))
    }

    /// Lays out one row and returns its top.
    pub(crate) fn ensure_row(&mut self, index: usize) -> f32 {
        if !self.rows[index].laid_out(&self.columns) {
            self.layout_rows(&[index]);
        }
        self.tops()[index]
    }

    /// The rows that reach into `y0..y1`, as far as the heights are known.
    pub(crate) fn rows_in(&mut self, y0: f32, y1: f32) -> Range<usize> {
        let count = self.rows.len();
        let tops = self.tops();
        let first = tops
            .partition_point(|t| *t <= y0)
            .saturating_sub(1)
            .min(count);
        let last = tops.partition_point(|t| *t < y1).min(count);
        first..last.max(first)
    }

    /// Lays out the rows that show between `y0` and `y1`.
    pub fn layout_range(&mut self, y0: f32, y1: f32) -> Range<usize> {
        loop {
            let range = self.rows_in(y0, y1);
            let stale: Vec<usize> = range
                .clone()
                .filter(|&i| !self.rows[i].laid_out(&self.columns))
                .collect();
            if stale.is_empty() {
                return range;
            }
            // Real heights can bring further rows into the range.
            self.layout_rows(&stale);
        }
    }

    pub fn layout_all(&mut self) {
        let all: Vec<usize> = (0..self.rows.len()).collect();
        self.layout_rows(&all);
    }

    /// Lays out up to `max` more rows; the number still to do.
    pub fn layout_some(&mut self, max: usize) -> usize {
        let stale: Vec<usize> = (0..self.rows.len())
            .filter(|&i| !self.rows[i].laid_out(&self.columns))
            .collect();
        let now = max.min(stale.len());
        self.layout_rows(&stale[..now]);
        stale.len() - now
    }

    /// Number of lines of a cell, once laid out.
    pub fn line_count(&mut self, row: &str, column: usize) -> Option<usize> {
        let index = self.row_index(row)?;
        self.ensure_row(index);
        Some(
            self.rows[index]
                .cells
                .get(column)?
                .as_ref()?
                .lines
                .as_ref()?
                .lines
                .len(),
        )
    }

    /// The source text of each line of a cell, for tests and comparisons.
    pub fn line_texts(&mut self, row: &str, column: usize) -> Option<Vec<String>> {
        let index = self.row_index(row)?;
        self.ensure_row(index);
        let cell = self.rows[index].cells.get(column)?.as_ref()?;
        let text = &cell.text.text;
        Some(
            cell.lines
                .as_ref()?
                .lines
                .iter()
                .map(|l| {
                    text[l.start as usize..l.end as usize]
                        .trim_end_matches('\n')
                        .to_owned()
                })
                .collect(),
        )
    }

    /// Shows `composition` in its cell (or with `None` takes it back). The
    /// committed input stays; offsets now count the shown text.
    pub fn set_composition(&mut self, composition: Option<Composition>) -> Result<(), Error> {
        if let Some((row, column)) = self.composing.take() {
            if let Some(index) = self.row_index(&row)
                && let Some(Some(cell)) = self.rows[index].cells.get_mut(column)
            {
                let committed = cell.committed.clone();
                cell.set_input(committed);
            }
            self.changed();
        }
        let Some(composition) = composition else {
            return Ok(());
        };
        let index = self.known(&composition.row)?;
        let cell = self.rows[index]
            .cells
            .get_mut(composition.column)
            .and_then(Option::as_mut)
            .ok_or(Error::UnknownColumn(composition.column))?;
        let source = cell.committed.source_text();
        let start = crate::offsets::utf8_offset(&source, composition.range.start);
        let end = crate::offsets::utf8_offset(&source, composition.range.end).max(start);
        let composed = splice(&cell.committed, start..end, &composition.text);
        cell.set_input(Arc::new(composed));
        self.composing = Some((composition.row, composition.column));
        self.changed();
        Ok(())
    }
}

/// `cell` with `range` of its source text replaced; the new text takes the
/// style of the run before it, in a run of its own marked as composing.
fn splice(cell: &Cell, range: Range<usize>, insert: &str) -> Cell {
    let mut out = cell.clone();
    out.runs.clear();
    let mut at = 0;
    let mut inserted = false;
    let last_source = cell.runs.iter().rposition(|r| !r.decoration);
    for (i, run) in cell.runs.iter().enumerate() {
        if run.decoration {
            out.runs.push(run.clone());
            continue;
        }
        let (a, b) = (at, at + run.text.len());
        at = b;
        let takes = !inserted
            && ((range.start > a && range.start <= b)
                || (range.start == 0 && a == 0)
                || Some(i) == last_source);
        let head = &run.text[..range.start.clamp(a, b) - a];
        let tail = &run.text[range.end.clamp(a, b) - a..];
        // Hyphenation points after the change no longer fit.
        let units = head.encode_utf16().count() as u32;
        let changed = takes || head.len() + tail.len() != run.text.len();
        let part = |text: &str, composing: bool| Run {
            text: text.to_owned(),
            breaks: run
                .breaks
                .iter()
                .copied()
                .filter(|b| !composing && *b < units)
                .collect(),
            composing,
            ..run.clone()
        };
        if !changed {
            out.runs.push(run.clone());
            continue;
        }
        if !head.is_empty() {
            out.runs.push(part(head, false));
        }
        if takes {
            out.runs.push(part(insert, true));
            inserted = true;
        }
        if !tail.is_empty() {
            out.runs.push(Run {
                breaks: Vec::new(),
                ..part(tail, false)
            });
        }
    }
    if !inserted {
        out.runs.push(Run {
            text: insert.to_owned(),
            weight: 400,
            color: "base".to_owned(),
            composing: true,
            ..Run::default()
        });
    }
    out
}
