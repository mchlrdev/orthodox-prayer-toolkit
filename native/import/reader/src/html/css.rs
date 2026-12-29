//! The computed values a browser would report for what Import looks at
//! (`computedElementInfo` of `readHtml.ts`): display, visibility, white-space,
//! weight, style, size, colour and alignment. Sources: the element defaults,
//! old presentation attributes, `<style>` rules and `style` attributes.
//! Nothing is loaded from anywhere.

use std::rc::Rc;

use scraper::{ElementRef, Selector};

use super::value::{Frame, Variables, expand, length};

/// Rules beyond this are ignored.
const MAX_RULES: usize = 8000;
/// The width the page is laid out for (the frame of `readHtml.ts`).
const WIDTH: f64 = 900.0;

#[derive(Clone, Debug)]
pub struct Declaration {
    property: String,
    value: String,
    important: bool,
}

struct Rule {
    selector: Selector,
    specificity: u32,
    declarations: Vec<Declaration>,
}

#[derive(Default)]
pub struct Stylesheet {
    rules: Vec<Rule>,
}

fn strip_comments(css: &str) -> String {
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(start) = rest.find("/*") {
        out.push_str(&rest[..start]);
        out.push(' ');
        match rest[start + 2..].find("*/") {
            Some(end) => rest = &rest[start + 2 + end + 2..],
            None => return out,
        }
    }
    out.push_str(rest);
    out.replace("<!--", " ").replace("-->", " ")
}

/// The end of the block that starts after `{`, and the rest behind its `}`.
fn block(css: &str) -> (&str, &str) {
    let mut depth = 0usize;
    for (at, c) in css.char_indices() {
        match c {
            '{' => depth += 1,
            '}' if depth == 0 => return (&css[..at], &css[at + 1..]),
            '}' => depth -= 1,
            _ => {}
        }
    }
    (css, "")
}

/// Whether an `@media` query holds for a screen `WIDTH` pixels wide.
fn media_holds(query: &str) -> bool {
    query.split(',').any(|part| {
        let part = part.trim().to_ascii_lowercase();
        if part.starts_with("not ") || part.contains("print") && !part.contains("screen") {
            return false;
        }
        part.split("and").all(|term| {
            let term = term.trim().trim_matches(|c| c == '(' || c == ')');
            let Some((name, value)) = term.split_once(':') else {
                return range_holds(term);
            };
            match (name.trim(), pixels(value)) {
                ("max-width", Some(v)) => WIDTH <= v,
                ("min-width", Some(v)) => WIDTH >= v,
                ("prefers-color-scheme", _) => value.trim() == "light",
                _ => true,
            }
        })
    })
}

/// A length of a query in CSS pixels.
fn pixels(value: &str) -> Option<f64> {
    let value = value.trim();
    [("px", 1.0), ("rem", 16.0), ("em", 16.0), ("", 1.0)]
        .iter()
        .find_map(|(unit, size)| value.strip_suffix(unit)?.parse::<f64>().ok().map(|v| v * size))
}

/// A range such as `width < 48rem` or `400px <= width <= 700px`; what is not
/// one about the width holds.
fn range_holds(term: &str) -> bool {
    let parts: Vec<&str> = term.split(['<', '>', '=']).map(str::trim).filter(|p| !p.is_empty()).collect();
    let operators: Vec<&str> = term
        .split(|c| !matches!(c, '<' | '>' | '='))
        .filter(|o| !o.is_empty())
        .collect();
    operators.iter().zip(parts.windows(2)).all(|(operator, pair)| {
        let side = |part: &str| if part == "width" { Some(WIDTH) } else { pixels(part) };
        let (Some(left), Some(right)) = (side(pair[0]), side(pair[1])) else {
            return true;
        };
        match *operator {
            "<" => left < right,
            "<=" => left <= right,
            ">" => left > right,
            ">=" => left >= right,
            _ => true,
        }
    })
}

