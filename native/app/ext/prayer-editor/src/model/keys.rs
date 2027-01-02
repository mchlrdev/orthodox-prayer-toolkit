//! What each key does.

use super::*;

impl Editor {
    /// A named key or a shortcut. `key` is the DOM's `KeyboardEvent.key`.
    /// False when the key is not the editor's.
    pub fn key(&mut self, key: &str, m: Mods) -> bool {
        let composing = self.active.as_ref().is_some_and(Active::composing);
        if !self.focused || self.active.is_none() || composing {
            return false;
        }
        let shift = m.shift;
        let mac = self.mac;
        // The modifier of shortcuts, and of moving by words.
        let primary = if mac { m.platform } else { m.control };
        let word = if mac { m.alt } else { m.control };
        match key {
            "Enter" => {
                if shift {
                    self.insert("\n");
                } else if (m.control || m.platform) && !m.alt {
                    if let Some(range) = self.range_in_normalized() {
                        self.flush();
                        self.out.push(Out::Spill(range));
                    }
                } else if m.alt {
                    self.insert("\n");
                } else if let Some(range) = self.range_in_normalized() {
                    self.flush();
                    self.out.push(Out::Split(range));
                }
            }
            "Backspace" | "Delete" => {
                let backward = key == "Backspace";
                let plain = !(m.alt || m.control || m.platform || shift);
                if plain && self.at_edge(backward) {
                    let cell = self.active.as_ref().map(|a| CellRef {
                        row: a.row.clone(),
                        column: a.column,
                    });
                    self.flush();
                    if let Some(cell) = cell {
                        self.out.push(if backward {
                            Out::MergePrevious(cell)
                        } else {
                            Out::MergeNext(cell)
                        });
                    }
                } else {
                    let unit = if word {
                        Unit::Word
                    } else if m.platform {
                        Unit::Line
                    } else {
                        Unit::Char
                    };
                    self.delete(backward, unit);
                }
            }
            "ArrowLeft" | "ArrowRight" => {
                let right = key == "ArrowRight";
                if mac && m.platform {
                    self.line_key(right != self.rtl(), shift);
                } else if word {
                    let forward = right != self.rtl();
                    let head = self.active.as_ref().map_or(0, |a| a.head);
                    let at = if forward {
                        self.word_right(head)
                    } else {
                        self.word_left(head)
                    };
                    self.move_to(at, Affinity::Downstream, shift);
                } else {
                    self.horizontal(right, shift);
                }
            }
            "ArrowUp" | "ArrowDown" => {
                let down = key == "ArrowDown";
                if mac && m.platform || !mac && m.control {
                    if mac {
                        let len = self.active.as_ref().map_or(0, |a| a.buffer.len());
                        self.move_to(if down { len } else { 0 }, Affinity::Downstream, shift);
                    } else {
                        self.paragraph(down, shift);
                    }
                } else if m.alt {
                    self.paragraph(down, shift);
                } else {
                    self.vertical(down, shift);
                }
            }
            "Home" | "End" => {
                let end = key == "End";
                if mac {
                    if shift {
                        let len = self.active.as_ref().map_or(0, |a| a.buffer.len());
                        self.move_to(if end { len } else { 0 }, Affinity::Downstream, true);
                    } else {
                        self.out.push(Out::ScrollEnd(end));
                    }
                } else if m.control {
                    let len = self.active.as_ref().map_or(0, |a| a.buffer.len());
                    self.move_to(if end { len } else { 0 }, Affinity::Downstream, shift);
                } else {
                    self.line_key(end, shift);
                }
            }
            "PageUp" | "PageDown" => {
                self.out
                    .push(Out::ScrollPage(if key == "PageUp" { -0.9 } else { 0.9 }));
            }
            "Tab" => self.tab(shift),
            _ => {
                let letter = key.to_lowercase();
                if primary && !m.alt {
                    match letter.as_str() {
                        "a" if !shift => self.select_all(),
                        "c" if !shift => self.copy(),
                        "x" if !shift => self.cut(),
                        "v" => self.out.push(Out::PasteRequest),
                        "z" => self.undo_redo(shift),
                        "y" if !mac && !shift => self.undo_redo(true),
                        "m" if shift => self.toggle_note(),
                        _ => return false,
                    }
                } else if mac && m.control && !m.alt && !m.platform {
                    return self.emacs(&letter, shift);
                } else {
                    return false;
                }
            }
        }
        true
    }

    /// The Control keys of macOS text fields.
    pub(super) fn emacs(&mut self, letter: &str, shift: bool) -> bool {
        match letter {
            "a" => self.paragraph(false, shift),
            "e" => self.paragraph(true, shift),
            "b" => self.horizontal(false, shift),
            "f" => self.horizontal(true, shift),
            "p" | "n" => {
                let movement = if letter == "n" {
                    Movement::Down
                } else {
                    Movement::Up
                };
                if let Some((head, affinity, goal)) = self.kernel_move(movement) {
                    self.move_to(head, affinity, shift);
                    if let Some(a) = self.active.as_mut() {
                        a.goal_x = goal;
                    }
                }
            }
            "h" => self.delete(true, Unit::Char),
            "d" => self.delete(false, Unit::Char),
            "k" => {
                let Some(a) = &self.active else {
                    return false;
                };
                let (text, head) = (a.buffer.text(), a.head);
                let end = text[head..].find('\n').map_or(text.len(), |i| head + i);
                let end = if end == head {
                    next_grapheme(text, head)
                } else {
                    end
                };
                self.replace(head..end, "", EditKind::Other);
            }
            _ => return false,
        }
        true
    }

    // ----- the pointer -----------------------------------------------------
}
