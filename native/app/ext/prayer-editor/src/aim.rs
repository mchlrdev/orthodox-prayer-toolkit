//! The way to a row's bar. The bar of buttons floats above its row, over the
//! row before: while the pointer heads for it, that row in between must not
//! take over. "Heads for it" is a triangle, from where the pointer left the row
//! to the bar's two far corners.

use prayer_typeset::Rect;

type Point = (f32, f32);

/// Room around the bar, so a hand need not aim exactly.
const ROOM: f32 = 10.0;

#[derive(Debug, Default)]
pub struct Aim {
    /// The last place in the bar's own row.
    from: Option<Point>,
    /// The pointer rested on the way: it means what it is over.
    rested: bool,
}

impl Aim {
    /// The pointer is in the bar's row, at `at`.
    pub fn start(&mut self, at: Point) {
        self.from = Some(at);
        self.rested = false;
    }

    /// The pointer went elsewhere, or came to rest.
    pub fn stop(&mut self) {
        self.from = None;
        self.rested = true;
    }

    /// The pointer left the surface, perhaps onto the bar: coming back beside
    /// the bar counts as the bar still.
    pub fn leave(&mut self) {
        self.from = None;
        self.rested = false;
    }

    /// Whether the pointer at `at` is on its way to `bar`, or beside it.
    pub fn holds(&self, at: Point, bar: Rect) -> bool {
        if self.rested {
            return false;
        }
        let (left, top) = (bar.x - ROOM, bar.y - ROOM);
        let (right, bottom) = (bar.x + bar.width + ROOM, bar.y + bar.height + ROOM);
        if (left..=right).contains(&at.0) && (top..=bottom).contains(&at.1) {
            return true;
        }
        let Some(from) = self.from else { return false };
        // The triangles from there over each side of the bar: together, all
        // that lies between.
        let corners = [(left, top), (right, top), (right, bottom), (left, bottom)];
        (0..4).any(|i| in_triangle(at, from, corners[i], corners[(i + 1) % 4]))
    }
}

fn in_triangle(p: Point, a: Point, b: Point, c: Point) -> bool {
    let side = |a: Point, b: Point| (p.0 - b.0) * (a.1 - b.1) - (a.0 - b.0) * (p.1 - b.1);
    let sides = [side(a, b), side(b, c), side(c, a)];
    !(sides.iter().any(|s| *s < 0.0) && sides.iter().any(|s| *s > 0.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 200 wide, above a row that begins at y 100.
    const BAR: Rect = Rect {
        x: 600.0,
        y: 66.0,
        width: 200.0,
        height: 30.0,
    };

    /// Whether every point of the straight way is held.
    fn way(aim: &Aim, from: Point, to: Point) -> bool {
        (0..=40).all(|i| {
            let t = i as f32 / 40.0;
            let at = (from.0 + (to.0 - from.0) * t, from.1 + (to.1 - from.1) * t);
            aim.holds(at, BAR)
        })
    }

    #[test]
    fn the_way_to_every_corner_of_the_bar_is_held() {
        for from in [
            (40.0, 101.0),
            (500.0, 130.0),
            (700.0, 101.0),
            (850.0, 110.0),
        ] {
            let mut aim = Aim::default();
            aim.start(from);
            for to in [
                (601.0, 67.0),
                (799.0, 67.0),
                (601.0, 95.0),
                (799.0, 95.0),
                (700.0, 80.0),
            ] {
                assert!(way(&aim, from, to), "{from:?} {to:?}");
            }
        }
    }

    #[test]
    fn the_way_to_another_row_is_not() {
        let mut aim = Aim::default();
        aim.start((300.0, 101.0));
        // Up into the row before, away to the left, down past the row.
        for at in [(300.0, 80.0), (250.0, 95.0), (300.0, 160.0)] {
            assert!(!aim.holds(at, BAR), "{at:?}");
        }
    }

    #[test]
    fn a_rest_ends_it_until_the_row_is_entered_again() {
        let mut aim = Aim::default();
        aim.start((500.0, 101.0));
        assert!(aim.holds((560.0, 95.0), BAR));
        aim.stop();
        assert!(!aim.holds((560.0, 95.0), BAR));
        aim.start((500.0, 101.0));
        assert!(aim.holds((560.0, 95.0), BAR));
    }

    #[test]
    fn slipping_off_the_bar_keeps_it() {
        let mut aim = Aim::default();
        aim.start((500.0, 101.0));
        aim.leave();
        assert!(aim.holds((700.0, 60.0), BAR));
        assert!(!aim.holds((560.0, 80.0), BAR));
        assert!(!aim.holds((700.0, 40.0), BAR));
    }
}
