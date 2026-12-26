//! Tesseract, statically linked, as one call: an RGB picture and language
//! codes in; the lines with their words out.

use std::ffi::{CStr, CString, c_char, c_float, c_int, c_uchar, c_void};
use std::path::Path;

#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Box2 {
    pub x0: c_int,
    pub y0: c_int,
    pub x1: c_int,
    pub y1: c_int,
}

#[derive(Clone, Debug)]
pub struct Word {
    pub text: String,
    pub bbox: Box2,
    pub confidence: f32,
}

#[derive(Clone, Debug)]
pub struct Line {
    pub text: String,
    pub bbox: Box2,
    pub baseline: Box2,
    pub row_height: f32,
    pub confidence: f32,
    pub words: Vec<Word>,
}

#[repr(C)]
struct Sink {
    context: *mut c_void,
    line: extern "C" fn(*mut c_void, *const c_char, Box2, Box2, c_float, c_float),
    word: extern "C" fn(*mut c_void, *const c_char, Box2, c_float),
    progress: extern "C" fn(*mut c_void, c_int),
}

unsafe extern "C" {
    fn prayer_ocr(
        data_path: *const c_char,
        languages: *const c_char,
        pixels: *const c_uchar,
        width: c_int,
        height: c_int,
        bytes_per_pixel: c_int,
        sink: *const Sink,
    ) -> c_int;
}

struct Context<'a> {
    lines: Vec<Line>,
    progress: &'a mut dyn FnMut(f32),
}

fn string(text: *const c_char) -> String {
    // SAFETY: the shim passes NUL-terminated strings that live for the call.
    unsafe { CStr::from_ptr(text) }.to_string_lossy().into_owned()
}

fn context<'a, 'b>(context: *mut c_void) -> &'a mut Context<'b> {
    // SAFETY: `recognize` passes a pointer to its own `Context`, used only during the call.
    unsafe { &mut *context.cast::<Context<'b>>() }
}

extern "C" fn on_line(
    ctx: *mut c_void,
    text: *const c_char,
    bbox: Box2,
    baseline: Box2,
    row_height: c_float,
    confidence: c_float,
) {
    let text = string(text);
    let text = text.strip_suffix('\n').unwrap_or(&text).to_string();
    context(ctx).lines.push(Line {
        text,
        bbox,
        baseline,
        row_height,
        confidence,
        words: Vec::new(),
    });
}

extern "C" fn on_word(ctx: *mut c_void, text: *const c_char, bbox: Box2, confidence: c_float) {
    if let Some(line) = context(ctx).lines.last_mut() {
        line.words.push(Word {
            text: string(text),
            bbox,
            confidence,
        });
    }
}

extern "C" fn on_progress(ctx: *mut c_void, percent: c_int) {
    (context(ctx).progress)(percent.clamp(0, 100) as f32 / 100.0);
}

/// Recognise an RGB picture (3 bytes a pixel, no padding). `data` is the folder
/// with the unpacked `<code>.traineddata` files.
pub fn recognize(
    data: &Path,
    languages: &[String],
    rgb: &[u8],
    width: u32,
    height: u32,
    progress: &mut dyn FnMut(f32),
) -> Result<Vec<Line>, String> {
    let (width, height) = (c_int::try_from(width), c_int::try_from(height));
    let (Ok(width), Ok(height)) = (width, height) else {
        return Err("The picture is too large".into());
    };
    if width <= 0 || height <= 0 || rgb.len() != width as usize * height as usize * 3 {
        return Err("The picture does not have the expected size".into());
    }
    if languages.is_empty() {
        return Err("Choose at least one language".into());
    }
    // A code names a file in `data`: nothing that could leave the folder.
    if let Some(bad) = languages
        .iter()
        .find(|c| c.is_empty() || !c.chars().all(|c| c.is_ascii_alphabetic() || c == '_'))
    {
        return Err(format!("“{bad}” is not a language code"));
    }
    let data = data
        .to_str()
        .and_then(|p| CString::new(p).ok())
        .ok_or("The language folder has no usable name")?;
    let languages = CString::new(languages.join("+")).map_err(|e| e.to_string())?;
    let mut state = Context {
        lines: Vec::new(),
        progress,
    };
    let sink = Sink {
        context: (&raw mut state).cast(),
        line: on_line,
        word: on_word,
        progress: on_progress,
    };
    // SAFETY: the strings and pixels outlive the call, the sizes were checked,
    // and the callbacks only use `state` while the call runs.
    let status = unsafe { prayer_ocr(data.as_ptr(), languages.as_ptr(), rgb.as_ptr(), width, height, 3, &sink) };
    match status {
        0 => Ok(state.lines),
        1 => Err("The language data cannot be loaded".into()),
        _ => Err("Text recognition failed".into()),
    }
}