pub fn declarations(css: &str) -> Vec<Declaration> {
    css.split(';')
        .filter_map(|line| {
            let (property, value) = line.split_once(':')?;
            let mut value = value.trim().to_string();
            let property = property.trim();
            // Custom property names are case sensitive.
            let property = if property.starts_with("--") {
                property.to_string()
            } else {
                property.to_ascii_lowercase()
            };
            let important = value.to_ascii_lowercase().ends_with("!important");
            if important {
                value.truncate(value.len() - "!important".len());
            }
            Some(Declaration {
                property,
                value: value.trim().to_string(),
                important,
            })
        })
        .filter(|d| !d.value.is_empty())
        .collect()
}

fn specificity(selector: &str) -> u32 {
    let (mut ids, mut classes, mut types) = (0, 0, 0);
    let mut name_start = true;
    for c in selector.chars() {
        match c {
            '#' => ids += 1,
            '.' | '[' | ':' => classes += 1,
            ' ' | '>' | '+' | '~' => {
                name_start = true;
                continue;
            }
            c if name_start && c.is_ascii_alphabetic() => types += 1,
            _ => {}
        }
        name_start = false;
    }
    ids * 10_000 + classes * 100 + types
}

impl Stylesheet {
    pub fn add(&mut self, css: &str) {
        let css = strip_comments(css);
        self.add_rules(&css, 0);
    }

    fn add_rules(&mut self, css: &str, depth: usize) {
        let mut rest = css;
        while self.rules.len() < MAX_RULES {
            let Some(end) = rest.find(['{', ';']) else { return };
            let head = rest[..end].trim();
            if rest.as_bytes()[end] == b';' {
                // `@import`, `@charset`: nothing is loaded.
                rest = &rest[end + 1..];
                continue;
            }
            let (body, after) = block(&rest[end + 1..]);
            rest = after;
            if let Some(at) = head.strip_prefix('@') {
                if depth < 4 && at.to_ascii_lowercase().starts_with("media") && media_holds(&at[5..]) {
                    self.add_rules(body, depth + 1);
                }
                continue;
            }
            let declarations = declarations(body);
            if declarations.is_empty() {
                continue;
            }
            for one in head.split(',') {
                // States like `:hover` do not parse and do not apply.
                let Ok(selector) = Selector::parse(one.trim()) else {
                    continue;
                };
                self.rules.push(Rule {
                    selector,
                    specificity: specificity(one.trim()),
                    declarations: declarations.clone(),
                });
            }
        }
    }
}

/// The values an element hands down, and its own `display`.
#[derive(Clone, Debug)]
pub struct Computed {
    pub display: String,
    pub invisible: bool,
    pub white_space: String,
    pub weight: u32,
    pub style: String,
    pub size: f64,
    pub color: String,
    pub align: String,
    /// Already in a monospace face, whose smaller size applies once.
    pub monospace: bool,
    /// Custom properties (`--name`), handed down.
    pub variables: Rc<Variables>,
}

impl Default for Computed {
    fn default() -> Self {
        Computed {
            display: "inline".into(),
            invisible: false,
            white_space: "normal".into(),
            weight: 400,
            style: "normal".into(),
            size: 16.0,
            color: "rgb(0, 0, 0)".into(),
            align: "start".into(),
            monospace: false,
            variables: Rc::default(),
        }
    }
}

const BLOCK: &[&str] = &[
    "address",
    "article",
    "aside",
    "blockquote",
    "body",
    "center",
    "dd",
    "details",
    "dir",
    "div",
    "dl",
    "dt",
    "fieldset",
    "figcaption",
    "figure",
    "footer",
    "form",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "header",
    "hgroup",
    "hr",
    "html",
    "legend",
    "listing",
    "main",
    "menu",
    "nav",
    "ol",
    "p",
    "plaintext",
    "pre",
    "search",
    "section",
    "summary",
    "ul",
    "xmp",
];

