//! Taking in what the app sends: rows typeset and placed.

use super::*;

impl Editor {
    pub(super) fn style(&self, kind: &str, column: usize) -> CellStyle {
        self.setup
            .styles
            .get(kind)
            .and_then(|s| s.get(column))
            .cloned()
            .unwrap_or_else(|| CellStyle {
                font: "Source Serif 4".into(),
                size: 16.0,
                pitch: 16.0 * 1.55,
                run: crate::protocol::RunStyle {
                    weight: 400,
                    color: "base".into(),
                    ..Default::default()
                },
                note_color: "accent".into(),
                ..Default::default()
            })
    }

    /// The kernel's cell for `runs` ([`compose`] has the text rules). The
    /// speaker is a chip of the shell's, which only takes room.
    pub(super) fn typeset_cell(&self, data: &RowData, column: usize, runs: &[Run]) -> Option<Cell> {
        if let Some(book) = self.doc.book() {
            let printed = print_row(book.input(), &data.id)?.row.cells.get(column)?;
            return Some(typed_cell(printed.as_ref()?, runs));
        }
        let spans = runs.iter().map(|run| Span {
            text: &run.v,
            note: run.t == RunKind::Note,
            ..Span::default()
        });
        let chip = data.speakers.get(column).and_then(Option::as_ref);
        let around = Around {
            first_indent: chip.map_or(0.0, |c| c.inset),
            ..Around::default()
        };
        Some(compose(&self.style(&data.kind, column), spans, around))
    }

    /// The extra room the app asked for above and under a row's text.
    pub fn room(&self, id: &str) -> (f32, f32) {
        self.rows.get(id).map_or((0.0, 0.0), |data| {
            (
                data.head.clamp(0.0, 20_000.0),
                data.tail.clamp(0.0, 20_000.0),
            )
        })
    }

    pub(super) fn typeset_row(&self, data: &RowData) -> Row {
        let (head, tail) = self.room(&data.id);
        Row {
            id: data.id.clone(),
            before: ROW_PADDING + head,
            after: ROW_PADDING + tail,
            marker: self.style(&data.kind, 0).marker,
            cells: (0..self.setup.columns.len())
                .map(|column| {
                    let runs = data.cells.get(column).map_or(&[][..], Vec::as_slice);
                    self.typeset_cell(data, column, runs)
                })
                .collect(),
            ..Row::default()
        }
    }

    pub(super) fn columns_of(geometry: &Geometry, count: usize) -> Vec<Column> {
        (0..count.max(1))
            .map(|i| {
                let pad = geometry.cells.get(i).copied().unwrap_or_default();
                let (x, width) = if geometry.split {
                    (
                        geometry.row_left + i as f32 * geometry.column_width,
                        geometry.column_width,
                    )
                } else {
                    (geometry.row_left, geometry.row_width)
                };
                Column {
                    x: x + pad.padding_left,
                    width: (width - pad.padding_left - pad.padding_right).max(1.0),
                }
            })
            .collect()
    }

