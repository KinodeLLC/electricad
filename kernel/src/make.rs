//! Solids from flat outlines: extrude, revolve, sweep, loft and the basic shapes.
use crate::arrange::{boolean, fill, Op};
use crate::math::*;
use crate::solid::Solid;
use crate::surf::Surf;
use std::f64::consts::{PI, TAU};

type P2 = [f64; 2];
/// Flats per full turn that keep the mesh within a hundredth of a millimetre.
/// Always a multiple of 8, so quarter and eighth points fall on corners.
pub fn steps(r: f64) -> usize {
    let a = (1. - (0.01 / r.max(0.011)).min(0.9)).acos();
    ((PI / a / 8.).ceil() as usize * 8).clamp(24, 256)
}
/// Angles from a0 through sweep. Inner ones sit on fixed fractions of a turn,
/// so arcs with one centre and radius line up however they were drawn.
pub fn angles(a0: f64, sweep: f64, n: usize) -> Vec<f64> {
    let q = TAU / n as f64;
    let (lo, hi) = if sweep > 0. { (a0, a0 + sweep) } else { (a0 + sweep, a0) };
    let mut mid = vec![];
    let mut k = (lo / q + 0.2).ceil();
    while k * q < hi - 0.2 * q {
        mid.push(k * q);
        k += 1.;
    }
    if mid.is_empty() {
        mid.push((lo + hi) / 2.);
    }
    if sweep < 0. {
        mid.reverse();
    }
    let mut out = vec![a0];
    out.extend(mid);
    out.push(a0 + sweep);
    out
}

