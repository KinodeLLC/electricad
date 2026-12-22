//! Sizes, distances and display meshes.
use crate::math::*;
use crate::solid::{Bvh, Edge, Shape, Solid};
use crate::surf::Surf;

/// Volume, area and centre of mass, plus the area of each triangle's patch.
pub struct Mass {
    pub volume: f64,
    pub area: f64,
    pub centre: V3,
    pub patch: Vec<f64>,
}
fn raw(s: &Solid, o: V3) -> (f64, V3, Vec<f64>) {
    let mut vol = 0.;
    let mut mom = ZERO;
    let mut area = vec![];
    for t in &s.t {
        let [a, b, c] = t.map(|x| s.v[x as usize] - o);
        let k = a.dot(b.cross(c)) / 6.;
        vol += k;
        mom = mom + (a + b + c) * (k / 4.);
        area.push((b - a).cross(c - a).len() / 2.);
    }
    (vol, mom, area)
}
/// Measures the mesh and a finer copy, and extends the trend to the true
/// curved shape (Richardson extrapolation).
pub fn mass(s: &Solid) -> Mass {
    if s.t.is_empty() {
        return Mass { volume: 0., area: 0., centre: ZERO, patch: vec![] };
    }
    let (lo, hi) = s.bounds();
    let o = (lo + hi) * 0.5;
    let (mut vol, mut mom, mut patch) = raw(s, o);
    if s.s.iter().any(|q| !q.is_plane() && !q.is_free()) {
        let one = s.finer();
        let (v1, m1, a1) = raw(&one, o);
        let (v2, m2, a2) = raw(&one.finer(), o);
        // errors shrink by 4 per step, and by 8 next to a cone's tip; these
        // weights cancel both
        let w = |x: f64, y: f64, z: f64| (32. * z - 12. * y + x) / 21.;
        vol = w(vol, v1, v2);
        mom = (m2 * 32. - m1 * 12. + mom) * (1. / 21.);
        for (i, a) in patch.iter_mut().enumerate() {
            *a = w(*a, a1[i * 4..i * 4 + 4].iter().sum(), a2[i * 16..i * 16 + 16].iter().sum());
        }
    }
    let centre = if vol.abs() > 1e-12 { o + mom * (1. / vol) } else { o };
    Mass { volume: vol, area: patch.iter().sum(), centre, patch }
}

/// Bounds of the true shape: flats sit just inside the curve they stand for.
pub fn bounds(s: &Solid) -> (V3, V3) {
    let (lo, hi) = s.bounds();
    if s.s.iter().all(|q| q.is_plane() || q.is_free()) {
        return (lo, hi);
    }
    let (l, h) = s.finer().bounds();
    (lo.min(l), hi.max(h))
}

pub fn length(s: &Solid, e: &Edge) -> f64 {
    let p: Vec<V3> = e.path.iter().map(|i| s.v[*i as usize]).collect();
    match e.shape {
        Shape::Circle { r, .. } => p.windows(2).map(|w| 2. * r * ((w[1] - w[0]).len() / 2. / r).min(1.).asin()).sum(),
        _ => p.windows(2).map(|w| (w[1] - w[0]).len()).sum(),
    }
}
pub fn middle(s: &Solid, e: &Edge) -> V3 {
    let p: Vec<V3> = e.path.iter().map(|i| s.v[*i as usize]).collect();
    let all: f64 = p.windows(2).map(|w| (w[1] - w[0]).len()).sum();
    let mut left = all / 2.;
    for w in p.windows(2) {
        let l = (w[1] - w[0]).len();
        if left <= l {
            let q = w[0].lerp(w[1], left / l.max(1e-12));
            if let Shape::Circle { o, r, .. } = e.shape {
                return o + (q - o).unit() * r;
            }
            return q;
        }
        left -= l;
    }
    p[0]
}

