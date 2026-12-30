//! What the print view holds: Core's print input, taken in changes and laid
//! out as the book the editing model types into. No nsh types, so it is tested
//! on its own.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;

use prayer_pdf::{Book, Break, Cover, Furniture, PaletteColor, PrintInput, PrintRow, Settings};
use prayer_typeset::{Column, Fragment, PageSpec};
use serde::{Deserialize, Deserializer};

use super::fonts::PrintFonts;
use super::raster::Rasters;
use crate::model::Editor;

/// A change of Core's `PrintDocumentInput`: what is not named stays.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Update {
    /// The Prayer and edition shown; another one starts over.
    pub document: Option<String>,
    /// The Library, for its `fonts/` folder.
    pub root: Option<String>,
    pub title: Option<String>,
    pub page: Option<PageSpec>,
    pub columns: Option<Vec<Column>>,
    pub colors: Option<HashMap<String, PaletteColor>>,
    pub settings: Option<Settings>,
    pub furniture: Option<Furniture>,
    pub problems: Option<Vec<String>>,
    /// All row ids, when rows came, went or moved.
    pub order: Option<Vec<String>>,
    /// New and changed rows.
    pub rows: Vec<PrintRow>,
    /// The column keys ("lang::variant"), left to right.
    pub keys: Option<Vec<String>>,
    /// What the columns are called, in the same order.
    pub names: Option<Vec<String>>,
    /// The rows that hold verse lines.
    pub verse: Option<Vec<String>>,
    pub breaks: Option<Vec<Break>>,
    /// Named with null: the cover was taken away.
    #[serde(deserialize_with = "named")]
    pub cover: Option<Option<Cover>>,
    /// What each insert is called on the pages, by id.
    pub labels: Option<HashMap<String, String>>,
}

/// Tells a value named as null from one not named.
fn named<'de, T: Deserialize<'de>, D: Deserializer<'de>>(
    from: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(from).map(Some)
}

pub struct State {
    pub fonts: Arc<PrintFonts>,
    pub rasters: Rasters,
    document: String,
    root: Option<PathBuf>,
    /// The input without its rows.
    base: PrintInput,
    rows: HashMap<String, PrintRow>,
    order: Vec<String>,
    keys: Vec<String>,
    names: Vec<String>,
    verse: HashSet<String>,
    labels: HashMap<String, String>,
}

/// The pages of a model made by [`Editor::pages`].
pub fn book(editor: &mut Editor) -> &mut Book {
    editor.doc.book_mut().expect("a model of pages")
}

impl State {
    pub fn new() -> Self {
        let fonts = PrintFonts::of(None);
        Self {
            fonts,
            rasters: Rasters::default(),
            document: String::new(),
            root: None,
            base: PrintInput::default(),
            rows: HashMap::new(),
            order: Vec::new(),
            keys: Vec::new(),
            names: Vec::new(),
            verse: HashSet::new(),
            labels: HashMap::new(),
        }
    }

    /// Takes a change and lays the book out. True when another document came.
    pub fn update(&mut self, change: Update, editor: &mut Editor) -> Result<bool, String> {
        let other = change
            .document
            .is_some_and(|d| d != std::mem::replace(&mut self.document, d.clone()));
        if other {
            self.rows.clear();
            self.order.clear();
        }
        if let Some(root) = change.root.map(PathBuf::from)
            && self.root.as_ref() != Some(&root)
        {
            self.fonts = PrintFonts::of(Some(&root));
            editor.set_fonts(self.fonts.store.clone());
            self.root = Some(root);
        }
        let base = &mut self.base;
        base.title = change
            .title
            .unwrap_or_else(|| std::mem::take(&mut base.title));
        base.page = change.page.unwrap_or(base.page);
        if let Some(columns) = change.columns {
            base.columns = columns;
        }
        if let Some(colors) = change.colors {
            base.colors = colors;
        }
        if let Some(settings) = change.settings {
            base.settings = settings;
        }
        if let Some(furniture) = change.furniture {
            base.furniture = furniture;
        }
        if let Some(problems) = change.problems {
            base.problems = problems;
        }
        for row in change.rows {
            self.rows.insert(row.row.id.clone(), row);
        }
        if let Some(order) = change.order {
            self.order = order;
        }
        if let Some(keys) = change.keys {
            self.keys = keys;
        }
        if let Some(names) = change.names {
            self.names = names;
        }
        if let Some(breaks) = change.breaks {
            base.breaks = breaks;
        }
        if let Some(cover) = change.cover {
            base.cover = cover;
        }
        if let Some(labels) = change.labels {
            self.labels = labels;
        }
        if let Some(verse) = change.verse {
            self.verse = verse.into_iter().collect();
        }
        let mut input = self.base.clone();
        input.rows = self
            .order
            .iter()
            .filter_map(|id| self.rows.get(id).cloned())
            .collect();
        editor
            .update_pages(&self.document, &self.keys, &self.names, &self.verse, input)
            .map_err(|e| e.to_string())?;
        if self.rows.len() > self.order.len() {
            let order: std::collections::HashSet<&String> = self.order.iter().collect();
            self.rows.retain(|id, _| order.contains(id));
        }
        Ok(other)
    }

    /// What an insert is called.
    pub fn label(&self, id: &str) -> String {
        self.labels.get(id).cloned().unwrap_or_default()
    }

    fn cell(&self, row: &str, column: usize) -> Option<&prayer_typeset::StyledCell> {
        self.rows.get(row).and_then(|r| r.row.cells.get(column)).and_then(Option::as_ref)
    }

    /// The language of a row's column.
    pub fn language(&self, row: &str, column: usize) -> String {
        self.cell(row, column).map_or_else(String::new, |c| c.look.lang.clone())
    }