#[derive(Clone, Copy, Debug)]
pub enum Seg {
    Line,
    Arc { c: P2, r: f64 },
}
/// An outline in the input form: a circle, or points with DXF bulges.
#[derive(Clone, Debug)]
pub enum Loop {
    Circle { c: P2, r: f64 },
    Pts(Vec<[f64; 3]>),
}
#[derive(Clone, Debug)]
pub struct Profile {
    pub outer: Loop,
    pub holes: Vec<Loop>,
}
/// The same outline as short straight pieces, each knowing its true curve.
#[derive(Clone, Debug)]
pub struct Flat {
    pub p: Vec<P2>,
    pub of: Vec<usize>,
    pub seg: Vec<Seg>,
}
fn snap1(x: f64) -> f64 {
    (x * GRID).round() / GRID
}
impl Flat {
    pub fn new(l: &Loop, ccw: bool) -> Result<Flat, String> {
        let mut f = Flat { p: vec![], of: vec![], seg: vec![] };
        match l {
            Loop::Circle { c, r } => {
                if !(*r > 1e-4) {
                    return Err("A circle needs a radius above zero".into());
                }
                let n = steps(*r);
                for i in 0..n {
                    let a = TAU * i as f64 / n as f64;
                    f.p.push([snap1(c[0] + r * a.cos()), snap1(c[1] + r * a.sin())]);
                    f.of.push(0);
                }
                f.seg.push(Seg::Arc { c: *c, r: *r });
            }
            Loop::Pts(p) => {
                for i in 0..p.len() {
                    let (a, b) = (p[i], p[(i + 1) % p.len()]);
                    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
                    let len = dx.hypot(dy);
                    if len < 1e-5 {
                        continue;
                    }
                    let k = f.seg.len();
                    let bulge = a[2];
                    if bulge.abs() < 1e-7 {
                        f.seg.push(Seg::Line);
                        f.p.push([snap1(a[0]), snap1(a[1])]);
                        f.of.push(k);
                        continue;
                    }
                    let sweep = 4. * bulge.atan();
                    let q = (1. - bulge * bulge) / (4. * bulge);
                    let c = [(a[0] + b[0]) / 2. - dy * q, (a[1] + b[1]) / 2. + dx * q];
                    let r = (a[0] - c[0]).hypot(a[1] - c[1]);
                    f.seg.push(Seg::Arc { c, r });
                    let list = angles((a[1] - c[1]).atan2(a[0] - c[0]), sweep, steps(r));
                    for (j, t) in list[..list.len() - 1].iter().enumerate() {
                        let q = if j == 0 { [a[0], a[1]] } else { [c[0] + r * t.cos(), c[1] + r * t.sin()] };
                        f.p.push([snap1(q[0]), snap1(q[1])]);
                        f.of.push(k);
                    }
                }
            }
        }
        if f.p.len() < 3 || !f.p.iter().flatten().all(|x| x.abs() <= LIMIT) {
            return Err("A sketch needs at least three points, within 8 m of the origin".into());
        }
        let s = f.area();
        if s.abs() < 1e-7 {
            return Err("A sketch outline has no area".into());
        }
        if (s > 0.) != ccw {
            f.p.reverse();
            f.of.reverse();
            f.of.rotate_left(1);
        }
        Ok(f)
    }
    fn area(&self) -> f64 {
        let n = self.p.len();
        (0..n).map(|i| (self.p[i], self.p[(i + 1) % n])).map(|(a, b)| (a[0] * b[1] - a[1] * b[0]) / 2.).sum()
    }
}
fn flats(p: &Profile) -> Result<Vec<Flat>, String> {
    let mut out = vec![Flat::new(&p.outer, true)?];
    for h in &p.holes {
        out.push(Flat::new(h, false)?);
    }
    Ok(out)
}
type Build<'a> = dyn Fn(&[Flat]) -> Option<Result<Solid, String>> + 'a;
/// Runs `build` on the whole profile; when holes overlap or leave the outline,
/// builds each loop alone and cuts them instead.
fn with_holes(p: &Profile, build: &Build) -> Result<Solid, String> {
    let f = flats(p)?;
    if let Some(r) = build(&f) {
        return r;
    }
    if p.holes.is_empty() {
        return Err("The sketch outline crosses itself".into());
    }
    let mut out = with_holes(&Profile { outer: p.outer.clone(), holes: vec![] }, build)?;
    for h in &p.holes {
        let hole = with_holes(&Profile { outer: h.clone(), holes: vec![] }, build)?;
        out = crate::ops::combine(&out, &hole, Op::Cut)?;
    }
    Ok(out)
}
fn cap(f: &[Flat]) -> Option<Vec<[usize; 3]>> {
    let loops: Vec<Vec<P2>> = f.iter().map(|x| x.p.clone()).collect();
    // the first loop must hold the others, or the caps would sit outside
    fill(&loops)
}
fn contained(f: &[Flat]) -> bool {
    let q = &f[0].p;
    f[1..].iter().all(|h| {
        let p = h.p[0];
        let mut c = false;
        for i in 0..q.len() {
            let (a, b) = (q[i], q[(i + 1) % q.len()]);
            if (a[1] > p[1]) != (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0] {
                c = !c;
            }
        }
        c
    })
}

pub fn extrude(p: &Profile, h: f64) -> Result<Solid, String> {
    if !(h.abs() > 1e-4) {
        return Err("An extrusion needs a height".into());
    }
    let (z0, z1) = (snap1(h.min(0.)), snap1(h.max(0.)));
    with_holes(p, &|f| {
        if !contained(f) {
            return None;
        }
        let tri = cap(f)?;
        let mut s = Solid::default();
        s.s.push(Surf::plane(v(0., 0., -1.), v(0., 0., z0)));
        s.s.push(Surf::plane(v(0., 0., 1.), v(0., 0., z1)));
        for l in f {
            for q in &l.p {
                s.v.push(v(q[0], q[1], z0));
            }
        }
        let n = s.v.len() as u32;
        for i in 0..n as usize {
            let q = s.v[i];
            s.v.push(v(q.x, q.y, z1));
        }
        for t in tri {
            let t = t.map(|x| x as u32);
            s.t.push([t[0], t[2], t[1]]);
            s.f.push(0);
            s.t.push(t.map(|x| x + n));
            s.f.push(1);
        }
        let mut base = 0;
        for l in f {
            let first = s.s.len();
            for g in &l.seg {
                s.s.push(match g {
                    Seg::Arc { c, r } => Surf::Cyl { o: v(c[0], c[1], 0.), a: v(0., 0., 1.), r: *r },
                    Seg::Line => Surf::free(),
                });
            }
            let m = l.p.len();
            for i in 0..m {
                let (a, b) = ((base + i) as u32, (base + (i + 1) % m) as u32);
                let k = first + l.of[i];
                if let Seg::Line = l.seg[l.of[i]] {
                    let d = s.v[b as usize] - s.v[a as usize];
                    s.s[k] = Surf::plane(v(d.y, -d.x, 0.), s.v[a as usize]);
                }
                s.t.extend([[a, b, b + n], [a, b + n, a + n]]);
                s.f.extend([k as u32; 2]);
            }
            base += m;
        }
        s.merge_surfaces();
        Some(Ok(s))
    })
}

