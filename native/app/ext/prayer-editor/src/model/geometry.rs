//! Where things are on the page, and bringing them into view.

use super::*;

impl Editor {
    /// Highlight areas of a byte range of a cell.
    pub fn rects(&mut self, row: &str, column: usize, range: Range<usize>) -> Vec<Area> {
        self.rects_on(0, row, column, range)
    }

    /// The same on page `page`.
    pub fn rects_on(
        &mut self,
        page: usize,
        row: &str,
        column: usize,
        range: Range<usize>,
    ) -> Vec<Area> {
        let Some(text) = self.doc.cell_text(row, column) else {
            return Vec::new();
        };
        let at = |o: usize| utf16_offset(text, floor_char(text, o)) as u32;
        let (start, end) = (at(range.start), at(range.end));
        self.areas(page, row, column, start, end)
    }

    /// Areas of a UTF-16 range (find hits count like that).
    pub fn rects16(&mut self, row: &str, column: usize, start: u32, end: u32) -> Vec<Area> {
        self.areas(0, row, column, start, end)
    }

    /// A range of the app's content (UTF-16, empty lines gone) as the cell is
    /// laid out (UTF-16, the empty lines of the cell being typed in included).
    pub fn laid_out16(&self, row: &str, column: usize, start: u32, end: u32) -> (u32, u32) {
        let buffer = match &self.active {
            Some(a) if a.row == row && a.column == column => a.buffer.clone(),
            _ => match self.rows.get(row).and_then(|r| r.cells.get(column)) {
                Some(runs) => Buffer::from_runs(runs),
                None => return (start, end),
            },
        };
        let raw = buffer.text();
        if !has_empty_lines(raw) {
            return (start, end);
        }
        let normalized = buffer.normalized();
        let at = |o: u32| {
            let byte = utf8_offset(normalized.text(), o as usize);
            utf16_offset(raw, buffer.raw_offset(byte)) as u32
        };
        (at(start), at(end))
    }

    /// Where a find hit (UTF-16, as hits count) begins: its page and first
    /// area. None: the cell is not shown.
    pub fn hit_area(&mut self, row: &str, column: &str, start: u32, end: u32) -> Option<(usize, Area)> {
        let column = self.setup.columns.iter().position(|c| c == column)?;
        let from = Position::new(row, column, start as usize);
        let to = Position::new(row, column, end as usize);
        let (page, r) = self.doc.selection_on_pages(&from, &to).into_iter().next()?;
        Some((page, r))
    }

    /// Brings a find hit into view when it is not: its own line, however tall
    /// its Block is. The editor's one page.
    pub fn reveal_hit(&mut self, row: &str, column: &str, start: u32, end: u32) {
        match self.hit_area(row, column, start, end) {
            Some((_, area)) => self.out.push(Out::Reveal {
                top: area.y,
                bottom: area.y + area.height,
                mode: RevealMode::Unseen,
            }),
            None => self.reveal(row, RevealMode::Center),
        }
    }

    /// Areas of a UTF-16 range on page `page`.
    pub fn areas(
        &mut self,
        page: usize,
        row: &str,
        column: usize,
        start: u32,
        end: u32,
    ) -> Vec<Area> {
        let from = Position::new(row, column, start as usize);
        let to = Position::new(row, column, end as usize);
        self.doc
            .selection_on_pages(&from, &to)
            .into_iter()
            .filter(|(on, _)| *on == page)
            .map(|(_, r)| r)
            .collect()
    }

    /// The caret: document coordinates, as high as its line.
    pub fn caret(&mut self) -> Option<Area> {
        self.caret_on_page().map(|c| c.1)
    }

    /// The caret and the page it shows on.
    pub fn caret_on_page(&mut self) -> Option<(usize, Area)> {
        let mut position = self.position()?;
        let a = self.active.as_ref()?;
        // While composing, the caret follows the marked text.
        if let Some(c) = &a.composing {
            position.offset = a.utf16(c.range.start) as usize + c.text.encode_utf16().count();
            position.affinity = Affinity::Upstream;
        }
        let (page, caret) = self.doc.caret_on_page(&position)?;
        Some((
            page,
            Area {
                x: caret.x,
                y: caret.y,
                width: 0.0,
                height: caret.height,
            },
        ))
    }

    /// The box of the selection (or the caret), and its page.
    pub fn selection_area(&mut self) -> Option<(usize, Area)> {
        let (page, caret) = self.caret_on_page()?;
        let a = self.active.as_ref()?;
        let (row, column, range) = (a.row.clone(), a.column, a.selection());
        if range.is_empty() {
            return Some((page, caret));
        }
        // Of a selection over pages: the part where the caret is.
        let areas = self.rects_on(page, &row, column, range).into_iter();
        let all = areas.reduce(|a, b| {
            let (x, y) = (a.x.min(b.x), a.y.min(b.y));
            Area {
                x,
                y,
                width: (a.x + a.width).max(b.x + b.width) - x,
                height: (a.y + a.height).max(b.y + b.height) - y,
            }
        });
        Some((page, all.unwrap_or(caret)))
    }

    pub(super) fn reveal_caret(&mut self) {
        if self.active.is_some() {
            self.out.push(Out::RevealCaret);
        }
    }

    /// Scroll to a block.
    pub fn reveal(&mut self, row: &str, mode: RevealMode) {
        if let Some((top, height)) = self.doc.row_rect(row) {
            self.out.push(Out::Reveal {
                top,
                bottom: top + height,
                mode,
            });
        }
    }
}