    /// Whether the column of a row prints a speaker label.
    pub fn speaks(&self, row: &str, column: usize) -> bool {
        self.cell(row, column).is_some_and(|c| c.speaker.is_some())
    }
}

/// The text on a fragment's lines (without the speaker label).
pub fn text(book: &Book, fragment: &Fragment) -> Arc<str> {
    let cell = book.body().cell_text(&fragment.row, fragment.column);
    let units: Vec<u16> = cell.unwrap_or_default().encode_utf16().collect();
    let to = (fragment.end as usize).min(units.len());
    let from = (fragment.start as usize).min(to);
    String::from_utf16_lossy(&units[from..to]).into()
}

/// The row and column whose lines lie at a point of page `index` (pt).
pub fn hit(book: &mut Book, index: usize, x: f32, y: f32) -> Option<Fragment> {
    /// Room around the lines that still counts.
    const SLACK: f32 = 3.0;
    book.fragments(index).into_iter().find(|f| {
        let r = f.rect;
        x >= r.x - SLACK
            && x <= r.x + r.width + SLACK
            && y >= r.y - SLACK
            && y <= r.y + r.height + SLACK
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The crate's print fixture, as the app would send it.
    fn fixture() -> Update {
        let text =
            include_str!("../../../../../crates/prayer-pdf/tests/fixtures/ostergebete.print.json");
        let mut value: serde_json::Value = serde_json::from_str(text).expect("json");
        let order: Vec<String> = value["rows"]
            .as_array()
            .expect("rows")
            .iter()
            .map(|r| r["id"].as_str().expect("id").to_owned())
            .collect();
        value["order"] = serde_json::to_value(order).expect("json");
        value["document"] = "one".into();
        serde_json::from_value(value).expect("update")
    }

    #[test]
    fn the_running_head_switch_reaches_the_pages() {
        // The fixture as the app sends it, title page and contents off: two pages.
        let text =
            include_str!("../../../../../crates/prayer-pdf/tests/fixtures/ostergebete.print.json");
        let mut value: serde_json::Value = serde_json::from_str(text).expect("json");
        value["document"] = "one".into();
        value["title"] = "Kopfzeile".into();
        value["settings"]["titlePage"] = false.into();
        value["settings"]["contents"] = false.into();
        value["settings"]["padTo"] = "none".into();
        let rows = value["rows"].as_array().expect("rows").clone();
        let title = rows[0].clone();
        let first = rows[1..]
            .iter()
            .find(|r| r["heading"].is_null() && r["image"].is_null())
            .expect("a body row")
            .clone();
        let first_id = first["id"].as_str().expect("id").to_owned();
        let mut second = first.clone();
        second["id"] = "second".into();
        second["breakBefore"] = "page".into();
        value["rows"] = serde_json::json!([title, first, second]);
        value["order"] = serde_json::json!(["@title", first_id, "second"]);

        let mut state = State::new();
        let mut editor = Editor::pages(state.fonts.store.clone(), true);
        let change: Update = serde_json::from_value(value.clone()).expect("update");
        state.update(change, &mut editor).expect("laid out");
        let head = |editor: &mut Editor, page: usize| {
            book(editor).page(page).into_iter().any(|item| match item {
                prayer_pdf::Item::Cell(cell) => {
                    cell.pieces.iter().any(|p| p.text.as_str() == "Kopfzeile")
                }
                _ => false,
            })
        };
        assert_eq!(book(&mut editor).page_count(), 2);
        assert!(!head(&mut editor, 0));
        assert!(head(&mut editor, 1));

        // The switch alone, as the pane sends it: only the settings.
        let settings = |on: bool| {
            let mut settings = value["settings"].clone();
            settings["runningHead"] = on.into();
            serde_json::json!({ "settings": settings })
        };
        let change: Update = serde_json::from_value(settings(false)).expect("update");
        state.update(change, &mut editor).expect("laid out");
        assert_eq!(book(&mut editor).page_count(), 2);
        assert!(!head(&mut editor, 0));
        assert!(!head(&mut editor, 1));
        let change: Update = serde_json::from_value(settings(true)).expect("update");
        state.update(change, &mut editor).expect("laid out");
        assert!(!head(&mut editor, 0));
        assert!(head(&mut editor, 1));
    }

    #[test]
    fn changes_keep_what_they_do_not_name() {
        let mut state = State::new();
        let mut editor = Editor::pages(state.fonts.store.clone(), true);
        assert!(state.update(fixture(), &mut editor).expect("laid out"));
        let pages = book(&mut editor).page_count();
        assert!(pages > 0);
        // Front pages may come first: the page of the first row.
        let index = book(&mut editor).page_of(&state.order[0]).expect("placed");
        let fragments = book(&mut editor).fragments(index);
        let title = &fragments[0];
        let at = (title.rect.x + 1.0, title.rect.y + 1.0);
        let hit = hit(book(&mut editor), index, at.0, at.1).expect("a row");
        assert_eq!((hit.row, hit.column), (title.row.clone(), title.column));

        // A wider outer margin moves lines; the rows stay.
        let mut page = book(&mut editor).input().page;
        page.margin_outside += 100.0;
        let change = Update {
            page: Some(page),
            ..Update::default()
        };
        assert!(!state.update(change, &mut editor).expect("laid out"));
        assert_eq!(book(&mut editor).input().rows.len(), state.order.len());
        assert!(book(&mut editor).page_count() >= pages);

        // A row taken out of the order is gone.
        let order: Vec<String> = state.order[..2].to_vec();
        let change = Update {
            order: Some(order),
            ..Update::default()
        };
        state.update(change, &mut editor).expect("laid out");
        assert_eq!(book(&mut editor).input().rows.len(), 2);
        assert_eq!(state.rows.len(), 2);
    }
}