/// Surface made by spinning one profile piece round z.
fn spun(seg: &Seg, a: P2, b: P2) -> Surf {
    let z = v(0., 0., 1.);
    match seg {
        Seg::Arc { c, r } if c[0].abs() < 1e-6 => Surf::Sphere { o: v(0., 0., c[1]), r: *r },
        Seg::Arc { c, r } if c[0] > 0. => Surf::Torus { o: v(0., 0., c[1]), a: z, big: c[0], r: *r },
        Seg::Arc { .. } => Surf::free(),
        Seg::Line => {
            let (dr, dz) = (b[0] - a[0], b[1] - a[1]);
            if dz.abs() < 1e-7 {
                Surf::plane(if dr > 0. { -z } else { z }, v(0., 0., a[1]))
            } else if dr.abs() < 1e-7 {
                Surf::Cyl { o: ZERO, a: z, r: a[0] }
            } else {
                let tip = a[1] - a[0] * dz / dr;
                let l = dr.hypot(dz);
                let up = if dr * dz > 0. { z } else { -z };
                Surf::Cone { o: v(0., 0., tip), a: up, s: dr.abs() / l, c: dz.abs() / l }
            }
        }
    }
}
pub fn revolve(p: &Profile, deg: f64) -> Result<Solid, String> {
    if !(deg.abs() > 1e-3) {
        return Err("A revolve needs an angle".into());
    }
    let full = deg.abs() >= 360. - 1e-6;
    with_holes(p, &|f| {
        if f.iter().any(|l| l.p.iter().any(|q| q[0] < -1e-5)) {
            return Some(Err("The sketch must stay on one side of the axis it turns round".into()));
        }
        let mut f = f.to_vec();
        for q in f.iter_mut().flat_map(|l| l.p.iter_mut()) {
            q[0] = q[0].max(0.);
        }
        if !contained(&f) {
            return None;
        }
        let tri = cap(&f)?;
        let far = f[0].p.iter().fold(0f64, |m, q| m.max(q[0]));
        let n = steps(far);
        let turn: Vec<f64> = if full {
            (0..n).map(|i| TAU * i as f64 / n as f64).collect()
        } else {
            let a = deg.to_radians();
            let mut t = angles(0., a, n);
            if a < 0. {
                t.reverse();
            }
            t
        };
        let mut s = Solid::default();
        let pts: Vec<P2> = f.iter().flat_map(|l| l.p.iter().copied()).collect();
        let mut id = vec![vec![0u32; pts.len()]; turn.len()];
        for (i, q) in pts.iter().enumerate() {
            for (j, a) in turn.iter().enumerate() {
                if j > 0 && q[0] == 0. {
                    id[j][i] = id[0][i];
                    continue;
                }
                id[j][i] = s.v.len() as u32;
                s.v.push(snap(v(q[0] * a.cos(), q[0] * a.sin(), q[1])));
            }
        }
        let mut base = 0;
        for l in &f {
            let m = l.p.len();
            for i in 0..m {
                let k = (i + 1) % m;
                let (a, b) = (l.p[i], l.p[k]);
                if a[0] == 0. && b[0] == 0. {
                    continue;
                }
                s.s.push(spun(&l.seg[l.of[i]], a, b));
                let c = s.s.len() as u32 - 1;
                for j in 0..if full { n } else { turn.len() - 1 } {
                    let (x, y) = (&id[j], &id[(j + 1) % turn.len()]);
                    let (a0, a1, b0, b1) = (x[base + i], y[base + i], x[base + k], y[base + k]);
                    for t in [[a0, a1, b1], [a0, b1, b0]] {
                        if t[0] != t[1] && t[1] != t[2] && t[2] != t[0] {
                            s.t.push(t);
                            s.f.push(c);
                        }
                    }
                }
            }
            base += m;
        }
        if !full {
            for (j, flip) in [(0, false), (turn.len() - 1, true)] {
                let a = turn[j];
                let out = v(a.sin(), -a.cos(), 0.) * if flip { -1. } else { 1. };
                s.s.push(Surf::plane(out, ZERO));
                for t in &tri {
                    let t = t.map(|x| id[j][x]);
                    s.t.push(if flip { [t[0], t[2], t[1]] } else { t });
                    s.f.push(s.s.len() as u32 - 1);
                }
            }
        }
        s.merge_surfaces();
        if !s.is_closed() {
            return Some(Err("The sketch touches the axis at a single point; give it a flat there".into()));
        }
        Some(Ok(s))
    })
}