fn display_of(tag: &str, element: &ElementRef<'_>) -> &'static str {
    let attr = |name: &str| element.value().attr(name);
    match tag {
        _ if attr("hidden").is_some() => "none",
        "dialog" if attr("open").is_none() => "none",
        "dialog" => "block",
        "head" | "title" | "meta" | "link" | "style" | "script" | "template" | "base" | "datalist" | "noscript"
        | "area" | "param" | "source" | "track" => "none",
        "li" | "summary" => "list-item",
        "table" => "table",
        "tr" => "table-row",
        "td" | "th" => "table-cell",
        "tbody" => "table-row-group",
        "thead" => "table-header-group",
        "tfoot" => "table-footer-group",
        "ruby" => "ruby",
        "rt" => "ruby-text",
        "rp" => "none",
        "caption" => "table-caption",
        "colgroup" => "table-column-group",
        "col" => "table-column",
        _ if BLOCK.contains(&tag) => "block",
        "button" => "inline-block",
        _ => "inline",
    }
}

/// `<font size>` 1–7.
const FONT_SIZES: [f64; 7] = [10.0, 13.0, 16.0, 18.0, 24.0, 32.0, 48.0];

fn size_of(value: &str, parent: f64, root: f64) -> Option<f64> {
    let named = match value {
        "xx-small" => Some(9.0),
        "x-small" => Some(10.0),
        "small" => Some(13.0),
        "medium" | "initial" => Some(16.0),
        "large" => Some(18.0),
        "x-large" => Some(24.0),
        "xx-large" => Some(32.0),
        "xxx-large" => Some(48.0),
        "smaller" => Some(parent / 1.2),
        "larger" => Some(parent * 1.2),
        _ => None,
    };
    named.or_else(|| {
        length(
            value,
            Frame {
                parent,
                root,
                width: WIDTH,
            },
        )
    })
}

/// Children of these are boxes of their own, as are floated and placed elements.
fn blockified(display: &str) -> Option<&'static str> {
    Some(match display {
        "inline" | "inline-block" | "ruby" | "ruby-text" => "block",
        "inline-flex" => "flex",
        "inline-grid" => "grid",
        "inline-table" => "table",
        _ => return None,
    })
}

fn color_of(value: &str) -> Option<String> {
    let [r, g, b, a] = csscolorparser::parse(value).ok()?.to_rgba8();
    Some(if a == 255 {
        format!("rgb({r}, {g}, {b})")
    } else {
        let alpha = (f64::from(a) / 255.0 * 100.0).round() / 100.0;
        format!("rgba({r}, {g}, {b}, {alpha})")
    })
}

fn weight_of(value: &str, parent: u32) -> Option<u32> {
    match value {
        "normal" | "initial" => Some(400),
        "bold" => Some(700),
        "bolder" => Some(if parent < 400 {
            400
        } else if parent < 600 {
            700
        } else {
            900
        }),
        "lighter" => Some(if parent >= 600 { 400 } else { 100 }),
        _ => value
            .parse::<f64>()
            .ok()
            .filter(|w| (1.0..=1000.0).contains(w))
            .map(|w| w as u32),
    }
}

/// `font: italic bold 12pt/1.4 serif`.
fn shorthand(value: &str) -> Vec<(&'static str, String)> {
    let mut out = vec![
        ("font-style", "normal".to_string()),
        ("font-weight", "normal".to_string()),
    ];
    for word in value.split_whitespace() {
        let size = word.split('/').next().unwrap_or(word);
        if matches!(word, "italic" | "oblique") {
            out[0].1 = word.to_string();
        } else if matches!(word, "bold" | "bolder" | "lighter") || word.parse::<u32>().is_ok() {
            out[1].1 = word.to_string();
        } else if size_of(size, 16.0, 16.0).is_some() {
            out.push(("font-size", size.to_string()));
            return out;
        }
    }
    // Not a font shorthand with a size: nothing of it applies.
    Vec::new()
}

