//! The text of the cell being typed in: plain text with note ranges, and the
//! undo steps of typing the app has not taken yet (a browser's native undo).
//! Offsets here are bytes.

use std::ops::Range;

use crate::protocol::{Run, RunKind};

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Buffer {
    text: String,
    /// One per byte: inside a note.
    note: Vec<bool>,
}

/// What an edit was, to group undo steps: a run of typing or of deleting is
/// one step.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EditKind {
    Typing,
    Deleting,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Snapshot {
    pub buffer: Buffer,
    pub anchor: usize,
    pub head: usize,
}

#[derive(Debug, Default)]
pub struct History {
    undo: Vec<Snapshot>,
    redo: Vec<Snapshot>,
    last: Option<EditKind>,
}

impl History {
    /// Call before an edit with the state it changes.
    pub fn record(&mut self, kind: EditKind, before: Snapshot) {
        let grouped = kind != EditKind::Other && self.last == Some(kind);
        if !grouped {
            self.undo.push(before);
        }
        self.redo.clear();
        self.last = Some(kind);
    }

    /// The caret moved: the next edit is its own step.
    pub fn seal(&mut self) {
        self.last = None;
    }

    pub fn undo(&mut self, now: Snapshot) -> Option<Snapshot> {
        let back = self.undo.pop()?;
        self.redo.push(now);
        self.last = None;
        Some(back)
    }

    pub fn redo(&mut self, now: Snapshot) -> Option<Snapshot> {
        let next = self.redo.pop()?;
        self.undo.push(now);
        self.last = None;
        Some(next)
    }

    pub fn can_redo(&self) -> bool {
        !self.redo.is_empty()
    }
}

impl Buffer {
    pub fn from_runs(runs: &[Run]) -> Self {
        let mut buffer = Self::default();
        for run in runs {
            buffer.text.push_str(&run.v);
            buffer
                .note
                .resize(buffer.text.len(), run.t == RunKind::Note);
        }
        buffer
    }

    pub fn text(&self) -> &str {
        &self.text
    }

    pub fn len(&self) -> usize {
        self.text.len()
    }

    pub fn is_empty(&self) -> bool {
        self.text.is_empty()
    }

    pub fn runs(&self) -> Vec<Run> {
        runs_of(&self.text, &self.note)
    }

    /// Is the byte at `at` inside a note?
    pub fn note_at(&self, at: usize) -> bool {
        self.note.get(at).copied().unwrap_or(false)
    }

    /// Does `range` overlap a note; a caret: is it inside one?
    pub fn over_note(&self, range: Range<usize>) -> bool {
        if range.is_empty() {
            range.start > 0 && self.note_at(range.start - 1) && self.note_at(range.start)
        } else {
            self.note[range].iter().any(|&n| n)
        }
    }

    /// The note around byte `at`.
    pub fn note_range(&self, at: usize) -> Option<Range<usize>> {
        if !self.note_at(at) {
            return None;
        }
        let mut start = at;
        while start > 0 && self.note[start - 1] {
            start -= 1;
        }
        let mut end = at;
        while end < self.note.len() && self.note[end] {
            end += 1;
        }
        Some(start..end)
    }

    /// Replaces `range`; the new text takes the note style of the first
    /// character it replaces, or of the character before the caret, as a
    /// browser does.
    pub fn replace(&mut self, range: Range<usize>, insert: &str) {
        let note = if range.is_empty() {
            range.start > 0 && self.note_at(range.start - 1)
        } else {
            self.note_at(range.start)
        };
        self.text.replace_range(range.clone(), insert);
        self.note
            .splice(range, std::iter::repeat_n(note, insert.len()));
    }

    /// The content as the app stores it: empty lines are gone (a browser cell
    /// loses them on serialization).
    pub fn normalized(&self) -> Self {
        let mut out = Self::default();
        let mut at = 0;
        for line in self.text.split('\n') {
            let end = at + line.len();
            if !line.is_empty() {
                if !out.text.is_empty() {
                    out.text.push('\n');
                    out.note.push(false);
                }
                out.text.push_str(line);
                out.note.extend_from_slice(&self.note[at..end]);
            }
            at = end + 1;
        }
        out
    }

    /// Where offset `at` lands in [`Self::normalized`].
    pub fn normalized_offset(&self, at: usize) -> usize {
        let mut kept = 0;
        let mut start = 0;
        for line in self.text.split('\n') {
            let end = start + line.len();
            if at <= end {
                let inside = at - start;
                return if line.is_empty() {
                    kept
                } else {
                    kept + usize::from(kept > 0) + inside
                };
            }
            if !line.is_empty() {
                kept += usize::from(kept > 0) + line.len();
            }
            start = end + 1;
        }
        kept
    }