    /// Takes a change from the app.
    pub fn update(&mut self, update: Update) {
        let mut everything = false;
        if let Some(prayer) = update.prayer
            && prayer != self.prayer
        {
            // Ids like "v1" repeat: nothing is carried over. Pending typing is
            // committed first, under the Prayer it was typed into.
            self.leave();
            self.drop_active();
            self.pending_focus = None;
            self.follow = None;
            self.rows.clear();
            self.order.clear();
            self.prayer = prayer;
            everything = true;
        }
        if let Some(setup) = update.setup {
            if setup.columns != self.setup.columns {
                self.leave();
                self.drop_active();
            }
            self.setup = setup;
            everything = true;
        }
        if let Some(geometry) = update.geometry
            && geometry != self.geometry
        {
            self.geometry = geometry;
            everything = true;
        }
        let columns = Self::columns_of(&self.geometry, self.setup.columns.len());
        if columns != self.doc.columns() {
            self.doc.set_columns(columns);
        }

        let before = (self.follow.is_some() && (!update.rows.is_empty() || update.order.is_some()))
            .then(|| (self.rows.clone(), self.order.clone()));

        let mut changed = Vec::new();
        for mut data in update.rows {
            let id = data.id.clone();
            if self.active.as_ref().is_some_and(|a| a.row == id) {
                self.adopt(&mut data);
            }
            self.rows.insert(id.clone(), data);
            changed.push(id);
        }
        let reorder = update.order.is_some();
        if let Some(order) = update.order {
            self.order = order;
            let live: HashSet<&String> = self.order.iter().collect();
            self.rows.retain(|id, _| {
                let keep = live.contains(id);
                if !keep {
                    self.dirty_rows.insert(id.clone());
                }
                keep
            });
            if self
                .active
                .as_ref()
                .is_some_and(|a| !self.rows.contains_key(&a.row))
            {
                self.drop_active();
            }
        }

        // A new order alone (a split, a join, a move) typesets only what
        // changed; the document keeps the other rows.
        let reordered = reorder && !everything && {
            let rows: Vec<Row> = changed
                .iter()
                .filter_map(|id| self.rows.get(id))
                .map(|data| self.typeset_row(data))
                .collect();
            self.set_composition_shown(false);
            self.doc.set_order(&self.order, rows).is_ok()
        };

        if reordered {
            self.refresh_active();
            // The drawing and accessibility boxes are relative to the row.
            // A pure move still needs a frame to place them at the new tops.
            self.dirty_rows.extend(changed);
            if self.dirty_rows.is_empty()
                && let Some(id) = self.order.first()
            {
                self.dirty_rows.insert(id.clone());
            }
        } else if everything || reorder {
            let mut rows: Vec<Row> = Vec::with_capacity(self.order.len());
            for id in &self.order {
                let Some(data) = self.rows.get(id) else {
                    continue;
                };
                rows.push(self.typeset_row(data));
            }
            self.set_composition_shown(false);
            let _ = self.doc.set_input(DocumentInput {
                version: INPUT_VERSION,
                rows,
            });
            self.refresh_active();
            self.dirty_rows.extend(self.order.iter().cloned());
        } else {
            for id in changed {
                let Some(data) = self.rows.get(&id) else {
                    continue;
                };
                let row = self.typeset_row(data);
                if self.doc.replace_row(row).is_ok() {
                    if self.active.as_ref().is_some_and(|a| a.row == id) {
                        self.refresh_active();
                    }
                    self.dirty_rows.insert(id);
                }
            }
        }

        if let Some((rows, order)) = before {
            self.land(&rows, &order);
        }
        if let Some((row, column, start, end)) = self.pending_focus.take() {
            self.focus_cell(&row, &column, start, end);
        }
    }

    /// The app is about to take a step the keys here did not ask for (the menu,
    /// the key with the focus elsewhere): it shows its place all the same.
    pub fn follow_step(&mut self) {
        self.follow = Some(self.active.as_ref().map_or(0, |a| a.column));
    }

    /// The step brought no text: a later change from elsewhere is not it.
    pub fn unfollow(&mut self) {
        self.follow = None;
    }

