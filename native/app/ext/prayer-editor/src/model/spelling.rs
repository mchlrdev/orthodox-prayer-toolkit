//! Words to check and their marks.

use super::*;

impl Editor {
    /// The cell with the caret: the only one checked and marked, as the
    /// browser does in today's editor.
    pub(super) fn caret_cell(&self) -> Option<(&str, usize)> {
        let a = self.active.as_ref().filter(|_| self.focused)?;
        Some((&a.row, a.column))
    }

    /// The cell with the caret, if it still has to be checked (then counted as
    /// asked for). `dictionary` names the system's for a Variant's language.
    pub fn unchecked(&mut self, dictionary: impl Fn(&str) -> Option<String>) -> Option<Job> {
        let (row, column) = self.caret_cell()?;
        let key = self.setup.columns.get(column)?;
        let text = self.doc.cell_text(row, column).filter(|t| !is_blank(t))?;
        let job = Job {
            row: row.to_owned(),
            column,
            text: text.to_owned(),
            dictionary: dictionary(key.split("::").next().unwrap_or(key))?,
        };
        if !self.spelling.needs(&job) {
            return None;
        }
        self.spelling.ask(job.clone());
        Some(job)
    }

    pub fn checked(&mut self, answer: Answer) {
        let row = answer.job.row.clone();
        if self.spelling.answer(answer) {
            self.dirty_rows.insert(row);
        }
    }

    /// The marked words of a cell (byte ranges of the text as it shows).
    pub fn marks(&self, row: &str, column: usize) -> Vec<Range<usize>> {
        if self.caret_cell() != Some((row, column)) {
            return Vec::new();
        }
        let Some(text) = self.doc.cell_text(row, column) else {
            return Vec::new();
        };
        let mut marks = self.spelling.marks(row, column, text);
        // The word being typed is not marked yet.
        if self.typing
            && let Some(a) = self
                .active
                .as_ref()
                .filter(|a| a.row == row && a.column == column)
        {
            marks.retain(|m| a.head < m.start || a.head > m.end);
        }
        marks
    }

    /// A word was learned: everything is checked again.
    pub fn forget_spelling(&mut self) {
        let rows = self.spelling.clear();
        self.dirty_rows.extend(rows);
    }
}
