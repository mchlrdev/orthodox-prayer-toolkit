//! Changing the cell's text.

use super::*;

impl Editor {
    /// After every change of the buffer.
    pub(super) fn edited(&mut self) {
        self.follow = None;
        let Some(a) = self.active.as_mut() else {
            return;
        };
        a.dirty = true;
        a.touched = true;
        a.goal_x = None;
        a.affinity = Affinity::Downstream;
        self.idle_generation += 1;
        let cell = CellRef {
            row: a.row.clone(),
            column: a.column,
        };
        let runs = a.buffer.runs();
        self.set_uncommitted(true);
        let line_mode = self.rows.get(&cell.row).is_some_and(|r| r.line_mode);
        self.out.push(Out::Pending {
            cell,
            runs,
            generation: self.idle_generation,
            prayer: self.prayer.clone(),
            line_mode,
        });
        self.refresh_active();
        self.reveal_caret();
    }

    pub(super) fn replace(&mut self, range: Range<usize>, text: &str, kind: EditKind) {
        let Some(a) = self.active.as_mut() else {
            return;
        };
        if range.is_empty() && text.is_empty() {
            return;
        }
        let before = a.snapshot();
        // Typing over a selection is a step of its own.
        if !range.is_empty() && kind == EditKind::Typing {
            a.history.seal();
        }
        a.history.record(kind, before);
        let start = range.start;
        a.buffer.replace(range, text);
        a.anchor = start + text.len();
        a.head = a.anchor;
        self.typing = true;
        self.edited();
    }

    /// Replaces the selection.
    pub(super) fn insert(&mut self, text: &str) {
        let Some(a) = self.active.as_mut() else {
            return;
        };
        if let Some(c) = a.composing.take() {
            self.set_composition_shown(false);
            self.replace(c.range, text, EditKind::Typing);
            return;
        }
        let range = a.selection();
        let kind = if text.contains('\n') {
            EditKind::Other
        } else {
            EditKind::Typing
        };
        self.replace(range, text, kind);
    }

    /// Text the keyboard (or input method) types.
    pub fn text_input(&mut self, text: &str) {
        if !self.focused || text.chars().all(|c| c.is_control() && c != '\n') {
            return;
        }
        self.insert(text);
    }

    /// The input method's marked text; empty or not composing ends it.
    pub fn composition(&mut self, composing: bool, text: &str) {
        let Some(a) = self.active.as_mut() else {
            return;
        };
        if composing && !text.is_empty() {
            let range = a
                .composing
                .as_ref()
                .map_or(a.selection(), |c| c.range.clone());
            a.anchor = range.start;
            a.head = range.end;
            a.composing = Some(Composing {
                range,
                text: text.to_owned(),
            });
        } else if a.composing.take().is_none() {
            return;
        }
        self.set_composition_shown(true);
        self.touch_active();
        self.reveal_caret();
    }

    pub fn paste(&mut self, text: &str) {
        // A vertical tab is a line break (Word's clipboard); other control
        // characters would break the Word export.
        let text = text.replace("\r\n", "\n").replace(['\r', '\u{b}'], "\n");
        let text = text.replace(|c: char| c < ' ' && c != '\n' && c != '\t', "");
        if text.is_empty() || !self.focused {
            return;
        }
        let Some(range) = self.active.as_ref().map(Active::selection) else {
            return;
        };
        self.replace(range, &text, EditKind::Other);
    }

    pub fn copy(&mut self) {
        let text = self.selection_text();
        if !text.is_empty() {
            self.out.push(Out::Copy(text));
        }
    }

    pub fn cut(&mut self) {
        let text = self.selection_text();
        if text.is_empty() {
            return;
        }
        self.out.push(Out::Copy(text));
        let Some(range) = self.active.as_ref().map(Active::selection) else {
            return;
        };
        self.replace(range, "", EditKind::Other);
    }

    pub fn select_all(&mut self) {
        let Some(len) = self.active.as_ref().map(|a| a.buffer.len()) else {
            return;
        };
        self.select(0, len, Affinity::Downstream);
    }

    pub(super) fn range_in_normalized(&self) -> Option<CellRange> {
        let a = self.active.as_ref()?;
        let range = a.selection();
        let (start, end) = normalized_offsets(a, range.start, range.end);
        Some(CellRange {
            row: a.row.clone(),
            column: a.column,
            start,
            end,
        })
    }

    /// Mod+Shift+M: nothing for a caret, or across the lines of a verse.
    pub fn toggle_note(&mut self) {
        let Some(a) = &self.active else {
            return;
        };
        if a.selection().is_empty() {
            return;
        }
        let Some(range) = self.range_in_normalized() else {
            return;
        };
        self.flush();
        self.out.push(Out::ToggleNote(range));
    }

    /// Only white space: the placeholder shows, and the edges are the caret.
    pub(super) fn blank(&self) -> bool {
        self.active.as_ref().is_some_and(|a| a.buffer.is_blank())
    }

    /// Backspace at the start (or Delete at the end) of a cell.
    pub(super) fn at_edge(&self, backward: bool) -> bool {
        let Some(a) = &self.active else {
            return false;
        };
        if a.buffer.is_blank() {
            return true;
        }
        if !a.selection().is_empty() {
            return false;
        }
        let rest = if backward {
            &a.buffer.text()[..a.head]
        } else {
            &a.buffer.text()[a.head..]
        };
        rest.chars().all(|c| c == '\n')
    }

    pub(super) fn delete(&mut self, backward: bool, unit: Unit) {
        let Some(a) = &self.active else {
            return;
        };
        let (selected, head) = (a.selection(), a.head);
        // Measuring the line lays the cell out, so ask before the text.
        let line_edge = (unit == Unit::Line).then(|| self.line_edge(!backward));
        let Some(a) = &self.active else {
            return;
        };
        let text = a.buffer.text();
        let range = if !selected.is_empty() {
            selected
        } else {
            match unit {
                Unit::Char if backward => backspace_start(text, head)..head,
                Unit::Char => head..next_grapheme(text, head),
                Unit::Word if backward => self.word_left(head)..head,
                Unit::Word => head..self.word_right(head),
                Unit::Line => {
                    let edge = match line_edge.unwrap_or(head) {
                        // At the line's edge already: the break itself goes.
                        e if e == head && backward => previous_grapheme(text, head),
                        e if e == head => next_grapheme(text, head),
                        e => e,
                    };
                    edge.min(head)..edge.max(head)
                }
            }
        };
        self.replace(range, "", EditKind::Deleting);
    }

    // ----- moving the caret ------------------------------------------------

    pub(super) fn undo_redo(&mut self, redo: bool) {
        let Some(a) = self.active.as_mut() else {
            return;
        };
        if a.dirty {
            // The cell's own typing, as a browser undoes it.
            let now = a.snapshot();
            let back = if redo {
                a.history.redo(now)
            } else {
                a.history.undo(now)
            };
            let Some(back) = back else {
                return;
            };
            a.buffer = back.buffer;
            a.anchor = back.anchor;
            a.head = back.head;
            self.edited();
            return;
        }
        // The session's history. The cell keeps the keys: what it holds is
        // committed, so it takes the restored text.
        let column = a.column;
        self.leave();
        self.follow = Some(column);
        self.out.push(if redo { Out::Redo } else { Out::Undo });
    }

    // ----- keys ------------------------------------------------------------
}
