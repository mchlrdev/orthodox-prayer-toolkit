//! Spelling marks: which words of a cell the system's dictionary does not know.
//! The system is behind [`Speller`] (macOS: `spell_mac.rs`); Windows and Linux
//! can follow with their own.

use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::sync::{Arc, Mutex};

pub trait Speller {
    /// The system's dictionary for a Variant's language, when it has one.
    fn dictionary(&self, lang: &str) -> Option<String>;
    /// Starts a check of `job.text`; the answer arrives in `answers` later,
    /// from any thread. Must not wait for the dictionary.
    fn check(&self, job: Job, answers: Answers);
    fn guesses(&self, word: &str, dictionary: &str) -> Vec<String>;
    /// Adds the word to the user's dictionary.
    fn learn(&self, word: &str);
}

/// One cell to check.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Job {
    pub row: String,
    pub column: usize,
    pub text: String,
    pub dictionary: String,
}

pub struct Answer {
    pub job: Job,
    /// UTF-16 ranges of `job.text`.
    pub misspelled: Vec<Range<usize>>,
}

pub type Answers = Arc<Mutex<Vec<Answer>>>;

struct Checked {
    text: String,
    dictionary: String,
    marks: Vec<Range<usize>>,
}

/// The last answer for every checked cell.
#[derive(Default)]
pub struct Spelling {
    cells: HashMap<(String, usize), Checked>,
    asked: HashSet<Job>,
}

impl Spelling {
    /// True when the cell was neither checked nor asked for as it is now.
    pub fn needs(&self, job: &Job) -> bool {
        let done = self
            .cells
            .get(&(job.row.clone(), job.column))
            .is_some_and(|c| c.text == job.text && c.dictionary == job.dictionary);
        !done && !self.asked.contains(job)
    }

    pub fn ask(&mut self, job: Job) {
        self.asked.insert(job);
    }

    pub fn waiting(&self) -> bool {
        !self.asked.is_empty()
    }

    /// Takes an answer. True when the cell's marks changed.
    pub fn answer(&mut self, answer: Answer) -> bool {
        let Answer { job, misspelled } = answer;
        self.asked.remove(&job);
        let marks: Vec<_> = misspelled
            .into_iter()
            .map(|r| byte_offset(&job.text, r.start)..byte_offset(&job.text, r.end))
            .filter(|r| !r.is_empty() && !polytonic(&job.text[r.clone()]))
            .collect();
        let key = (job.row, job.column);
        let changed = self
            .cells
            .get(&key)
            .map_or(!marks.is_empty(), |c| c.marks != marks);
        self.cells.insert(
            key,
            Checked {
                text: job.text,
                dictionary: job.dictionary,
                marks,
            },
        );
        changed
    }

    /// The marked byte ranges of a cell that now reads `text`.
    pub fn marks(&self, row: &str, column: usize, text: &str) -> Vec<Range<usize>> {
        self.cells
            .get(&(row.to_owned(), column))
            .map_or_else(Vec::new, |c| carried(&c.text, text, &c.marks))
    }

    /// Forgets everything (a word was learned): every cell is checked again.
    /// Returns the rows that had marks.
    pub fn clear(&mut self) -> HashSet<String> {
        self.asked.clear();
        self.cells
            .drain()
            .filter(|(_, c)| !c.marks.is_empty())
            .map(|((row, _), _)| row)
            .collect()
    }
}

/// Greek written with breathings and accents. The system's Greek dictionary is
/// the modern one and calls most such words wrong, so they stay unmarked.
fn polytonic(word: &str) -> bool {
    word.chars().any(|c| {
        matches!(
            c,
            '\u{1f00}'..='\u{1fff}' | '\u{313}' | '\u{314}' | '\u{342}' | '\u{343}' | '\u{345}'
        )
    })
}

/// The marks of `old` that still stand in `new`: those wholly before the first
/// change or after the last one. A mark the change touches waits for a check.
fn carried(old: &str, new: &str, marks: &[Range<usize>]) -> Vec<Range<usize>> {
    if old == new {
        return marks.to_vec();
    }
    let (a, b) = (old.as_bytes(), new.as_bytes());
    let prefix = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let most = a.len().min(b.len()) - prefix;
    let suffix = a
        .iter()
        .rev()
        .zip(b.iter().rev())
        .take(most)
        .take_while(|(x, y)| x == y)
        .count();
    // A change right beside a word leaves it, unless letters joined it.
    let letter = |c: Option<char>| c.is_some_and(char::is_alphanumeric);
    marks
        .iter()
        .filter_map(|m| {
            if m.end < prefix || (m.end == prefix && !letter(new[m.end..].chars().next())) {
                return Some(m.clone());
            }
            if m.start < a.len() - suffix {
                return None;
            }
            let start = m.start + b.len() - a.len();
            let joined = m.start == a.len() - suffix && letter(new[..start].chars().next_back());
            (!joined).then(|| start..m.end + b.len() - a.len())
        })
        .collect()
}

/// The byte offset of a UTF-16 offset (the end of the text when past it).
fn byte_offset(text: &str, utf16: usize) -> usize {
    let mut seen = 0;
    for (at, c) in text.char_indices() {
        if seen >= utf16 {
            return at;
        }
        seen += c.len_utf16();
    }
    text.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn job(text: &str) -> Job {
        Job {
            row: "a".into(),
            column: 0,
            text: text.into(),
            dictionary: "de".into(),
        }
    }

    #[test]
    fn marks_outside_an_edit_stay_and_the_touched_one_goes() {
        let marks = [0..4, 9..12];
        // Typed in the middle: the first stays, the second moves along.
        assert_eq!(
            carried("Wrot und Hrr", "Wrot, und Hrr", &marks),
            vec![0..4, 10..13]
        );
        // Letters added to a marked word: it waits for the next check.
        assert_eq!(carried("Wrot und Hrr", "Wrot und Hrre", &marks), vec![0..4]);
        assert_eq!(
            carried("Wrot und Hrr", "Wroat und Hrr", &marks),
            vec![10..13]
        );
        assert_eq!(carried("Wrot und Hrr", "Wrot und aHrr", &marks), vec![0..4]);
    }

    #[test]
    fn polytonic_greek_is_never_marked() {
        let mut spelling = Spelling::default();
        let asked = job("Πατρὶ καὶ λαθοος");
        spelling.answer(Answer {
            job: asked.clone(),
            misspelled: vec![0..5, 6..9, 10..16],
        });
        let marks = spelling.marks("a", 0, &asked.text);
        assert_eq!(marks.len(), 1);
        assert_eq!(&asked.text[marks[0].clone()], "λαθοος");
    }

    #[test]
    fn answers_are_utf16_and_a_checked_cell_is_not_asked_again() {
        let mut spelling = Spelling::default();
        let asked = job("Ὁ Θεὸς 😀 xx");
        assert!(spelling.needs(&asked));
        spelling.ask(asked.clone());
        assert!(!spelling.needs(&asked));
        // "xx" starts at UTF-16 offset 10 (the emoji counts two).
        let changed = spelling.answer(Answer {
            job: asked.clone(),
            misspelled: std::iter::once(10..12).collect(),
        });
        assert!(changed);
        assert!(!spelling.needs(&asked));
        let marks = spelling.marks("a", 0, &asked.text);
        assert_eq!(&asked.text[marks[0].clone()], "xx");
        assert_eq!(spelling.clear().len(), 1);
        assert!(spelling.needs(&asked));
    }
}
