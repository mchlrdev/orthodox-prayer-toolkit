//! Where the spreads and pages lie in the scrolled content, in px, as the
//! Electron print view lays them out: 100% fits a spread into the view, the
//! first page stands alone on the right.

const PT_TO_PX: f32 = 96.0 / 72.0;
/// Between rows of spreads, and between the two pages of one.
const ROW_GAP: f32 = 28.0;
pub const SPREAD_GAP: f32 = 2.0;
const PAD_TOP: f32 = 28.0;
const PAD_SIDE: f32 = 16.0;
const PAD_BOTTOM: f32 = 96.0;
/// Between the cover sheet and the first page.
const SHEET_GAP: f32 = 64.0;
/// The smallest "fit", as a share of a page's size in CSS px.
const MIN_FIT: f32 = 0.3;

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Spreads {
    /// px per pt.
    pub scale: f32,
    /// One sheet, px.
    pub page_width: f32,
    pub page_height: f32,
    pub pages: usize,
    /// The scrolled content, px.
    pub width: f32,
    pub height: f32,
    /// The cover sheet above the pages.
    pub sheet: Option<Placed>,
}

/// The cover sheet in the content, px.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Placed {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    /// px per pt.
    pub scale: f32,
}

impl Placed {
    /// A point of the content as a point of the sheet, px from its corner.
    pub fn point(&self, x: f32, y: f32) -> Option<(f32, f32)> {
        let (dx, dy) = (x - self.x, y - self.y);
        (dx >= 0.0 && dy >= 0.0 && dx <= self.width && dy <= self.height).then_some((dx, dy))
    }
}

impl Spreads {
    /// `sheet` is one page with what goes around it (bleed), in pt.
    pub fn new(sheet: (f32, f32), pages: usize, view_width: f32, zoom: f32) -> Self {
        if sheet.0 <= 0.0 || view_width <= 0.0 {
            return Self::default();
        }
        let fit = ((view_width - 48.0) / (2.0 * sheet.0 + 2.0)).max(MIN_FIT * PT_TO_PX);
        let scale = zoom * fit;
        let (page_width, page_height) = (sheet.0 * scale, sheet.1 * scale);
        let rows = if pages == 0 { 0 } else { pages / 2 + 1 };
        let height = PAD_TOP + rows as f32 * (page_height + ROW_GAP) - ROW_GAP + PAD_BOTTOM;
        let spread = 2.0 * page_width + SPREAD_GAP + 2.0 * PAD_SIDE;
        Self {
            scale,
            page_width,
            page_height,
            pages,
            width: spread.max(view_width),
            height,
            sheet: None,
        }
    }

    /// With a cover sheet of `size` (pt, with its bleed) above the pages,
    /// fitted to the view's width.
    pub fn under(mut self, size: (f32, f32), view_width: f32, zoom: f32) -> Self {
        if self.scale <= 0.0 || size.0 <= 0.0 {
            return self;
        }
        let scale = zoom * ((view_width - 48.0) / size.0).max(0.2);
        let (width, height) = (size.0 * scale, size.1 * scale);
        self.width = self.width.max(width + 2.0 * PAD_SIDE);
        self.sheet = Some(Placed {
            x: (self.width - width) / 2.0,
            y: PAD_TOP,
            width,
            height,
            scale,
        });
        self.height += self.above();
        self
    }

    /// The room the cover sheet takes above the first page's row.
    fn above(&self) -> f32 {
        self.sheet.map_or(0.0, |s| s.height + SHEET_GAP)
    }

    /// The top left corner of page `index` (from 0).
    pub fn position(&self, index: usize) -> (f32, f32) {
        // The first page stands alone, in the middle.
        let (row, x) = match index {
            0 => (0, (self.width - self.page_width) / 2.0),
            _ => {
                let left = (self.width - 2.0 * self.page_width - SPREAD_GAP) / 2.0;
                let side = ((index - 1) % 2) as f32;
                (index.div_ceil(2), left + side * (self.page_width + SPREAD_GAP))
            }
        };
        (
            x,
            PAD_TOP + self.above() + row as f32 * (self.page_height + ROW_GAP),
        )
    }

    /// The pages of the rows that reach into `from..to`.
    pub fn visible(&self, from: f32, to: f32) -> std::ops::Range<usize> {
        if self.pages == 0 || self.page_height <= 0.0 {
            return 0..0;
        }
        let step = self.page_height + ROW_GAP;
        let top = PAD_TOP + self.above();
        let row = |y: f32| ((y - top) / step).floor().max(0.0) as usize;
        let (first, last) = (row(from), row(to));
        // Row 0 holds page 0; row r the pages 2r - 1 and 2r.
        let start = (2 * first).saturating_sub(1).min(self.pages);
        let end = (2 * last + 1).min(self.pages);
        start..end.max(start)
    }

    /// The page under a point of the content, and the point on it.
    pub fn page_at(&self, x: f32, y: f32) -> Option<(usize, f32, f32)> {
        self.visible(y, y).find_map(|index| {
            let (left, top) = self.position(index);
            let inside =
                x >= left && x <= left + self.page_width && y >= top && y <= top + self.page_height;
            inside.then_some((index, x - left, y - top))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_spread_fits_the_view_at_100_percent() {
        let s = Spreads::new((420.0, 595.0), 5, 900.0, 1.0);
        assert!((2.0 * s.page_width + SPREAD_GAP - (900.0 - 48.0)).abs() < 2.0);
        assert_eq!(s.width, 900.0);
        // Page 1 stands alone in the middle, 2 and 3 face each other.
        let (x0, y0) = s.position(0);
        let (x1, y1) = s.position(1);
        let (x2, y2) = s.position(2);
        assert!((x0 + s.page_width / 2.0 - s.width / 2.0).abs() < 0.5);
        assert!(x1 < x0 && x0 < x2 && y1 > y0 && y2 == y1);
    }

    #[test]
    fn a_cover_sheet_stands_above_the_pages() {
        let bare = Spreads::new((420.0, 595.0), 3, 900.0, 1.0);
        let s = bare.under((900.0, 600.0), 900.0, 1.0);
        let sheet = s.sheet.expect("placed");
        assert_eq!(sheet.width, 900.0 - 48.0);
        let below = sheet.height + SHEET_GAP;
        assert_eq!(s.position(0).1, bare.position(0).1 + below);
        assert_eq!(s.height, bare.height + below);
        assert_eq!(s.visible(below, below + 40.0), bare.visible(0.0, 40.0));
        assert_eq!(sheet.point(sheet.x + 3.0, sheet.y + 4.0), Some((3.0, 4.0)));
        assert_eq!(sheet.point(sheet.x, s.position(0).1), None);
    }

    #[test]
    fn the_rows_in_view_hold_the_pages() {
        let s = Spreads::new((420.0, 595.0), 7, 900.0, 1.0);
        assert_eq!(s.visible(0.0, 10.0), 0..1);
        let (_, y) = s.position(3);
        assert_eq!(s.visible(y + 1.0, y + 2.0), 3..5);
        assert_eq!(s.visible(y, s.height), 3..7);
        let (x, y) = s.position(4);
        assert_eq!(s.page_at(x + 5.0, y + 7.0), Some((4, 5.0, 7.0)));
        assert_eq!(s.page_at(x + 5.0, y - 3.0), None);
    }
}