pub struct View {
    pub p: Vec<f32>,
    pub n: Vec<f32>,
    pub i: Vec<u32>,
    pub face: Vec<[u32; 3]>,
    pub line: Vec<f32>,
    pub edge: Vec<[u32; 3]>,
}
pub fn view(s: &Solid, tol: f64) -> View {
    let side = s.sides();
    let (face, count) = s.faces(&side);
    let edges = s.edges(&side, &face);
    let mut fine;
    let mut shown = s;
    let mut tri_face = face.clone();
    if tol < 0.005 && s.s.iter().any(|q| !q.is_plane() && !q.is_free()) {
        fine = s.finer();
        tri_face = face.iter().flat_map(|f| [*f; 4]).collect();
        fine.s = s.s.clone();
        shown = &fine;
    }
    let mut by = vec![vec![]; count];
    for (i, f) in tri_face.iter().enumerate() {
        by[*f as usize].push(i);
    }
    let mut out = View { p: vec![], n: vec![], i: vec![], face: vec![], line: vec![], edge: vec![] };
    let mut round: Vec<Vec<u32>> = vec![vec![]; shown.v.len()];
    for (i, t) in shown.t.iter().enumerate() {
        if shown.s[shown.f[i] as usize].is_free() {
            for x in t {
                round[*x as usize].push(i as u32);
            }
        }
    }
    let mut slot = vec![(u32::MAX, 0u32); shown.v.len()];
    for (f, list) in by.iter().enumerate() {
        let start = out.i.len() as u32;
        for &i in list {
            let q = shown.s[shown.f[i] as usize];
            let n = shown.normal(i);
            for x in shown.t[i] {
                let p = shown.v[x as usize];
                if !q.is_free() && slot[x as usize].0 == f as u32 {
                    out.i.push(slot[x as usize].1);
                    continue;
                }
                let m = if q.is_free() {
                    // no formula: blend with neighbours that face a similar way
                    let u = n.unit();
                    let near = round[x as usize].iter().filter(|k| tri_face[**k as usize] == f as u32);
                    let sum = near.map(|k| shown.normal(*k as usize)).filter(|m| m.unit().dot(u) > 0.8).fold(ZERO, |a, b| a + b);
                    if sum.len() > 0. {
                        sum.unit()
                    } else {
                        u
                    }
                } else {
                    q.normal(p, n.unit())
                };
                let id = out.p.len() as u32 / 3;
                slot[x as usize] = (f as u32, id);
                out.p.extend([p.x as f32, p.y as f32, p.z as f32]);
                out.n.extend([m.x as f32, m.y as f32, m.z as f32]);
                out.i.push(id);
            }
        }
        out.face.push([f as u32, start, out.i.len() as u32 - start]);
    }
    for (k, e) in edges.iter().enumerate() {
        let start = out.line.len() as u32 / 3;
        for w in e.path.windows(2) {
            for x in w {
                let p = s.v[*x as usize];
                out.line.extend([p.x as f32, p.y as f32, p.z as f32]);
            }
        }
        out.edge.push([k as u32, start, out.line.len() as u32 / 3 - start]);
    }
    out
}