pub fn sweep(p: &Profile, path: &[V3]) -> Result<Solid, String> {
    let mut path = path.to_vec();
    path.dedup_by(|a, b| (*a - *b).len() < 1e-5);
    if path.len() < 2 {
        return Err("A sweep needs a path of two or more points".into());
    }
    let legs: Vec<V3> = path.windows(2).map(|w| (w[1] - w[0]).unit()).collect();
    if legs.windows(2).any(|w| w[0].dot(w[1]) < -0.999) {
        return Err("The sweep path doubles back on itself".into());
    }
    let n = legs[0];
    let xd = if n.z.abs() > 0.9 { (v(1., 0., 0.) - n * n.x).unit() } else { v(-n.y, n.x, 0.).unit() };
    let yd = n.cross(xd);
    with_holes(p, &|f| {
        if !contained(f) {
            return None;
        }
        let tri = cap(f)?;
        let mut s = Solid::default();
        let pts: Vec<P2> = f.iter().flat_map(|l| l.p.iter().copied()).collect();
        let mut ring: Vec<V3> = pts.iter().map(|q| path[0] + xd * q[0] + yd * q[1]).collect();
        let m = pts.len() as u32;
        s.v.extend(ring.iter().map(|q| snap(*q)));
        let axis_of = |c: &P2| path[0] + xd * c[0] + yd * c[1];
        let mut mids: Vec<Vec<V3>> =
            f.iter().map(|l| l.seg.iter().map(|g| if let Seg::Arc { c, .. } = g { axis_of(c) } else { ZERO }).collect()).collect();
        for (i, d) in legs.iter().enumerate() {
            let cut = legs.get(i + 1).map_or(*d, |e| (*d + *e).unit());
            let slide = |q: V3| q + *d * ((path[i + 1] - q).dot(cut) / d.dot(cut));
            let next: Vec<V3> = ring.iter().map(|q| slide(*q)).collect();
            if next.iter().zip(&ring).any(|(a, b)| (*a - *b).dot(*d) < 1e-4) {
                return Some(Err("The sweep path turns too tightly for this outline".into()));
            }
            let base = i as u32 * m;
            s.v.extend(next.iter().map(|q| snap(*q)));
            let mut at = 0u32;
            for (l, mid) in f.iter().zip(&mut mids) {
                let first = s.s.len();
                for (g, c) in l.seg.iter().zip(mid.iter_mut()) {
                    s.s.push(match g {
                        Seg::Arc { r, .. } => Surf::Cyl { o: *c, a: *d, r: *r },
                        Seg::Line => Surf::free(),
                    });
                    *c = slide(*c);
                }
                let len = l.p.len();
                for j in 0..len {
                    let (a, b) = (at + j as u32, at + ((j + 1) % len) as u32);
                    let k = first + l.of[j];
                    if let Seg::Line = l.seg[l.of[j]] {
                        s.s[k] = Surf::plane((ring[b as usize] - ring[a as usize]).cross(*d), ring[a as usize]);
                    }
                    let (a, b) = (a + base, b + base);
                    s.t.extend([[a, b, b + m], [a, b + m, a + m]]);
                    s.f.extend([k as u32; 2]);
                }
                at += len as u32;
            }
            ring = next;
        }
        let k = s.s.len() as u32;
        let last = legs.len() as u32 * m;
        s.s.push(Surf::plane(-n, path[0]));
        s.s.push(Surf::plane(legs[legs.len() - 1], path[path.len() - 1]));
        for t in tri {
            let t = t.map(|x| x as u32);
            s.t.push([t[0], t[2], t[1]]);
            s.t.push(t.map(|x| x + last));
            s.f.extend([k, k + 1]);
        }
        s.merge_surfaces();
        Some(Ok(s))
    })
}

