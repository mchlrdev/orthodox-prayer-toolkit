//! Line breaking over the opportunities of one hard line: each line takes what
//! fits, or, for justified print, optimal breaking (Knuth and Plass). The costs
//! follow Typst's (`typst-layout` 0.15, `inline/linebreak.rs`,
//! Apache-2.0; see `NOTICE.md`), so that print stays close to what it was.

use unicode_segmentation::UnicodeSegmentation;

use crate::shape::{BreakKind, Display, Opportunity, Segment};

const HYPHEN_COST: f32 = 135.0;
const RUNT_COST: f32 = 100.0;
/// A break inside a word that fits no line: only when nothing else does.
const EMERGENCY_COST: f32 = 10_000.0;
/// Spaces may grow to 150 %; how far they shrink is the cell's choice.
const STRETCH: f32 = 0.5;

pub(crate) struct Measure {
    /// Room of the hard line's first line and of the others.
    pub first: f32,
    pub rest: f32,
    /// Choose the breaks of a justified paragraph together; else each line
    /// takes what fits, as ragged text does in a browser and in Typst.
    pub optimize: bool,
    /// The share of its width a space may lose.
    pub shrink: f32,
    pub size: f32,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Break {
    pub start: usize,
    pub line: Opportunity,
}

/// The opportunities, with breaks inside any word wider than a line.
fn with_emergencies(segment: &Segment, display: &Display, width: f32) -> Option<Vec<Opportunity>> {
    let mut start = segment.range.start;
    let too_wide = segment.opportunities.iter().any(|o| {
        let wide = o.end > start && segment.width(start, o.end) > width;
        start = o.next;
        wide
    });
    if !too_wide {
        return None;
    }
    let mut out = Vec::new();
    let mut start = segment.range.start;
    for o in &segment.opportunities {
        if o.end > start && segment.width(start, o.end) > width {
            for (i, _) in display.text[start..o.end].grapheme_indices(true).skip(1) {
                let at = start + i;
                out.push(Opportunity {
                    end: at,
                    next: at,
                    kind: BreakKind::Emergency,
                    hyphen: None,
                });
            }
        }
        out.push(*o);
        start = o.next;
    }
    Some(out)
}

/// Each line up to the last opportunity that fits; a word wider than the line
/// stands alone.
fn first_fit(segment: &Segment, opps: &[Opportunity], m: &Measure) -> Vec<Break> {
    let mut out = Vec::new();
    let mut start = segment.range.start;
    let mut fits: Option<Opportunity> = None;
    let mut i = 0;
    while let Some(&opp) = opps.get(i) {
        let end = opp.end.max(start);
        let width = if end > start {
            segment.width(start, end) - segment.trailing_tracking(end)
                + opp.hyphen.map_or(0.0, |h| h.2)
        } else {
            0.0
        };
        let room = if out.is_empty() { m.first } else { m.rest };
        if width > room + 0.01
            && let Some(line) = fits.take()
        {
            out.push(Break { start, line });
            start = line.next;
            // The same opportunity again, on the new line.
            continue;
        }
        fits = Some(opp);
        i += 1;
    }
    if let Some(line) = fits {
        out.push(Break { start, line });
    }
    out
}

pub(crate) fn break_segment(segment: &Segment, display: &Display, m: &Measure) -> Vec<Break> {
    let start = segment.range.start;
    let natural = segment.width(start, segment.range.end);
    let last = *segment.opportunities.last().expect("the end of the line");
    // Most lines of a prayer fit: nothing to choose.
    if natural - segment.trailing_tracking(last.end) <= m.first + 0.01 {
        return vec![Break { start, line: last }];
    }
    let owned = with_emergencies(segment, display, m.first.min(m.rest));
    let opps: &[Opportunity] = owned.as_deref().unwrap_or(&segment.opportunities);
    if !m.optimize {
        return first_fit(segment, opps, m);
    }

    struct Node {
        total: f32,
        from: usize,
        dash: bool,
    }
    // Node 0 is the start; node i ends a line at opportunity i - 1.
    let mut nodes: Vec<Node> = vec![Node {
        total: 0.0,
        from: 0,
        dash: false,
    }];
    for (j, opp) in opps.iter().enumerate() {
        // The last line is never stretched, so a short one costs nothing; it
        // may shrink like any line (as in Typst).
        let mandatory = opp.kind == BreakKind::End;
        let mut best = Node {
            total: f32::INFINITY,
            from: 0,
            dash: false,
        };
        for i in (0..=j).rev() {
            let from = if i == 0 { start } else { opps[i - 1].next };
            let end = opp.end.max(from);
            let width = if end > from {
                segment.width(from, end) - segment.trailing_tracking(end)
                    + opp.hyphen.map_or(0.0, |h| h.2)
            } else {
                0.0
            };
            let room = if i == 0 { m.first } else { m.rest };
            let (space_width, spaces) = segment.spaces(from, end);
            let delta = room - width;
            let adjust = space_width * if delta >= 0.0 { STRETCH } else { m.shrink };
            let mut ratio = if delta.abs() < 0.001 {
                0.0
            } else {
                delta / adjust
            };
            if ratio > 1.0 {
                ratio = 1.0 + (delta - adjust) / (spaces.max(1) as f32) / (m.size / 2.0);
            }
            let ratio = ratio.clamp(-2.0, 10.0);
            let overfull = ratio < -1.0;
            let badness = if overfull {
                1_000_000.0
            } else if !mandatory || ratio < 0.0 {
                100.0 * ratio.abs().powi(3)
            } else {
                0.0
            };
            let mut penalty = 0.0;
            // A single word left on the last line.
            if mandatory && i == j && j > 0 {
                penalty += RUNT_COST;
            }
            let dash = matches!(opp.kind, BreakKind::Hyphen(..) | BreakKind::Dash);
            match opp.kind {
                BreakKind::Hyphen(l, r) => {
                    let steps = 5u8.saturating_sub(l) + 5u8.saturating_sub(r);
                    penalty += (1.0 + 0.15 * f32::from(steps)) * HYPHEN_COST;
                }
                BreakKind::Emergency => penalty += EMERGENCY_COST,
                _ => {}
            }
            if dash && nodes[i].dash {
                penalty += HYPHEN_COST;
            }
            let cost = 1.0 + badness + penalty;
            let total = nodes[i].total + cost * cost;
            if total < best.total {
                best = Node {
                    total,
                    from: i,
                    dash,
                };
            }
            // Longer lines only get tighter.
            if overfull {
                break;
            }
        }
        nodes.push(best);
    }

    let mut lines = Vec::new();
    let mut at = opps.len();
    while at > 0 {
        let from = nodes[at].from;
        let start = if from == 0 {
            start
        } else {
            opps[from - 1].next
        };
        lines.push(Break {
            start,
            line: opps[at - 1],
        });
        at = from;
    }
    lines.reverse();
    lines
}
