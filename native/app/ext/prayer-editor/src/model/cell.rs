//! The cell holding the caret: entering, leaving, committing and reporting it.

use super::*;

impl Editor {
    /// Puts the buffer of the active cell into the typeset document.
    pub(super) fn refresh_active(&mut self) {
        let Some(active) = &self.active else {
            return;
        };
        let (row, column) = (active.row.clone(), active.column);
        let runs = active.buffer.runs();
        let Some(data) = self.rows.get(&row) else {
            return;
        };
        let Some(cell) = self.typeset_cell(data, column, &runs) else {
            return;
        };
        let _ = self.doc.set_cell(&row, column, Some(cell));
        self.set_composition_shown(true);
        self.doc.settle();
        self.dirty_rows.insert(row);
    }

    pub(super) fn set_composition_shown(&mut self, shown: bool) {
        let composition = self.active.as_ref().and_then(|a| {
            let c = a.composing.as_ref()?;
            Some(Composition {
                row: a.row.clone(),
                column: a.column,
                range: a.utf16(c.range.start) as usize..a.utf16(c.range.end) as usize,
                text: c.text.clone(),
            })
        });
        let _ = self.doc.set_composition(composition.filter(|_| shown));
    }

    /// The row being typed in keeps a line on the pages while it is blank.
    pub(super) fn hold_row(&mut self) {
        let row = self.active.as_ref().map(|a| a.row.clone());
        self.doc.hold_blank(row.as_deref());
        self.doc.settle();
    }

    // ----- commits, focus --------------------------------------------------

    pub(super) fn set_uncommitted(&mut self, value: bool) {
        if self.uncommitted != value {
            self.uncommitted = value;
            self.out.push(Out::Uncommitted(value));
        }
    }

    pub(super) fn commit(&mut self, focused: bool) {
        let Some(active) = self.active.as_mut() else {
            return;
        };
        if !active.dirty {
            return;
        }
        active.dirty = false;
        let cell = CellRef {
            row: active.row.clone(),
            column: active.column,
        };
        let runs = active.buffer.normalized().runs();
        let line_mode = self.rows.get(&cell.row).is_some_and(|r| r.line_mode);
        self.out.push(Out::Commit {
            cell,
            runs,
            focused,
            generation: self.idle_generation,
            prayer: self.prayer.clone(),
            line_mode,
        });
        self.set_uncommitted(false);
    }

    /// The app took the pending text of `generation` itself.
    pub fn committed(&mut self, generation: u64) {
        if generation == self.idle_generation
            && let Some(a) = self.active.as_mut()
            && a.dirty
        {
            a.dirty = false;
            self.set_uncommitted(false);
        }
    }

    /// Commits pending typing without leaving the cell.
    pub fn flush(&mut self) {
        self.commit(true);
    }

    /// The user paused.
    pub fn idle(&mut self, generation: u64) {
        if generation == self.idle_generation
            && self.active.as_ref().is_some_and(|a| !a.composing())
        {
            self.commit(true);
        }
    }

    /// The end of editing a cell: commits, and the cell shows what the app
    /// will store.
    pub(super) fn leave(&mut self) {
        // A composition in progress is committed, as a browser's blur does.
        if let Some(text) = self
            .active
            .as_ref()
            .and_then(|a| a.composing.as_ref().map(|c| c.text.clone()))
        {
            self.insert(&text);
        }
        self.commit(false);
        let Some(active) = self.active.as_mut() else {
            return;
        };
        active.history = History::default();
        if !active.touched {
            return;
        }
        active.touched = false;
        let normalized = active.buffer.normalized();
        active.anchor = active.buffer.normalized_offset(active.anchor);
        active.head = active.buffer.normalized_offset(active.head);
        active.buffer = normalized;
        let (row, column, runs) = (active.row.clone(), active.column, active.buffer.runs());
        if let Some(data) = self.rows.get_mut(&row)
            && let Some(cell) = data.cells.get_mut(column)
        {
            *cell = runs;
        }
        self.refresh_active();
    }

    pub(super) fn drop_active(&mut self) {
        if self.active.take().is_some() {
            self.hold_row();
            self.set_uncommitted(false);
            self.out.push(Out::Focus(None));
        }
        self.drag = None;
    }

    pub fn focus_gained(&mut self) {
        if self.focused {
            return;
        }
        self.focused = true;
        self.touch_active();
        self.report_focus();
    }

    pub fn focus_lost(&mut self) {
        if !self.focused {
            return;
        }
        self.leave();
        self.follow = None;
        self.focused = false;
        self.typing = false;
        self.drag = None;
        self.touch_active();
        self.out.push(Out::Focus(None));
    }

