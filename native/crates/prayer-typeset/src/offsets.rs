//! UTF-8 (Rust) and UTF-16 (Core, the editor) offsets of one text.

/// The UTF-16 offset of the UTF-8 offset `at` (rounded down to a character).
pub fn utf16_offset(text: &str, at: usize) -> usize {
    let mut at = at.min(text.len());
    while !text.is_char_boundary(at) {
        at -= 1;
    }
    text[..at].encode_utf16().count()
}

/// The UTF-8 offset of the UTF-16 offset `at`; inside a surrogate pair, the
/// character's start.
pub fn utf8_offset(text: &str, at: usize) -> usize {
    let mut units = 0;
    for (byte, c) in text.char_indices() {
        if units + c.len_utf16() > at {
            return byte;
        }
        units += c.len_utf16();
    }
    text.len()
}

/// The text of a cell with the UTF-16 offset of every byte boundary.
#[derive(Debug)]
pub(crate) struct Text {
    pub text: String,
    utf16: Vec<u32>,
}

impl Text {
    pub fn new(text: String) -> Self {
        let mut utf16 = Vec::with_capacity(text.len() + 1);
        let mut units = 0u32;
        for c in text.chars() {
            utf16.resize(utf16.len() + c.len_utf8(), units);
            units += c.len_utf16() as u32;
        }
        utf16.push(units);
        Self { text, utf16 }
    }

    pub fn utf16(&self, at: usize) -> usize {
        self.utf16[at.min(self.text.len())] as usize
    }

    pub fn utf8(&self, at: usize) -> usize {
        let mut byte = self
            .utf16
            .partition_point(|u| (*u as usize) < at)
            .min(self.text.len());
        while !self.text.is_char_boundary(byte) {
            byte -= 1;
        }
        byte
    }
}
