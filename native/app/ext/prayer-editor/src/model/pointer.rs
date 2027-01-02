//! Presses, drags, right clicks and hovering.

use super::*;

impl Editor {
    /// The row at document y.
    pub fn row_at(&mut self, y: f32) -> Option<(String, f32, f32)> {
        if y < 0.0 || y >= self.doc.height() {
            return None;
        }
        let index = self.doc.layout_range(y, y + 0.1).start;
        let id = self.doc.row_id(index)?.to_owned();
        let (top, height) = self.doc.row_rect(&id)?;
        Some((id, top, height))
    }

    pub(super) fn in_row_box(&self, x: f32) -> bool {
        x >= self.geometry.row_left && x <= self.geometry.row_left + self.geometry.row_width
    }

    pub(super) fn column_at(&self, x: f32) -> usize {
        let count = self.setup.columns.len();
        if !self.geometry.split || count < 2 {
            return 0;
        }
        let at = (x - self.geometry.row_left) / self.geometry.column_width;
        (at.floor().max(0.0) as usize).min(count - 1)
    }

    /// The speaker chips of a row, by column.
    pub fn chips(&mut self, row: &str) -> Vec<Option<ChipBox>> {
        let Some(data) = self.rows.get(row) else {
            return Vec::new();
        };
        let (kind, speakers) = (data.kind.clone(), data.speakers.clone());
        speakers
            .iter()
            .enumerate()
            .map(|(column, chip)| {
                let chip = chip.as_ref()?;
                let style = self.style(&kind, column);
                let view = self.doc.cell_view(row, column)?;
                let line = view.lines.first()?;
                let width = (chip.inset - CHIP_GAP).max(CHIP_HEIGHT);
                let x = if style.dir == Dir::Rtl {
                    view.x + view.width - width
                } else {
                    view.x
                };
                Some(ChipBox {
                    label: chip.label.clone(),
                    area: Area {
                        x,
                        y: view.y + line.top + (line.height - CHIP_HEIGHT) / 2.0,
                        width,
                        height: CHIP_HEIGHT,
                    },
                })
            })
            .collect()
    }

    /// The offset of a cell nearest a point (above it: the start, below: the
    /// end, as dragging past a browser's cell).
    pub(super) fn offset_in(&mut self, row: &str, column: usize, at: At) -> Option<(usize, Affinity)> {
        let hit = self.doc.hit_cell(at.page, row, column, at.x, at.y)?;
        let text = self.doc.cell_text(row, column)?;
        Some((utf8_offset(text, hit.offset), hit.affinity))
    }

    pub(super) fn unit(&self, grain: Grain, at: usize) -> Range<usize> {
        let Some(a) = &self.active else {
            return at..at;
        };
        let text = a.buffer.text();
        match grain {
            Grain::Char => at..at,
            Grain::Word => {
                let (start, word) = text
                    .split_word_bound_indices()
                    .take_while(|(i, _)| *i <= at)
                    .last()
                    .unwrap_or((0, ""));
                let mut end = start + word.len();
                if !self.mac && !is_blank(word) {
                    end += text[end..].len() - text[end..].trim_start_matches(' ').len();
                }
                start..end
            }
            Grain::Line => {
                let start = text[..at].rfind('\n').map_or(0, |i| i + 1);
                let end = text[at..].find('\n').map_or(text.len(), |i| at + i);
                start..end
            }
        }
    }

    /// The character under the pointer, where `at` is the caret place nearest
    /// to it: the one before the caret when the pointer is on its side.
    pub(super) fn under_pointer(&mut self, x: f32, at: usize) -> usize {
        let Some(mut position) = self.position() else {
            return at;
        };
        let rtl = self.rtl();
        let Some(a) = &self.active else {
            return at;
        };
        let text = a.buffer.text();
        if at == 0 || text[..at].ends_with('\n') {
            return at;
        }
        let before = previous_grapheme(text, at);
        position.offset = a.utf16(at) as usize;
        position.affinity = a.affinity;
        match self.doc.caret(&position) {
            Some(caret) if (x < caret.x) != rtl => before,
            _ => at,
        }
    }