/// (important, origin, specificity, order): the larger wins.
type Priority = (bool, u8, u32, usize);

#[derive(Default)]
struct Cascade(Vec<(String, String, Priority)>);

impl Cascade {
    fn set(&mut self, property: &str, value: &str, priority: Priority) {
        if property == "font" {
            for (property, value) in shorthand(&value.to_ascii_lowercase()) {
                self.set(property, &value, priority);
            }
            return;
        }
        match self.0.iter_mut().find(|(p, ..)| p == property) {
            Some(entry) if entry.2 <= priority => (entry.1, entry.2) = (value.to_string(), priority),
            Some(_) => {}
            None => self.0.push((property.to_string(), value.to_string(), priority)),
        }
    }

    fn get(&self, property: &str) -> Option<&str> {
        self.0.iter().find(|(p, ..)| p == property).map(|(_, v, _)| v.as_str())
    }
}

/// An element's computed values, from its parent's.
pub fn compute(sheet: &Stylesheet, element: &ElementRef<'_>, parent: &Computed, root_size: f64) -> Computed {
    let tag = element.value().name();
    let attr = |name: &str| element.value().attr(name);
    let mut cascade = Cascade::default();
    let ua: Priority = (false, 0, 0, 0);
    // Element defaults.
    match tag {
        "b" | "strong" => cascade.set("font-weight", "bolder", ua),
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
            let size = ["2em", "1.5em", "1.17em", "1em", "0.83em", "0.67em"][usize::from(tag.as_bytes()[1] - b'1')];
            cascade.set("font-weight", "bold", ua);
            cascade.set("font-size", size, ua);
        }
        "th" => {
            cascade.set("font-weight", "bold", ua);
            cascade.set("text-align", "center", ua);
        }
        "i" | "em" | "cite" | "var" | "dfn" | "address" => cascade.set("font-style", "italic", ua),
        "small" | "sub" | "sup" => cascade.set("font-size", "smaller", ua),
        "big" => cascade.set("font-size", "larger", ua),
        "center" => cascade.set("text-align", "-webkit-center", ua),
        "pre" | "listing" | "xmp" | "plaintext" => cascade.set("white-space", "pre", ua),
        "rt" => cascade.set("font-size", "50%", ua),
        // Buttons do not take the text's font.
        "button" => {
            for (property, value) in [
                ("font-size", "13.3333px"),
                ("font-weight", "normal"),
                ("font-style", "normal"),
                ("color", "black"),
                ("text-align", "center"),
            ] {
                cascade.set(property, value, ua);
            }
        }
        _ => {}
    }
    let monospace = matches!(
        tag,
        "pre" | "code" | "kbd" | "samp" | "tt" | "listing" | "xmp" | "plaintext"
    );
    if monospace && !parent.monospace {
        // Browsers set monospace smaller than the text around it.
        cascade.set("font-size", "81.25%", ua);
    }
    if tag == "dialog" {
        cascade.set("color", "black", ua);
    }
    // Presentation attributes of old pages.
    let hint: Priority = (false, 1, 0, 0);
    if tag == "font" {
        if let Some(color) = attr("color") {
            cascade.set("color", &color.to_ascii_lowercase(), hint);
        }
        if let Some(size) = attr("size") {
            let size = size.trim();
            let n = size.trim_start_matches('+').parse::<i32>().ok();
            if let Some(n) = n {
                let n = if size.starts_with('+') || size.starts_with('-') {
                    3 + n
                } else {
                    n
                };
                let px = FONT_SIZES[(n.clamp(1, 7) - 1) as usize];
                cascade.set("font-size", &format!("{px}px"), hint);
            }
        }
    }
    if tag == "body"
        && let Some(color) = attr("text")
    {
        cascade.set("color", &color.to_ascii_lowercase(), hint);
    }
    if let Some(align) = attr("align")
        && !matches!(tag, "table" | "img" | "hr")
    {
        // Browsers align boxes too, except for headings (text only).
        let boxes = !matches!(tag, "h1" | "h2" | "h3" | "h4" | "h5" | "h6");
        let value = match align.to_ascii_lowercase().as_str() {
            "left" if boxes => "-webkit-left",
            "right" if boxes => "-webkit-right",
            "center" | "middle" if boxes => "-webkit-center",
            "left" => "left",
            "right" => "right",
            "center" | "middle" => "center",
            "justify" => "justify",
            _ => "",
        };
        if !value.is_empty() {
            cascade.set("text-align", value, hint);
        }
    }
    for (order, rule) in sheet.rules.iter().enumerate() {
        if rule.selector.matches(element) {
            for d in &rule.declarations {
                cascade.set(&d.property, &d.value, (d.important, 2, rule.specificity, order));
            }
        }
    }
    if let Some(style) = attr("style") {
        for (order, d) in declarations(style).iter().enumerate() {
            cascade.set(&d.property, &d.value, (d.important, 3, 0, order));
        }
    }

    let mut out = parent.clone();
    if cascade.0.iter().any(|(p, ..)| p.starts_with("--")) {
        let variables = Rc::make_mut(&mut out.variables);
        for (property, value, _) in cascade.0.iter().filter(|(p, ..)| p.starts_with("--")) {
            variables.insert(property.clone(), value.clone());
        }
    }
    out.monospace |= monospace;
    let variables = out.variables.clone();
    let get = |property: &str| {
        cascade
            .get(property)
            .and_then(|v| expand(v, &variables))
            .map(|v| v.trim().to_ascii_lowercase())
    };
    let own = |property: &str| get(property).filter(|v| !matches!(v.as_str(), "inherit" | "unset" | "revert"));
    out.display = match get("display").as_deref() {
        Some("inherit") => parent.display.clone(),
        Some("initial" | "unset") => "inline".into(),
        Some("revert") | None => display_of(tag, element).into(),
        Some(value) => value.into(),
    };
    let floats =
        own("float").is_some_and(|v| v != "none") || own("position").is_some_and(|v| v == "absolute" || v == "fixed");
    let boxed_parent = matches!(
        parent.display.as_str(),
        "flex" | "inline-flex" | "grid" | "inline-grid" | "-webkit-box"
    );
    if (floats || boxed_parent)
        && let Some(display) = blockified(&out.display)
    {
        out.display = display.into();
    }
    if let Some(v) = own("visibility") {
        out.invisible = v == "hidden" || v == "collapse";
    }
    if let Some(v) = own("white-space") {
        out.white_space = v;
    }
    if let Some(v) = own("font-weight").and_then(|v| weight_of(&v, parent.weight)) {
        out.weight = v;
    }
    if let Some(v) = own("font-style") {
        match v.split_whitespace().next() {
            Some("italic") => out.style = "italic".into(),
            Some("oblique") => out.style = "oblique".into(),
            Some("normal" | "initial") => out.style = "normal".into(),
            _ => {}
        }
    }
    if let Some(v) = own("font-size").and_then(|v| size_of(&v, parent.size, root_size)) {
        out.size = v;
    }
    if let Some(v) = own("color") {
        if v == "initial" {
            out.color = "rgb(0, 0, 0)".into();
        } else if let Some(color) = color_of(&v) {
            out.color = color;
        }
    }
    if let Some(v) = own("text-align") {
        if matches!(
            v.as_str(),
            "left"
                | "right"
                | "center"
                | "justify"
                | "start"
                | "end"
                | "-webkit-left"
                | "-webkit-right"
                | "-webkit-center"
        ) {
            out.align = v;
        } else if v == "initial" {
            out.align = "start".into();
        }
    }
    out
}