    /// The session's Undo or Redo arrived: the caret goes to the end of what
    /// the step changed (a cell, a Block that came or went), and into view.
    /// Nothing different yet (an earlier commit coming back): it waits.
    pub(super) fn land(&mut self, rows: &HashMap<String, RowData>, order: &[String]) {
        let Some(column) = self.follow else {
            return;
        };
        let text = |data: &RowData, column: usize| {
            data.cells
                .get(column)
                .map(|runs| Buffer::from_runs(runs).text().to_owned())
                .unwrap_or_default()
        };
        let here = |id: &&String| self.rows.contains_key(*id);
        // The row, its column, and the place (none: the end).
        let cell = self.order.iter().find_map(|id| {
            let now = self.rows.get(id)?;
            let Some(was) = rows.get(id) else {
                return Some((id.clone(), column, None));
            };
            let at = std::iter::once(column)
                .chain(0..now.cells.len())
                .find(|&c| was.cells.get(c) != now.cells.get(c))?;
            let (old, new) = (text(was, at), text(now, at));
            Some((id.clone(), at, (old != new).then(|| changed_end(&old, &new))))
        });
        let gone = || {
            let at = order.iter().position(|id| !self.rows.contains_key(id))?;
            let near = order[..at].iter().rev().find(here).or_else(|| order[at..].iter().find(here))?;
            Some((near.clone(), column, None))
        };
        // Kind or speaker alone.
        let other = || {
            let id = self.order.iter().find(|&id| rows.get(id) != self.rows.get(id))?;
            Some((id.clone(), column, None))
        };
        let moved = order != self.order.as_slice();
        let Some((row, column, place)) = cell.or_else(gone).or_else(other) else {
            if moved {
                self.follow = None;
                self.reveal_caret();
            }
            return;
        };
        self.follow = None;
        let Some(runs) = self.rows.get(&row).and_then(|data| data.cells.get(column)) else {
            return;
        };
        let end = Buffer::from_runs(runs).text().len();
        // Changed in form only, under the caret: it stays.
        let stays = place.is_none()
            && self.active.as_ref().is_some_and(|a| a.row == row && a.column == column);
        let at = match &self.active {
            Some(a) if stays => a.head,
            _ => place.unwrap_or(end),
        };
        if self.activate(&row, column, at, at) {
            self.reveal_caret();
        }
    }

    /// Takes the print view's input. `prayer` names the Prayer and edition,
    /// `columns` are the column keys, `names` what they are called, `lines` the
    /// rows that hold verse lines.
    pub fn update_pages(
        &mut self,
        prayer: &str,
        columns: &[String],
        names: &[String],
        lines: &HashSet<String>,
        input: PrintInput,
    ) -> Result<(), prayer_pdf::Error> {
        if self.prayer != prayer || self.setup.columns != columns {
            self.leave();
            self.drop_active();
            self.pending_focus = None;
            self.rows.clear();
            self.prayer = prayer.to_owned();
            self.setup.columns = columns.to_vec();
        }
        self.setup.names = names.to_vec();
        let before = self.follow.is_some().then(|| (self.rows.clone(), self.order.clone()));
        self.order.clear();
        let mut live = HashSet::new();
        for mut data in rows_of(&input, lines) {
            let id = data.id.clone();
            if self.active.as_ref().is_some_and(|a| a.row == id) {
                self.adopt(&mut data);
            }
            self.order.push(id.clone());
            live.insert(id.clone());
            self.rows.insert(id, data);
        }
        self.rows.retain(|id, _| live.contains(id));
        if self.active.as_ref().is_some_and(|a| !live.contains(&a.row)) {
            self.drop_active();
        }
        self.set_composition_shown(false);
        let Some(book) = self.doc.book_mut() else {
            return Ok(());
        };
        if let Err(error) = book.set(input) {
            // Nothing of the text stands on the empty page.
            if !matches!(error, prayer_pdf::Error::Input(_)) {
                self.leave();
                self.drop_active();
                self.order.clear();
                self.rows.clear();
            }
            return Err(error);
        }
        // What is typed and not yet the app's lies over its text again.
        self.refresh_active();
        self.hold_row();
        self.dirty_rows.extend(self.order.iter().cloned());
        if let Some((rows, order)) = before {
            self.land(&rows, &order);
        }
        if let Some((row, column, start, end)) = self.pending_focus.take() {
            self.focus_cell(&row, &column, start, end);
        }
        Ok(())
    }

    /// New content for the cell being typed in. The app's wins unless the user
    /// typed since (the next commit carries that).
    pub(super) fn adopt(&mut self, data: &mut RowData) {
        let Some(active) = self.active.as_mut() else {
            return;
        };
        let Some(runs) = data.cells.get(active.column) else {
            return;
        };
        let incoming = Buffer::from_runs(runs);
        if incoming.normalized() == active.buffer.normalized() || active.dirty {
            return;
        }
        active.buffer = incoming;
        active.anchor = floor_char(active.buffer.text(), active.anchor);
        active.head = floor_char(active.buffer.text(), active.head);
        active.history = History::default();
        active.touched = false;
        active.composing = None;
    }
}