    /// A press in the text area. True when a drag may follow.
    pub fn press(&mut self, x: f32, y: f32, clicks: u32, shift: bool) -> bool {
        self.drag = None;
        let row = self.row_at(y);
        let Some((row, ..)) = row.filter(|_| self.in_row_box(x)) else {
            self.blur();
            return false;
        };
        let chip = self
            .chips(&row)
            .into_iter()
            .flatten()
            .find(|c| inside(c.area, x, y));
        if let Some(chip) = chip {
            // The chip is a control of its own: the cell is left.
            self.blur();
            self.out.push(Out::SpeakerClick {
                row,
                area: chip.area,
            });
            return false;
        }
        let column = self.column_at(x);
        self.press_in(&row, column, At { page: 0, x, y }, clicks, shift)
    }

    /// A press on the cell of `row` in `column`. True when a drag may follow.
    pub fn press_in(&mut self, row: &str, column: usize, at: At, clicks: u32, shift: bool) -> bool {
        self.drag = None;
        let extend = shift
            && self.focused
            && self
                .active
                .as_ref()
                .is_some_and(|a| a.row == row && a.column == column);
        // The cell shows the buffer's text if it is the active one.
        let Some((offset, affinity)) = self.offset_in(row, column, at) else {
            return false;
        };
        if extend {
            let anchor = self.active.as_ref().map_or(0, |a| a.anchor);
            self.select(anchor, offset, affinity);
            self.drag = Some(Drag {
                grain: Grain::Char,
                origin: anchor..anchor,
            });
            return true;
        }
        if !self.activate(row, column, offset, offset) {
            return false;
        }
        // Keeping the keyboard: the press took it from the sink for a moment.
        self.out.push(Out::Grab);
        let grain = match clicks {
            0 | 1 => Grain::Char,
            2 => Grain::Word,
            _ => Grain::Line,
        };
        let mut head = self.active.as_ref().map_or(0, |a| a.head);
        if grain != Grain::Char {
            head = self.under_pointer(at.x, head);
        }
        let origin = self.unit(grain, head);
        if grain == Grain::Char {
            self.select(head, head, affinity);
        } else {
            self.select(origin.start, origin.end, Affinity::Upstream);
        }
        self.drag = Some(Drag { grain, origin });
        true
    }

    /// The pointer moved with the button down.
    pub fn drag_to(&mut self, x: f32, y: f32) {
        self.drag_at(At { page: 0, x, y });
    }

    pub fn drag_at(&mut self, pointer: At) {
        let Some(drag) = self.drag.clone() else {
            return;
        };
        let Some(a) = &self.active else {
            return;
        };
        let (row, column) = (a.row.clone(), a.column);
        let Some((at, affinity)) = self.offset_in(&row, column, pointer) else {
            return;
        };
        let unit = self.unit(drag.grain, at);
        let (anchor, head) = match drag.grain {
            Grain::Char => (drag.origin.start, at),
            _ if unit.start < drag.origin.start => (drag.origin.end, unit.start),
            _ => (drag.origin.start, unit.end.max(drag.origin.end)),
        };
        if self
            .active
            .as_ref()
            .is_some_and(|a| a.anchor != anchor || a.head != head)
        {
            self.select(anchor, head, affinity);
        }
    }

    pub fn release(&mut self) {
        self.drag = None;
    }

    pub fn dragging(&self) -> bool {
        self.drag.is_some()
    }

    /// A right click: the column it hit, and whether it was on the text.
    /// The third value is the marked word under the pointer, which is then the selection.
    pub fn context(&mut self, x: f32, y: f32) -> Option<(CellRef, bool, Option<Pointed>)> {
        let (row, ..) = self.row_at(y).filter(|_| self.in_row_box(x))?;
        let column = self.column_at(x);
        let view = self.doc.cell_view(&row, column)?;
        let in_text = x >= view.x - 0.5
            && x <= view.x + view.width + 0.5
            && y >= view.y
            && y <= view.y + view.height;
        let cell = CellRef {
            row: row.clone(),
            column,
        };
        if !in_text {
            return Some((cell, false, None));
        }
        let pointed = self.context_in(&row, column, At { page: 0, x, y });
        Some((cell, true, pointed))
    }