/// Points at even fractions of an outline's length, from its rightmost side on.
struct Walk {
    p: Vec<P2>,
    at: Vec<f64>,
}
impl Walk {
    fn new(f: &Flat) -> Walk {
        let n = f.p.len() as f64;
        let mid = f.p.iter().fold([0., 0.], |m, q| [m[0] + q[0] / n, m[1] + q[1] / n]);
        // begin where a ray to the right leaves the outline
        let mut best = (f64::MIN, 0, [0., 0.]);
        for i in 0..f.p.len() {
            let (a, b) = (f.p[i], f.p[(i + 1) % f.p.len()]);
            if (a[1] > mid[1]) != (b[1] > mid[1]) {
                let x = a[0] + (b[0] - a[0]) * (mid[1] - a[1]) / (b[1] - a[1]);
                if x > best.0 {
                    best = (x, i, [x, mid[1]]);
                }
            }
        }
        let mut p = vec![best.2];
        p.extend((1..=f.p.len()).map(|k| f.p[(best.1 + k) % f.p.len()]));
        p.push(best.2);
        p.dedup_by(|a, b| (a[0] - b[0]).hypot(a[1] - b[1]) < 1e-5);
        let mut at = vec![0.];
        for w in p.windows(2) {
            at.push(at[at.len() - 1] + (w[0][0] - w[1][0]).hypot(w[0][1] - w[1][1]));
        }
        let l = at[at.len() - 1];
        Walk { p, at: at.iter().map(|x| x / l).collect() }
    }
    fn get(&self, t: f64) -> P2 {
        let i = self.at.partition_point(|x| *x < t).clamp(1, self.at.len() - 1);
        let k = (t - self.at[i - 1]) / (self.at[i] - self.at[i - 1]);
        let (a, b) = (self.p[i - 1], self.p[i]);
        [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]
    }
}
pub fn loft(list: &[(Profile, f64)]) -> Result<Solid, String> {
    if list.len() < 2 {
        return Err("A loft needs two or more outlines".into());
    }
    let mut list = list.to_vec();
    list.sort_by(|a, b| a.1.total_cmp(&b.1));
    if list.windows(2).any(|w| w[1].1 - w[0].1 < 1e-4) {
        return Err("Each loft outline needs its own height".into());
    }
    let holes = list[0].0.holes.len();
    let same_holes = list.iter().all(|l| l.0.holes.len() == holes);
    let mut out = loft_one(&list.iter().map(|l| (&l.0.outer, l.1)).collect::<Vec<_>>())?;
    if same_holes {
        for h in 0..holes {
            let hole = loft_one(&list.iter().map(|l| (&l.0.holes[h], l.1)).collect::<Vec<_>>())?;
            out = boolean(&out, &hole, Op::Cut)?;
            crate::tidy::tidy(&mut out);
        }
    }
    Ok(out)
}
fn loft_one(list: &[(&Loop, f64)]) -> Result<Solid, String> {
    let mut f = vec![];
    for (l, _) in list {
        f.push(Flat::new(l, true)?);
    }
    let kind = |l: &Flat| l.of.windows(2).map(|w| w[0] == w[1]).collect::<Vec<_>>();
    // outlines with matching corners join corner to corner
    let matched = match list.iter().map(|l| l.0).collect::<Vec<_>>()[..] {
        [Loop::Pts(a), ref rest @ ..] => rest.iter().all(|q| match q {
            Loop::Pts(b) => a.len() == b.len() && a.iter().zip(b).all(|(p, q)| (p[2] - q[2]).abs() < 1e-9),
            _ => false,
        }),
        _ => list.iter().all(|l| matches!(l.0, Loop::Circle { .. })),
    } && f.iter().all(|l| l.seg.len() == f[0].seg.len());
    if matched {
        // give every outline the same number of flats
        let most = f.iter().map(|l| l.p.len()).max().unwrap();
        if f.iter().any(|l| l.p.len() != most || kind(l) != kind(&f[0])) {
            let big = f.iter().position(|l| l.p.len() == most).unwrap();
            let model = f[big].clone();
            for l in &mut f {
                *l = refit(l, &model);
            }
        }
    } else {
        let w: Vec<Walk> = f.iter().map(Walk::new).collect();
        let mut t: Vec<f64> = w.iter().flat_map(|x| x.at.iter().copied()).filter(|x| *x < 1. - 1e-4).collect();
        t.sort_by(f64::total_cmp);
        t.dedup_by(|a, b| *a - *b < 1e-4);
        for (l, x) in f.iter_mut().zip(&w) {
            let p = t.iter().map(|k| x.get(*k).map(snap1)).collect();
            *l = Flat { p, of: vec![0; t.len()], seg: vec![Seg::Line] };
        }
    }
    let m = f[0].p.len();
    let mut s = Solid::default();
    for (l, (_, z)) in f.iter().zip(list) {
        s.v.extend(l.p.iter().map(|q| v(q[0], q[1], snap1(*z))));
    }
    for i in 0..f.len() - 1 {
        let (lo, hi) = (&f[i], &f[i + 1]);
        let (z0, z1) = (list[i].1, list[i + 1].1);
        let first = s.s.len();
        for (g, (x, y)) in lo.seg.iter().zip(&hi.seg).enumerate() {
            s.s.push(match (x, y) {
                (Seg::Arc { c, r }, Seg::Arc { c: d, r: q }) if (c[0] - d[0]).hypot(c[1] - d[1]) < 1e-6 && matched => {
                    let o = v(c[0], c[1], 0.);
                    if (r - q).abs() < 1e-6 {
                        Surf::Cyl { o, a: v(0., 0., 1.), r: *r }
                    } else {
                        let tip = z0 - r * (z1 - z0) / (q - r);
                        let l = (q - r).hypot(z1 - z0);
                        let up = if q > r { 1. } else { -1. };
                        Surf::Cone { o: o + v(0., 0., tip), a: v(0., 0., up), s: (q - r).abs() / l, c: (z1 - z0) / l }
                    }
                }
                (Seg::Line, Seg::Line) if matched => {
                    let k = lo.of.iter().position(|o| *o == g).unwrap();
                    let at = |j: usize, up: usize| s.v[(i + up) * m + j % m];
                    let (a, b, c, d) = (at(k, 0), at(k + 1, 0), at(k, 1), at(k + 1, 1));
                    let n = (b - a).cross(d - a).unit();
                    if n.dot(c - a).abs() < 1e-6 {
                        Surf::plane(n, a)
                    } else {
                        Surf::free()
                    }
                }
                _ => Surf::free(),
            });
        }
        for j in 0..m {
            let (a, b) = ((i * m + j) as u32, (i * m + (j + 1) % m) as u32);
            let n = m as u32;
            s.t.extend([[a, b, b + n], [a, b + n, a + n]]);
            s.f.extend([(first + lo.of[j]) as u32; 2]);
        }
    }
    let k = s.s.len() as u32;
    s.s.push(Surf::plane(v(0., 0., -1.), v(0., 0., list[0].1)));
    s.s.push(Surf::plane(v(0., 0., 1.), v(0., 0., list[list.len() - 1].1)));
    for (l, base, top) in [(&f[0], 0, false), (&f[f.len() - 1], (f.len() - 1) * m, true)] {
        let tri = fill(&[l.p.clone()]).ok_or("A loft outline crosses itself")?;
        for t in tri {
            let t = t.map(|x| (x + base) as u32);
            s.t.push(if top { t } else { [t[0], t[2], t[1]] });
            s.f.push(k + top as u32);
        }
    }
    s.merge_surfaces();
    Ok(s)
}
/// Redraws an outline with the same split of each piece as the model's.
fn refit(l: &Flat, model: &Flat) -> Flat {
    let n = model.p.len();
    let mut out = Flat { p: vec![], of: model.of.clone(), seg: l.seg.clone() };
    for i in 0..n {
        let g = model.of[i];
        let first = (0..n).find(|k| model.of[*k] == g && (model.of[(*k + n - 1) % n] != g || model.seg.len() == 1)).unwrap();
        let count = model.of.iter().filter(|o| **o == g).count();
        let part = ((i + n - first) % n) as f64 / count as f64;
        let k = l.p.len();
        let start = (0..k).find(|j| l.of[*j] == g && (l.of[(*j + k - 1) % k] != g || l.seg.len() == 1)).unwrap();
        let many = l.of.iter().filter(|o| **o == g).count();
        let (a, b) = (l.p[start], l.p[(start + many) % k]);
        out.p.push(match l.seg[g] {
            Seg::Line => [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part],
            Seg::Arc { c, r } => {
                let a0 = (a[1] - c[1]).atan2(a[0] - c[0]);
                let mut sw = (b[1] - c[1]).atan2(b[0] - c[0]) - a0;
                let next = l.p[(start + 1) % k];
                let ccw = (a[0] - c[0]) * (next[1] - c[1]) - (a[1] - c[1]) * (next[0] - c[0]) > 0.;
                if ccw && sw <= 1e-9 {
                    sw += TAU;
                } else if !ccw && sw >= -1e-9 {
                    sw -= TAU;
                }
                [c[0] + r * (a0 + sw * part).cos(), c[1] + r * (a0 + sw * part).sin()]
            }
        });
    }
    out.p = out.p.iter().map(|q| q.map(snap1)).collect();
    out
}