    pub(super) fn report_focus(&mut self) {
        if let Some(a) = &self.active {
            self.out.push(Out::Focus(Some(CellRef {
                row: a.row.clone(),
                column: a.column,
            })));
        }
    }

    pub(super) fn touch_active(&mut self) {
        if let Some(a) = &self.active {
            self.dirty_rows.insert(a.row.clone());
        }
    }

    /// The view scrolled: selected text is said again, with where it is now.
    pub fn selection_moved(&mut self) {
        if self
            .active
            .as_ref()
            .is_some_and(|a| !a.selection().is_empty())
        {
            self.selection_sent = None;
            self.report_selection();
        }
    }

    pub(super) fn report_selection(&mut self) {
        let now = self.active.as_ref().filter(|_| self.focused).map(|a| {
            let range = a.selection();
            // Offsets and text of the content the app has (empty lines gone),
            // as for Split.
            let (start, end, text) = normalized_selection(a, range.clone());
            Selected {
                range: CellRange {
                    row: a.row.clone(),
                    column: a.column,
                    start,
                    end,
                },
                over_note: a.buffer.over_note(range),
                text,
            }
        });
        if now != self.selection_sent {
            self.selection_sent.clone_from(&now);
            self.out.push(Out::Selection(now));
        }
    }

    /// Moves the caret into a cell, committing the one it leaves.
    pub(super) fn activate(&mut self, row: &str, column: usize, anchor: usize, head: usize) -> bool {
        let same = self
            .active
            .as_ref()
            .is_some_and(|a| a.row == row && a.column == column);
        if !same {
            let Some(data) = self.rows.get(row) else {
                return false;
            };
            let Some(runs) = data.cells.get(column) else {
                return false;
            };
            let buffer = Buffer::from_runs(runs);
            self.leave();
            self.touch_active();
            self.active = Some(Active {
                row: row.to_owned(),
                column,
                buffer,
                anchor: 0,
                head: 0,
                affinity: Affinity::Downstream,
                goal_x: None,
                history: History::default(),
                dirty: false,
                touched: false,
                composing: None,
            });
            self.hold_row();
            if self.focused {
                self.report_focus();
            }
        }
        if !self.focused {
            self.focused = true;
            self.out.push(Out::Grab);
            self.report_focus();
        }
        self.select(anchor, head, Affinity::Downstream);
        true
    }

    /// Sets the selection in the active cell.
    pub(super) fn select(&mut self, anchor: usize, head: usize, affinity: Affinity) {
        let Some(a) = self.active.as_mut() else {
            return;
        };
        let text = a.buffer.text();
        a.anchor = floor_char(text, anchor);
        a.head = floor_char(text, head);
        a.affinity = affinity;
        a.goal_x = None;
        a.history.seal();
        self.follow = None;
        self.typing = false;
        self.dirty_rows.insert(a.row.clone());
    }

    /// The app puts the caret somewhere. Offsets are UTF-16 in the app's
    /// content (empty lines gone); -1 is the end.
    pub fn focus_cell(&mut self, row: &str, column: &str, start: i64, end: i64) {
        let Some(index) = self.setup.columns.iter().position(|c| c == column) else {
            return;
        };
        if !self.rows.contains_key(row) {
            // Its row is still on the way (a split, an added block).
            self.pending_focus = Some((row.to_owned(), column.to_owned(), start, end));
            return;
        }
        let Some(runs) = self.rows[row].cells.get(index) else {
            return;
        };
        // The cell being typed in keeps empty lines the app's content lacks:
        // the app's offsets land in the normalized text, then in the buffer.
        let buffer = match &self.active {
            Some(a) if a.row == row && a.column == index => a.buffer.clone(),
            _ => Buffer::from_runs(runs),
        };
        let normalized = buffer.normalized();
        let at = |offset: i64| {
            if offset < 0 {
                buffer.len()
            } else {
                let byte = utf8_offset(normalized.text(), offset as usize);
                buffer.raw_offset(byte)
            }
        };
        let (anchor, head) = (at(start), at(end));
        self.focused = false;
        if self.activate(row, index, anchor, head) {
            self.reveal_caret();
        }
    }

    pub fn blur(&mut self) {
        if self.focused {
            self.out.push(Out::Blur);
        }
        self.focus_lost();
    }

    pub fn selection_text(&self) -> String {
        self.active
            .as_ref()
            .map_or_else(String::new, |a| a.buffer.text()[a.selection()].to_owned())
    }

    // ----- editing ---------------------------------------------------------
}
