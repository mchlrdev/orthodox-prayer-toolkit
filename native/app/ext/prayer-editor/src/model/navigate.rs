//! Moving the caret.

use super::*;

impl Editor {
    pub(super) fn position(&self) -> Option<Position> {
        let a = self.active.as_ref()?;
        Some(Position {
            row: a.row.clone(),
            column: a.column,
            offset: a.utf16(a.head) as usize,
            affinity: a.affinity,
        })
    }

    /// The kernel's movement, kept inside the cell: `None` when it left it.
    pub(super) fn kernel_move(&mut self, movement: Movement) -> Option<(usize, Affinity, Option<f32>)> {
        let position = self.position()?;
        let goal = self.active.as_ref()?.goal_x;
        let moved = self.doc.move_caret(&position, movement, goal)?;
        if moved.position.row != position.row || moved.position.column != position.column {
            return None;
        }
        let a = self.active.as_ref()?;
        Some((
            utf8_offset(a.buffer.text(), moved.position.offset),
            moved.position.affinity,
            moved.goal_x,
        ))
    }

    pub(super) fn move_to(&mut self, head: usize, affinity: Affinity, extend: bool) {
        let Some(a) = &self.active else {
            return;
        };
        let anchor = if extend { a.anchor } else { head };
        self.select(anchor, head, affinity);
        self.reveal_caret();
    }

    pub(super) fn rtl(&self) -> bool {
        self.active.as_ref().is_some_and(|a| {
            let dir = match self.doc.book() {
                Some(book) => print_row(book.input(), &a.row)
                    .and_then(|r| r.row.cells.get(a.column)?.as_ref())
                    .map(|c| c.look.dir),
                None => self
                    .rows
                    .get(&a.row)
                    .map(|r| self.style(&r.kind, a.column).dir),
            };
            dir == Some(Dir::Rtl)
        })
    }

    pub(super) fn horizontal(&mut self, right: bool, extend: bool) {
        let Some(a) = &self.active else {
            return;
        };
        let selected = a.selection();
        if !extend && !selected.is_empty() {
            let to_end = right != self.rtl();
            let at = if to_end { selected.end } else { selected.start };
            return self.move_to(at, Affinity::Downstream, false);
        }
        let movement = if right {
            Movement::Right
        } else {
            Movement::Left
        };
        // At the cell's edge the caret stays, as in a browser's cell.
        if let Some((head, affinity, _)) = self.kernel_move(movement) {
            self.move_to(head, affinity, extend);
        }
    }

    pub(super) fn word_right(&self, at: usize) -> usize {
        let Some(a) = &self.active else {
            return at;
        };
        let text = a.buffer.text();
        if self.mac {
            text.unicode_word_indices()
                .map(|(i, w)| i + w.len())
                .find(|end| *end > at)
                .unwrap_or(text.len())
        } else {
            text.unicode_word_indices()
                .map(|(i, _)| i)
                .find(|start| *start > at)
                .unwrap_or(text.len())
        }
    }

    pub(super) fn word_left(&self, at: usize) -> usize {
        let Some(a) = &self.active else {
            return at;
        };
        a.buffer
            .text()
            .unicode_word_indices()
            .map(|(i, _)| i)
            .take_while(|start| *start < at)
            .last()
            .unwrap_or(0)
    }

    /// The start or end of the shown line the caret is on.
    pub(super) fn line_edge(&mut self, end: bool) -> usize {
        let movement = if end {
            Movement::LineEnd
        } else {
            Movement::LineStart
        };
        let head = self.active.as_ref().map_or(0, |a| a.head);
        self.kernel_move(movement).map_or(head, |(at, ..)| at)
    }

    pub(super) fn line_key(&mut self, end: bool, extend: bool) {
        let movement = if end {
            Movement::LineEnd
        } else {
            Movement::LineStart
        };
        if let Some((head, affinity, _)) = self.kernel_move(movement) {
            self.move_to(head, affinity, extend);
        }
    }

    /// The start or end of the line between breaks, stepping to the next one
    /// when already there.
    pub(super) fn paragraph(&mut self, down: bool, extend: bool) {
        let Some(a) = &self.active else {
            return;
        };
        let (text, head) = (a.buffer.text(), a.head);
        let at = if down {
            let from = if text[head..].starts_with('\n') {
                head + 1
            } else {
                head
            };
            text[from..].find('\n').map_or(text.len(), |i| from + i)
        } else {
            let to = if text[..head].ends_with('\n') {
                head - 1
            } else {
                head
            };
            text[..to].rfind('\n').map_or(0, |i| i + 1)
        };
        self.move_to(at, Affinity::Downstream, extend);
    }