    /// Where byte offset `at` of [`Self::normalized`] is in the cell's own text.
    /// The inverse of [`Self::normalized_offset`] up to dropped empty lines.
    pub fn raw_offset(&self, at: usize) -> usize {
        let mut kept = 0;
        let mut start = 0;
        let mut last = 0;
        for line in self.text.split('\n') {
            let end = start + line.len();
            if !line.is_empty() {
                if kept > 0 {
                    // The line break between two kept lines.
                    if at <= kept {
                        return last;
                    }
                    kept += 1;
                }
                if at <= kept + line.len() {
                    return start + (at - kept);
                }
                kept += line.len();
                last = end;
            }
            start = end + 1;
        }
        self.text.len()
    }

    /// Nothing to see: only white space (the placeholder shows).
    pub fn is_blank(&self) -> bool {
        is_blank(&self.text)
    }
}

pub fn is_blank(text: &str) -> bool {
    text.chars().all(|c| c.is_whitespace() || c == '\u{a0}')
}

/// Does the text have a line that is empty (one [`Buffer::normalized`] drops)?
pub fn has_empty_lines(text: &str) -> bool {
    text.contains("\n\n") || text.starts_with('\n') || text.ends_with('\n')
}

/// Text and note flags (one per byte) as runs.
pub fn runs_of(text: &str, note: &[bool]) -> Vec<Run> {
    let mut runs = Vec::new();
    let mut start = 0;
    for at in 1..=text.len() {
        if at == text.len() || note[at] != note[start] {
            runs.push(Run {
                t: if note[start] {
                    RunKind::Note
                } else {
                    RunKind::Text
                },
                v: text[start..at].to_owned(),
            });
            start = at;
        }
    }
    runs
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(t: RunKind, v: &str) -> Run {
        Run { t, v: v.to_owned() }
    }

    fn sample() -> Buffer {
        Buffer::from_runs(&[
            run(RunKind::Text, "Herr, "),
            run(RunKind::Note, "dreimal"),
            run(RunKind::Text, " erbarme"),
        ])
    }

    #[test]
    fn typing_takes_the_style_before_the_caret() {
        let mut b = sample();
        b.replace(13..13, "!");
        assert_eq!(b.runs()[1], run(RunKind::Note, "dreimal!"));
        b.replace(6..6, "x");
        assert_eq!(b.runs()[0], run(RunKind::Text, "Herr, x"));
    }

    #[test]
    fn replacing_takes_the_first_replaced_style() {
        let mut b = sample();
        b.replace(6..16, "nur");
        assert_eq!(
            b.runs(),
            vec![
                run(RunKind::Text, "Herr, "),
                run(RunKind::Note, "nur"),
                run(RunKind::Text, "barme"),
            ]
        );
    }

    #[test]
    fn empty_lines_are_dropped_and_offsets_follow() {
        let b = Buffer::from_runs(&[run(RunKind::Text, "a\n\nbc\n")]);
        assert_eq!(b.normalized().text(), "a\nbc");
        assert_eq!(b.normalized_offset(1), 1);
        assert_eq!(b.normalized_offset(2), 1);
        assert_eq!(b.normalized_offset(3), 2);
        assert_eq!(b.normalized_offset(4), 3);
        assert_eq!(b.normalized_offset(6), 4);
    }

    #[test]
    fn raw_offsets_undo_the_dropped_empty_lines() {
        let b = Buffer::from_runs(&[run(RunKind::Text, "a\n\nbc\n")]);
        // "a\nbc": 0 is "a", 1 the line break, 2 "b", 3 "c", 4 the end.
        assert_eq!(b.raw_offset(0), 0);
        assert_eq!(b.raw_offset(1), 1);
        assert_eq!(b.raw_offset(2), 3);
        assert_eq!(b.raw_offset(3), 4);
        assert_eq!(b.raw_offset(4), 5);
        // Every kept byte boundary comes back where it was.
        for raw in 0..=b.len() {
            if b.text.is_char_boundary(raw) {
                let back = b.raw_offset(b.normalized_offset(raw));
                assert_eq!(b.normalized_offset(back), b.normalized_offset(raw), "raw {raw}");
            }
        }
        // Without empty lines the offset is its own.
        let plain = Buffer::from_runs(&[run(RunKind::Text, "abc\ndef")]);
        for at in 0..=plain.text.len() {
            assert_eq!(plain.raw_offset(at), at);
        }
    }
}