pub fn rect(w: f64, d: f64) -> Profile {
    let (x, y) = (w / 2., d / 2.);
    Profile { outer: Loop::Pts(vec![[-x, -y, 0.], [x, -y, 0.], [x, y, 0.], [-x, y, 0.]]), holes: vec![] }
}
fn positive(list: &[f64]) -> Result<(), String> {
    if list.iter().all(|x| *x > 1e-4) {
        Ok(())
    } else {
        Err("Sizes must be above zero".into())
    }
}
pub fn block(w: f64, d: f64, h: f64) -> Result<Solid, String> {
    positive(&[w, d, h])?;
    extrude(&rect(w, d), h)
}
pub fn cylinder(r: f64, h: f64) -> Result<Solid, String> {
    positive(&[r, h])?;
    extrude(&Profile { outer: Loop::Circle { c: [0., 0.], r }, holes: vec![] }, h)
}
pub fn sphere(r: f64) -> Result<Solid, String> {
    positive(&[r])?;
    revolve(&Profile { outer: Loop::Pts(vec![[0., 0., 1.], [0., 2. * r, 0.]]), holes: vec![] }, 360.)
}
pub fn cone(r1: f64, r2: f64, h: f64) -> Result<Solid, String> {
    positive(&[r1.max(r2), h])?;
    let mut p = vec![[0., 0., 0.]];
    for (r, z) in [(r1, 0.), (r2, h)] {
        if r > 1e-4 {
            p.push([r, z, 0.]);
        }
    }
    p.push([0., h, 0.]);
    revolve(&Profile { outer: Loop::Pts(p), holes: vec![] }, 360.)
}