/// The point of a triangle nearest to p.
pub fn nearest(p: V3, [a, b, c]: [V3; 3]) -> V3 {
    let (ab, ac) = (b - a, c - a);
    let n = ab.cross(ac);
    let nn = n.dot(n);
    if nn > 0. {
        let w = p - a;
        let (u, t) = (w.cross(ac).dot(n) / nn, ab.cross(w).dot(n) / nn);
        if u >= 0. && t >= 0. && u + t <= 1. {
            return p - n * (w.dot(n) / nn);
        }
    }
    let seg = |a: V3, b: V3| {
        let d = b - a;
        let t = if d.dot(d) > 0. { ((p - a).dot(d) / d.dot(d)).clamp(0., 1.) } else { 0. };
        a + d * t
    };
    let far = |q: &V3| (*q - p).len();
    [seg(a, b), seg(b, c), seg(c, a)].into_iter().min_by(|x, y| far(x).total_cmp(&far(y))).unwrap()
}
fn point_tri(p: V3, t: [V3; 3]) -> f64 {
    (nearest(p, t) - p).len()
}
fn seg_seg(p: V3, q: V3, a: V3, b: V3) -> f64 {
    let (d, e, r) = (q - p, b - a, p - a);
    let (dd, ee, de) = (d.dot(d), e.dot(e), d.dot(e));
    let (dr, er) = (d.dot(r), e.dot(r));
    let den = dd * ee - de * de;
    let mut s = if den > 1e-18 { ((de * er - ee * dr) / den).clamp(0., 1.) } else { 0. };
    let t = if ee > 0. { ((de * s + er) / ee).clamp(0., 1.) } else { 0. };
    s = if dd > 0. { ((de * t - dr) / dd).clamp(0., 1.) } else { s };
    (r + d * s - e * t).len()
}
fn pierces(p: V3, q: V3, [a, b, c]: [V3; 3]) -> bool {
    let vol = |a: V3, b: V3, c: V3, d: V3| (b - a).cross(c - a).dot(d - a);
    let (x, y) = (vol(a, b, c, p), vol(a, b, c, q));
    if x * y >= 0. {
        return false;
    }
    let (u, w, z) = (vol(p, q, a, b), vol(p, q, b, c), vol(p, q, c, a));
    (u >= 0. && w >= 0. && z >= 0.) || (u <= 0. && w <= 0. && z <= 0.)
}
pub fn tri_tri(a: [V3; 3], b: [V3; 3]) -> f64 {
    let mut m = f64::MAX;
    for i in 0..3 {
        let j = (i + 1) % 3;
        if pierces(a[i], a[j], b) || pierces(b[i], b[j], a) {
            return 0.;
        }
        m = m.min(point_tri(a[i], b)).min(point_tri(b[i], a));
        for k in 0..3 {
            m = m.min(seg_seg(a[i], a[j], b[k], b[(k + 1) % 3]));
        }
    }
    m
}
pub fn distance(a: &Solid, b: &Solid) -> f64 {
    if a.t.is_empty() || b.t.is_empty() {
        return f64::INFINITY;
    }
    let inside = |s: &Solid, o: &Solid| crate::arrange::winding(s, o.v[0], &[]) > 0.5;
    if inside(a, b) || inside(b, a) {
        return 0.;
    }
    let (x, y) = (Bvh::new(a), Bvh::new(b));
    let gap = |i: u32, j: u32| {
        let ((l, h, ..), (m, k, ..)) = (x.nodes[i as usize], y.nodes[j as usize]);
        let d = (l - k).max(m - h).max(ZERO);
        d.len()
    };
    let size = |(l, h, ..): (V3, V3, u32, u32)| (h - l).len();
    let mut best = f64::MAX;
    let mut todo = vec![(gap(0, 0), 0u32, 0u32)];
    while let Some((g, i, j)) = todo.pop() {
        if g >= best {
            continue;
        }
        let (ci, cj) = (x.children(i), y.children(j));
        let split_a = match (&ci, &cj) {
            (Err(p), Err(q)) => {
                for s in *p {
                    for t in *q {
                        let (s, t) = (a.t[*s as usize], b.t[*t as usize]);
                        best = best.min(tri_tri(s.map(|k| a.v[k as usize]), t.map(|k| b.v[k as usize])));
                    }
                }
                continue;
            }
            (Ok(_), Err(_)) => true,
            (Err(_), Ok(_)) => false,
            _ => size(x.nodes[i as usize]) > size(y.nodes[j as usize]),
        };
        let mut two = if split_a {
            let (p, q) = ci.unwrap();
            [(gap(p, j), p, j), (gap(q, j), q, j)]
        } else {
            let (p, q) = cj.unwrap();
            [(gap(i, p), i, p), (gap(i, q), i, q)]
        };
        two.sort_by(|a, b| b.0.total_cmp(&a.0));
        todo.extend(two);
    }
    if best < 1e-7 {
        0.
    } else {
        best
    }
}

/// Kind number, key point, direction and radius of a face's surface.
pub fn describe(q: &Surf) -> (u32, V3, V3, f64) {
    match *q {
        Surf::Plane { n, d } => (0, n * d, n, 0.),
        Surf::Cyl { o, a, r } => (1, o, a, r),
        Surf::Cone { o, a, .. } => (2, o, a, 0.),
        Surf::Sphere { o, r } => (3, o, ZERO, r),
        Surf::Torus { o, a, r, .. } => (4, o, a, r),
        Surf::Free(_) => (5, ZERO, ZERO, 0.),
    }
}
