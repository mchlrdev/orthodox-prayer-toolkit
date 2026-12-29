//! Vector pictures bring their own size: Core leaves it open (a height or a
//! ratio of 0), and it is filled in here before the book is laid out. A bitmap
//! brings its size; here it is only checked that it can be read.

use crate::input::PrintInput;
use crate::picture::{bitmap_problem, vector_size};

type Read = Result<(f32, f32), String>;

/// What was read so far, by data URL: a picture is parsed once.
#[derive(Clone, Default)]
pub(crate) struct Sizes(Vec<(String, Read)>);

impl Sizes {
    /// Height by width of a vector picture; none for a bitmap.
    fn ratio(&mut self, url: &str) -> Option<Result<f32, String>> {
        let read = match self.0.iter().find(|(known, _)| known == url) {
            Some((_, read)) => read.clone(),
            None => {
                let read = vector_size(url)?;
                self.0.push((url.to_owned(), read.clone()));
                read
            }
        };
        Some(read.map(|(width, height)| height / width))
    }

    /// Why a bitmap cannot be read; none when it can, or for a vector picture.
    fn broken(&mut self, url: &str) -> Option<String> {
        if let Some((_, read)) = self.0.iter().find(|(known, _)| known == url) {
            return read.clone().err();
        }
        let why = bitmap_problem(url)?.err();
        // A bitmap has no size to keep: any will do for a good one.
        let read = why.clone().map_or(Ok((1.0, 1.0)), Err);
        self.0.push((url.to_owned(), read));
        why
    }

    /// Fills the open sizes; returns what cannot be set (insert id or
    /// `cover:front` / `cover:back`, and why).
    pub fn fit(&mut self, input: &mut PrintInput) -> Vec<(String, String)> {
        let mut unread = Vec::new();
        let mut shown: Vec<&str> = Vec::new();
        for row in &mut input.rows {
            let Some(image) = row.image.as_mut() else {
                continue;
            };
            if image.height > 0.0 {
                shown.push(&image.data);
                if let Some(why) = self.broken(&image.data) {
                    unread.push((row.row.id.clone(), why));
                    // Takes no room, as a vector picture that cannot be read.
                    image.height = 0.0;
                    if image.placement == "flow" {
                        row.row.height = Some(0.0);
                    }
                }
                continue;
            }
            match self.ratio(&image.data) {
                Some(Ok(ratio)) => {
                    image.width = image.width.min(image.max_height / ratio);
                    image.height = image.width * ratio;
                    // In the text the row is as high as the picture.
                    if image.placement == "flow" {
                        row.row.height = Some(image.height);
                    }
                }
                Some(Err(why)) => unread.push((row.row.id.clone(), why)),
                None => unread.push((row.row.id.clone(), "no size".into())),
            }
            shown.push(&image.data);
        }
        if let Some(cover) = &mut input.cover {
            let sides = [
                (&mut cover.front_image, "cover:front"),
                (&mut cover.back_image, "cover:back"),
            ];
            for (side, name) in sides {
                let Some(image) = side.as_mut() else {
                    continue;
                };
                if image.ratio > 0.0 {
                    shown.push(&image.data);
                    if let Some(why) = self.broken(&image.data) {
                        unread.push((name.into(), why));
                        image.ratio = 0.0;
                    }
                    continue;
                }
                match self.ratio(&image.data) {
                    Some(Ok(ratio)) => image.ratio = ratio,
                    Some(Err(why)) => unread.push((name.into(), why)),
                    None => unread.push((name.into(), "no size".into())),
                }
                shown.push(&image.data);
            }
        }
        // What is no longer in the layout is forgotten.
        self.0.retain(|(url, _)| shown.contains(&url.as_str()));
        unread
    }
}
