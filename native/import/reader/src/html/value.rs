//! CSS values: custom properties and `light-dark()` written out, lengths
//! (with `calc()`, `min()`, `max()`, `clamp()`) in pixels.

use std::collections::HashMap;

/// An expanded value longer than this is dropped (`var()` bombs).
const MAX_VALUE: usize = 4096;
const MAX_DEPTH: usize = 16;

pub type Variables = HashMap<String, String>;

/// The end of the parentheses that open at the start of `text` (after `(`).
fn closing(text: &str) -> Option<usize> {
    let mut depth = 0usize;
    for (at, c) in text.char_indices() {
        match c {
            '(' => depth += 1,
            ')' if depth == 0 => return Some(at),
            ')' => depth -= 1,
            _ => {}
        }
    }
    None
}

/// Arguments separated by commas outside parentheses.
fn arguments(text: &str) -> Vec<&str> {
    let (mut out, mut depth, mut start) = (Vec::new(), 0usize, 0usize);
    for (at, c) in text.char_indices() {
        match c {
            '(' => depth += 1,
            ')' => depth = depth.saturating_sub(1),
            ',' if depth == 0 => {
                out.push(&text[start..at]);
                start = at + 1;
            }
            _ => {}
        }
    }
    out.push(&text[start..]);
    out
}

/// `var()` and `light-dark()` written out; `None` when that is not possible.
pub fn expand(value: &str, variables: &Variables) -> Option<String> {
    expand_within(value, variables, 0)
}

fn expand_within(value: &str, variables: &Variables, depth: usize) -> Option<String> {
    if depth > MAX_DEPTH || value.len() > MAX_VALUE {
        return None;
    }
    let mut out = String::new();
    let mut rest = value;
    loop {
        let var = rest.find("var(");
        let light = rest.find("light-dark(");
        let (at, name) = match (var, light) {
            (Some(v), Some(l)) if l < v => (l, "light-dark("),
            (Some(v), _) => (v, "var("),
            (None, Some(l)) => (l, "light-dark("),
            (None, None) => break,
        };
        out.push_str(&rest[..at]);
        let inner = &rest[at + name.len()..];
        let end = closing(inner)?;
        let parts = arguments(&inner[..end]);
        let replacement = if name == "var(" {
            match variables.get(parts[0].trim()) {
                Some(found) => expand_within(found, variables, depth + 1)?,
                None => expand_within(inner[..end].split_once(',')?.1, variables, depth + 1)?,
            }
        } else {
            // Import reads the light scheme.
            expand_within(parts[0], variables, depth + 1)?
        };
        out.push_str(replacement.trim());
        if out.len() > MAX_VALUE {
            return None;
        }
        rest = &inner[end + 1..];
    }
    out.push_str(rest);
    Some(out)
}

/// What a relative length is measured against.
#[derive(Clone, Copy)]
pub struct Frame {
    /// The parent's font size, for `em` and `%`.
    pub parent: f64,
    pub root: f64,
    pub width: f64,
}

fn unit(number: f64, unit: &str, frame: Frame) -> Option<f64> {
    let factor = match unit {
        "px" => 1.0,
        "pt" => 4.0 / 3.0,
        "pc" => 16.0,
        "in" => 96.0,
        "cm" => 96.0 / 2.54,
        "mm" => 96.0 / 25.4,
        "em" => frame.parent,
        "ex" | "ch" => frame.parent * 0.5,
        "rem" => frame.root,
        "%" => frame.parent / 100.0,
        "vw" | "vh" | "vmin" | "vmax" => frame.width / 100.0,
        _ => return None,
    };
    Some(number * factor)
}

/// A number with its unit, or a `calc()`, `min()`, `max()`, `clamp()`.
pub fn length(value: &str, frame: Frame) -> Option<f64> {
    let mut parser = Parser {
        text: value.trim().as_bytes(),
        at: 0,
        frame,
        depth: 0,
    };
    let (size, is_length) = parser.term()?;
    (parser.at == parser.text.len() && is_length && size.is_finite() && size >= 0.0).then_some(size.min(10_000.0))
}

struct Parser<'a> {
    text: &'a [u8],
    at: usize,
    frame: Frame,
    depth: usize,
}

/// A value and whether it is a length (not a bare number).
type Value = (f64, bool);

impl Parser<'_> {
    fn space(&mut self) {
        while self.text.get(self.at).is_some_and(u8::is_ascii_whitespace) {
            self.at += 1;
        }
    }

    fn take(&mut self, c: u8) -> bool {
        self.space();
        let found = self.text.get(self.at) == Some(&c);
        if found {
            self.at += 1;
        }
        found
    }

    fn while_that(&mut self, keep: impl Fn(u8) -> bool) -> &str {
        let start = self.at;
        while self.text.get(self.at).is_some_and(|&c| keep(c)) {
            self.at += 1;
        }
        std::str::from_utf8(&self.text[start..self.at]).unwrap_or_default()
    }

    fn sum(&mut self) -> Option<Value> {
        let (mut total, mut is_length) = self.product()?;
        loop {
            let sign = if self.take(b'+') {
                1.0
            } else if self.take(b'-') {
                -1.0
            } else {
                return Some((total, is_length));
            };
            let (next, l) = self.product()?;
            (total, is_length) = (total + sign * next, is_length || l);
        }
    }

    fn product(&mut self) -> Option<Value> {
        let (mut total, mut is_length) = self.term()?;
        loop {
            if self.take(b'*') {
                let (next, l) = self.term()?;
                (total, is_length) = (total * next, is_length || l);
            } else if self.take(b'/') {
                total /= self.term()?.0;
            } else {
                return Some((total, is_length));
            }
        }
    }

    fn term(&mut self) -> Option<Value> {
        self.space();
        self.depth += 1;
        if self.depth > 64 {
            return None;
        }
        let out = if self.take(b'(') {
            let value = self.sum()?;
            self.take(b')').then_some(value)
        } else if self.text.get(self.at).is_some_and(u8::is_ascii_alphabetic) {
            let name = self.while_that(|c| c.is_ascii_alphabetic()).to_string();
            if !self.take(b'(') {
                return None;
            }
            let mut values = vec![self.sum()?];
            while self.take(b',') {
                values.push(self.sum()?);
            }
            if !self.take(b')') {
                return None;
            }
            let is_length = values.iter().any(|v| v.1);
            let numbers: Vec<f64> = values.iter().map(|v| v.0).collect();
            let result = match (name.as_str(), &numbers[..]) {
                ("calc", [a]) => *a,
                ("min", _) => numbers.iter().copied().fold(f64::INFINITY, f64::min),
                ("max", _) => numbers.iter().copied().fold(f64::NEG_INFINITY, f64::max),
                ("clamp", [low, mid, high]) => mid.min(*high).max(*low),
                _ => return None,
            };
            Some((result, is_length))
        } else {
            let number: f64 = self.while_that(|c| c.is_ascii_digit() || c == b'.').parse().ok()?;
            let suffix = self.while_that(|c| c.is_ascii_alphabetic() || c == b'%').to_string();
            if suffix.is_empty() {
                Some((number, false))
            } else {
                Some((unit(number, &suffix, self.frame)?, true))
            }
        };
        self.depth -= 1;
        out
    }
}
