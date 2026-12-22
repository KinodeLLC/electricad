//! Booleans as the user means them: near misses between faces that were meant
//! to be flush are lined up first, and the result is cleaned.
use crate::arrange::{boolean, Op};
use crate::math::*;
use crate::solid::{Solid, TINY};
use crate::surf::Surf;
use crate::tidy::tidy;

struct Flat {
    f: u32,
    n: V3,
    d: f64,
    lo: V3,
    hi: V3,
}
fn flats(s: &Solid) -> Vec<Flat> {
    let mut out: Vec<Option<Flat>> = s
        .s
        .iter()
        .enumerate()
        .map(|(i, q)| match q {
            Surf::Plane { n, d } => {
                let big = v(f64::MAX, f64::MAX, f64::MAX);
                Some(Flat { f: i as u32, n: *n, d: *d, lo: big, hi: -big })
            }
            _ => None,
        })
        .collect();
    for (i, f) in s.f.iter().enumerate() {
        if let Some(x) = &mut out[*f as usize] {
            let (l, h) = s.tri_box(i);
            x.lo = x.lo.min(l);
            x.hi = x.hi.max(h);
        }
    }
    out.into_iter().flatten().filter(|x| x.lo.x <= x.hi.x).collect()
}
/// Pairs of flat faces that lie in nearly one plane and could touch, with +1
/// when they face the same way.
fn flush(a: &Solid, b: &Solid) -> Vec<(Flat, Flat, f64)> {
    let mut out = vec![];
    let q = flats(b);
    for x in flats(a) {
        for y in &q {
            let c = x.n.dot(y.n);
            let gap = (x.d - y.d * c.signum()).abs();
            let e = v(TINY, TINY, TINY) * 2.;
            let (l, h) = (x.lo - e, x.hi + e);
            let apart = y.lo.x > h.x || y.lo.y > h.y || y.lo.z > h.z || y.hi.x < l.x || y.hi.y < l.y || y.hi.z < l.z;
            if x.n.cross(y.n).len() < 1e-6 && gap < TINY && !apart {
                out.push((Flat { ..x }, Flat { ..*y }, c.signum()));
            }
        }
    }
    out
}
fn axis_of(n: V3) -> Option<usize> {
    (0..3).find(|k| n.get(*k).abs() > 1. - 1e-12)
}
/// Puts every point of an axis-aligned face at one exact height.
fn level(s: &mut Solid, f: u32, k: usize, h: f64) {
    for i in 0..s.t.len() {
        if s.f[i] == f {
            for x in s.t[i] {
                s.v[x as usize].set(k, h);
            }
        }
    }
    if let Surf::Plane { n, d } = &mut s.s[f as usize] {
        *d = n.get(k) * h;
    }
}
fn level_all(a: &mut Solid, b: &mut Solid) {
    for (x, y, _) in flush(a, b) {
        if let Some(k) = axis_of(x.n) {
            let h = snap(x.n * x.d).get(k);
            level(a, x.f, k, h);
            level(b, y.f, k, h);
        }
    }
}

pub fn combine(a: &Solid, b: &Solid, op: Op) -> Result<Solid, String> {
    if a.t.is_empty() || b.t.is_empty() {
        return Ok(match op {
            Op::Fuse if a.t.is_empty() => b.clone(),
            Op::Common => Solid::default(),
            _ => a.clone(),
        });
    }
    let (mut x, mut y) = (a.clone(), b.clone());
    // slanted faces that touch: turn the pair so that they lie level
    let tilted: Vec<V3> = flush(a, b).iter().map(|p| p.0.n).filter(|n| axis_of(*n).is_none()).collect();
    let mut back = None;
    if let Some(n) = tilted.first() {
        let other = tilted.iter().find(|m| m.dot(*n).abs() < 1e-7).copied().unwrap_or(n.any_perp());
        let turn = Xf::frame(*n, other);
        x = straight(&x, &turn);
        y = straight(&y, &turn);
        back = Some(turn.inverse_rotation());
    }
    level_all(&mut x, &mut y);
    nudge(&x, &mut y, op);
    let mut out = boolean(&x, &y, op);
    // an unlucky near miss: shift one part by less than the clean-up size
    for (i, d) in [v(3., 1., 2.), v(-2., 3., 1.), v(1., -2., -3.)].iter().enumerate() {
        if out.is_ok() {
            break;
        }
        let moved = y.moved(&Xf::moved(*d * (1e-6 * (i + 1) as f64)));
        out = boolean(&x, &moved, op);
    }
    let mut out = out.map_err(|e| format!("Could not combine these shapes: {e}"))?;
    tidy(&mut out);
    if let Some(t) = back {
        out = straight(&out, &t);
    }
    Ok(out)
}
/// Rotation that also cleans rounding noise out of plane directions.
fn straight(s: &Solid, x: &Xf) -> Solid {
    let mut o = s.moved(x);
    for q in &mut o.s {
        if let Surf::Plane { n, .. } = q {
            if let Some(k) = (0..3).find(|k| n.get(*k).abs() > 1. - 1e-11) {
                let mut m = ZERO;
                m.set(k, n.get(k).signum());
                *n = m;
            }
        }
    }
    let list: Vec<(u32, usize, f64)> = o
        .s
        .iter()
        .enumerate()
        .filter_map(|(i, q)| match q {
            Surf::Plane { n, d } => axis_of(*n).map(|k| (i as u32, k, snap(*n * *d).get(k))),
            _ => None,
        })
        .collect();
    for (f, k, h) in list {
        level(&mut o, f, k, h);
    }
    o
}
/// Slanted pairs that could not be levelled: overlap them by a hair, so no
/// paper-thin gap or skin is left between them.
fn nudge(a: &Solid, b: &mut Solid, op: Op) {
    for (x, y, way) in flush(a, b) {
        if axis_of(x.n).is_some() {
            continue;
        }
        let push = match (op, way > 0.) {
            (Op::Fuse, false) | (Op::Cut, true) => 1.,
            _ => -1.,
        };
        let mut done = vec![false; b.v.len()];
        for i in 0..b.t.len() {
            if b.f[i] == y.f {
                for p in b.t[i] {
                    if !std::mem::replace(&mut done[p as usize], true) {
                        b.v[p as usize] = snap(b.v[p as usize] + y.n * (push * TINY * 0.3));
                    }
                }
            }
        }
    }
}