    /// A right click on a cell's text. It moves no caret and selects nothing:
    /// it only says what is under the pointer, for the menu to act on.
    pub fn context_in(&mut self, row: &str, column: usize, pointer: At) -> Option<Pointed> {
        let At { page, x, y } = pointer;
        let mark = self.marks(row, column).into_iter().find(|m| {
            self.rects_on(page, row, column, m.clone())
                .iter()
                .any(|r| inside(*r, x, y))
        });
        let range = match &mark {
            Some(mark) => mark.clone(),
            None => {
                let (at, _) = self.offset_in(row, column, pointer)?;
                at..at
            }
        };
        let text = self.doc.cell_text(row, column)?;
        let word = mark.and_then(|m| text.get(m)).map(str::to_owned);
        let (start, end) = match self.active.as_ref() {
            Some(a) if a.row == row && a.column == column => {
                normalized_offsets(a, range.start, range.end)
            }
            _ => (
                utf16_offset(text, range.start) as u32,
                utf16_offset(text, range.end) as u32,
            ),
        };
        Some(Pointed { start, end, word })
    }

    // ----- spelling --------------------------------------------------------

    /// The pointer moved without a button: which note is under it.
    pub fn hover(&mut self, x: f32, y: f32) {
        let note = self
            .row_at(y)
            .filter(|_| self.in_row_box(x))
            .and_then(|(row, ..)| {
                let column = self.column_at(x);
                self.note_at(&row, column, At { page: 0, x, y })
            });
        self.hover_note(note);
    }

    /// The same for a pointer over the cell of `over`, or over none.
    pub fn hover_in(&mut self, over: Option<(&str, usize, At)>) {
        let note = over.and_then(|(row, column, at)| self.note_at(row, column, at));
        self.hover_note(note);
    }

    pub(super) fn hover_note(&mut self, note: Option<CellRange>) {
        if note != self.hovered_note {
            self.hovered_note.clone_from(&note);
            self.out.push(Out::NoteHover(note));
        }
    }

    /// Whether a speaker chip is there: it is pressed, not typed into.
    pub fn over_chip(&mut self, x: f32, y: f32) -> bool {
        let Some((row, ..)) = self.row_at(y).filter(|_| self.in_row_box(x)) else {
            return false;
        };
        let mut chips = self.chips(&row).into_iter().flatten();
        chips.any(|c| inside(c.area, x, y))
    }

    /// The unclear word at a point of the document.
    pub fn unclear_at(&mut self, x: f32, y: f32) -> Option<Area> {
        let (row, ..) = self.row_at(y)?;
        let marks: Vec<(usize, u32, u32)> = self
            .unclear
            .iter()
            .filter(|m| m.block_id == row)
            .filter_map(|m| {
                Some((
                    self.setup.columns.iter().position(|c| *c == m.column)?,
                    m.start,
                    m.end,
                ))
            })
            .collect();
        marks.into_iter().find_map(|(column, start, end)| {
            self.rects16(&row, column, start, end)
                .into_iter()
                .find(|area| inside(*area, x, y))
        })
    }

    pub fn leave_hover(&mut self) {
        if self.hovered_note.take().is_some() {
            self.out.push(Out::NoteHover(None));
        }
    }

    pub(super) fn note_at(&mut self, row: &str, column: usize, pointer: At) -> Option<CellRange> {
        let At { page, x, y } = pointer;
        let buffer = match &self.active {
            Some(a) if a.row == row && a.column == column => a.buffer.clone(),
            _ => Buffer::from_runs(self.rows.get(row)?.cells.get(column)?),
        };
        if !(0..buffer.len()).any(|i| buffer.note_at(i)) {
            return None;
        }
        let (at, _) = self.offset_in(row, column, pointer)?;
        // The pointer is over the note only when it is inside its boxes.
        for probe in [at, previous_grapheme(buffer.text(), at)] {
            let Some(range) = buffer.note_range(probe) else {
                continue;
            };
            if self
                .rects_on(page, row, column, range.clone())
                .iter()
                .any(|r| inside(*r, x, y))
            {
                // Offsets of the content the app has (empty lines gone).
                let normalized = buffer.normalized();
                let at = |o: usize| utf16_offset(normalized.text(), buffer.normalized_offset(o)) as u32;
                return Some(CellRange {
                    row: row.to_owned(),
                    column,
                    start: at(range.start),
                    end: at(range.end),
                });
            }
        }
        None
    }

    // ----- where things are --------------------------------------------------
}