    /// The line of the caret and the number of lines in the cell.
    pub(super) fn caret_line(&mut self) -> Option<(usize, usize)> {
        let position = self.position()?;
        self.doc.line_of(&position)
    }

    pub(super) fn caret_x(&mut self) -> Option<f32> {
        let position = self.position()?;
        self.doc.goal_x(&position)
    }

    pub(super) fn vertical(&mut self, down: bool, extend: bool) {
        let Some(a) = &self.active else {
            return;
        };
        let selected = a.selection();
        let collapsed = selected.is_empty();
        if !extend && !collapsed {
            let at = if down { selected.end } else { selected.start };
            self.move_to(at, Affinity::Downstream, false);
        }
        let Some((line, lines)) = self.caret_line() else {
            return;
        };
        let boundary = self.blank() || if down { line + 1 >= lines } else { line == 0 };
        let len = self.active.as_ref().map_or(0, |a| a.buffer.len());
        let edge = if down { len } else { 0 };
        if boundary {
            if !extend && collapsed && self.leave_vertically(down) {
                return;
            }
            return self.move_to(edge, Affinity::Downstream, extend);
        }
        let movement = if down { Movement::Down } else { Movement::Up };
        if let Some((head, affinity, goal)) = self.kernel_move(movement) {
            self.move_to(head, affinity, extend);
            if let Some(a) = self.active.as_mut() {
                a.goal_x = goal;
            }
        }
    }

    /// Up on the first line or Down on the last: into the neighbouring row, at
    /// the same x.
    pub(super) fn leave_vertically(&mut self, down: bool) -> bool {
        let Some(a) = &self.active else {
            return false;
        };
        let (row, column, goal) = (a.row.clone(), a.column, a.goal_x);
        let Some(index) = self.order.iter().position(|id| *id == row) else {
            return false;
        };
        let target = if down {
            index + 1
        } else {
            index.wrapping_sub(1)
        };
        let Some(target) = self.order.get(target).cloned() else {
            return false;
        };
        let Some(x) = goal.or_else(|| self.caret_x()) else {
            return false;
        };
        let offset = self.offset_on_line(&target, column, !down, x);
        if !self.activate(&target, column, 0, 0) {
            return false;
        }
        let at = self
            .active
            .as_ref()
            .map_or(0, |a| utf8_offset(a.buffer.text(), offset.0));
        self.select(at, at, offset.1);
        if let Some(a) = self.active.as_mut() {
            a.goal_x = Some(x);
        }
        self.reveal_caret();
        true
    }

    /// Where the caret lands on the first (or last) line of a cell at `x`.
    pub(super) fn offset_on_line(
        &mut self,
        row: &str,
        column: usize,
        last: bool,
        x: f32,
    ) -> (usize, Affinity) {
        let start = (0, Affinity::Downstream);
        let text = self
            .doc
            .cell_text(row, column)
            .unwrap_or_default()
            .to_owned();
        if is_blank(&text) {
            return start;
        }
        let Some(view) = self.doc.cell_view(row, column) else {
            return start;
        };
        let index = if last {
            view.lines.len().saturating_sub(1)
        } else {
            0
        };
        let Some(line) = view.lines.get(index) else {
            return start;
        };
        let on_line = view
            .pieces
            .iter()
            .filter(|p| p.baseline >= line.top && p.baseline <= line.top + line.height);
        let (left, right) = on_line.fold((f32::MAX, f32::MIN), |(l, r), p| {
            (l.min(view.x + p.x), r.max(view.x + p.x + p.width))
        });
        let end = (utf16_offset(&text, text.len()), Affinity::Downstream);
        if left > right {
            return if last { end } else { start };
        }
        let x = x.clamp(left, right);
        if !last && x <= left + 2.0 {
            return start;
        }
        if last && x >= right - 2.0 {
            return end;
        }
        match self.doc.hit_line(row, column, index, x) {
            Some(p) => (p.offset, p.affinity),
            None => end,
        }
    }

    /// Tab: the next cell, row by row.
    pub(super) fn tab(&mut self, back: bool) {
        let Some(a) = &self.active else {
            return;
        };
        let columns = self.setup.columns.len();
        let Some(index) = self.order.iter().position(|id| *id == a.row) else {
            return;
        };
        let at = index * columns + a.column;
        let next = if back {
            at.checked_sub(1)
        } else {
            (at + 1 < self.order.len() * columns).then_some(at + 1)
        };
        let Some(next) = next else {
            return self.blur();
        };
        let row = self.order[next / columns].clone();
        if self.activate(&row, next % columns, 0, 0) {
            self.reveal_caret();
        }
    }
}
