//! Booleans as the user means them: near misses between faces that were meant
//! to be flush are lined up first, and the result is cleaned.
use crate::arrange::{boolean_marked, heal, Map, Op};
use crate::math::*;
use crate::solid::{Shape, Solid, TINY};
use crate::surf::Surf;
use crate::tidy::tidy_near;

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

/// Round edges of a solid: centre, axis, radius and the points along it.
type Ring = (V3, V3, f64, Vec<u32>);
fn rings(s: &Solid) -> Vec<Ring> {
    let round = |f: &u32| !matches!(s.s[*f as usize], Surf::Plane { .. } | Surf::Free(_));
    if !s.f.iter().any(round) {
        return vec![];
    }
    let side = s.sides();
    let (face, _) = s.faces(&side);
    let list = s.edges(&side, &face).into_iter();
    list.filter_map(|e| match e.shape {
        Shape::Circle { o, a, r } => {
            let mut p = e.path;
            if e.closed && p[0] != p[p.len() - 1] {
                p.push(p[0]);
            }
            Some((o, a, r, p))
        }
        _ => None,
    })
    .collect()
}
/// Where both solids have round edges of one size about one axis, gives each
/// the points of the other, so that the two run along the same chords.
fn share_rings(a: &mut Solid, b: &mut Solid) {
    let (p, q) = (rings(a), rings(b));
    let mut add: [Vec<(u32, u32, V3)>; 2] = Default::default();
    let mut look = |x: &Ring, y: &Ring, s: &Solid, o: &Solid, k: usize| {
        for w in x.3.windows(2) {
            let (g, h) = (s.v[w[0] as usize], s.v[w[1] as usize]);
            let d = h - g;
            for i in &y.3 {
                let c = o.v[*i as usize];
                let c = c - x.1 * (c - x.0).dot(x.1);
                // between the two ends, on their side of the circle
                let at = (c - g).dot(d) / d.dot(d);
                let same_side = (c - x.0).dot((g + h) * 0.5 - x.0) > 0. && d.len() < x.2;
                if same_side && at * d.len() > 2. * TINY && (1. - at) * d.len() > 2. * TINY {
                    add[k].push((w[0].min(w[1]), w[0].max(w[1]), c));
                }
            }
        }
    };
    for x in &p {
        for y in &q {
            let e = TINY;
            if (x.0 - y.0).cross(x.1).len() < e && (x.2 - y.2).abs() < e && x.1.cross(y.1).len() * x.2 < e {
                look(x, y, a, b, 0);
                look(y, x, b, a, 1);
            }
        }
    }
    let [m, n] = add;
    split(a, m);
    split(b, n);
}
/// Puts new points on edges.
fn split(s: &mut Solid, mut add: Vec<(u32, u32, V3)>) {
    if add.is_empty() {
        return;
    }
    // from the low end up, each point once
    let along = |s: &Solid, x: &(u32, u32, V3)| (x.2 - s.v[x.0 as usize]).len();
    add.sort_by(|x, y| (x.0, x.1).cmp(&(y.0, y.1)).then(along(s, x).total_cmp(&along(s, y))));
    add.dedup_by(|x, y| (x.0, x.1) == (y.0, y.1) && (x.2 - y.2).len() < 2. * TINY);
    let mut on: Map<(u32, u32), Vec<u32>> = Default::default();
    for (g, h, c) in add {
        s.v.push(snap(c));
        on.entry((g, h)).or_default().push(s.v.len() as u32 - 1);
    }
    let mut i = 0;
    while i < s.t.len() {
        let t = s.t[i];
        for j in 0..3 {
            let (g, h, c) = (t[j], t[(j + 1) % 3], t[(j + 2) % 3]);
            if let Some(l) = on.get(&(g.min(h), g.max(h))) {
                let mut l = l.clone();
                if g > h {
                    l.reverse();
                }
                // the first piece takes this one's place, the rest go last;
                // each may still have other edges to split
                l.insert(0, g);
                l.push(h);
                s.t[i] = [l[0], l[1], c];
                for w in l[1..].windows(2) {
                    s.t.push([w[0], w[1], c]);
                    s.f.push(s.f[i]);
                }
                break;
            }
        }
        if s.t[i] == t {
            i += 1;
        }
    }
    hug(s);
}
/// Turns diagonals on straight-sided round faces that dip below the surface
/// where a better one exists.
fn hug(s: &mut Solid) {
    for _ in 0..8 {
        let side = s.sides();
        let mut links: Map<(u32, u32), ()> = Default::default();
        for t in &s.t {
            for j in 0..3 {
                links.insert((t[j].min(t[(j + 1) % 3]), t[j].max(t[(j + 1) % 3])), ());
            }
        }
        let mut busy = vec![false; s.t.len()];
        let mut any = false;
        for i in 0..s.t.len() {
            let q = s.s[s.f[i] as usize];
            if !matches!(q, Surf::Cyl { .. } | Surf::Cone { .. }) {
                continue;
            }
            for j in 0..3 {
                let m = side[i][j] as usize;
                if busy[i] || busy[m] || s.f[m] != s.f[i] {
                    continue;
                }
                let (g, h, c) = (s.t[i][j], s.t[i][(j + 1) % 3], s.t[i][(j + 2) % 3]);
                let d = *s.t[m].iter().find(|x| **x != g && **x != h).unwrap();
                let p = |x: u32| s.v[x as usize];
                let dip = |a: u32, b: u32| q.dist((p(a) + p(b)) * 0.5).map_or(0., |x| x.0.abs());
                if c == d || links.contains_key(&(c.min(d), c.max(d))) || dip(c, d) + 1e-6 > dip(g, h) {
                    continue;
                }
                let way = s.normal(i).unit() + s.normal(m).unit();
                let (one, two) = ([g, d, c], [d, h, c]);
                let fine = |t: [u32; 3]| {
                    let n = (p(t[1]) - p(t[0])).cross(p(t[2]) - p(t[0]));
                    n.dot(way) > 0.5 * n.len() * way.len() && n.len() > TINY
                };
                if fine(one) && fine(two) {
                    links.insert((c.min(d), c.max(d)), ());
                    s.t[i] = one;
                    s.t[m] = two;
                    busy[i] = true;
                    busy[m] = true;
                    any = true;
                }
            }
        }
        if !any {
            break;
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
    share_rings(&mut x, &mut y);
    nudge(&x, &mut y, op);
    let mut out = boolean_marked(&x, &y, op);
    // an unlucky near miss: shift one part by less than the clean-up size
    for (i, d) in [v(3., 1., 2.), v(-2., 3., 1.), v(1., -2., -3.)].iter().enumerate() {
        if out.is_ok() {
            break;
        }
        let moved = y.moved(&Xf::moved(*d * (1e-6 * (i + 1) as f64)));
        out = boolean_marked(&x, &moved, op);
    }
    // rounding may have left one of them folded into itself
    if out.is_err() {
        if let (Ok(p), Ok(q)) = (heal(&x), heal(&y)) {
            out = boolean_marked(&p, &q, op);
        }
    }
    let (mut out, touched) = out.map_err(|e| format!("Could not combine these shapes: {e}"))?;
    tidy_near(&mut out, touched);
    if !out.is_closed() {
        // two sheets ended up on one edge: part them again
        let tris = out.t.iter().copied().zip(out.f.iter().copied()).collect();
        out = Solid::from_soup(&out.v, tris, out.s.clone()).map_err(|e| format!("Could not combine these shapes: {e}"))?;
    }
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
