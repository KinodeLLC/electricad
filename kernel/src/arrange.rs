//! Exact subdivision of two triangle meshes along their intersection, and the
//! boolean operations built on it.
//!
//! Input coordinates are integers (see math::GRID). Points where an edge meets
//! a plane are kept as exact fractions, so every yes/no question about them
//! has one right answer and the pieces always fit together. Background: Zhou
//! et al., "Mesh Arrangements for Solid Geometry" (2016); Cherchi et al.,
//! "Fast and Robust Mesh Arrangements" (2020); van Oosterom and Strackee, "The
//! Solid Angle of a Plane Triangle" (1983).
use crate::big::Big;
use crate::math::*;
use crate::solid::{Bvh, Dsu, Solid};
use crate::surf::Surf;
use std::cmp::Ordering;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

#[derive(Default)]
pub struct Quick(u64);
impl Hasher for Quick {
    fn finish(&self) -> u64 {
        self.0 ^ (self.0 >> 29)
    }
    fn write(&mut self, b: &[u8]) {
        for &x in b {
            self.write_u64(x as u64);
        }
    }
    fn write_u32(&mut self, x: u32) {
        self.write_u64(x as u64);
    }
    fn write_i64(&mut self, x: i64) {
        self.write_u64(x as u64);
    }
    fn write_u64(&mut self, x: u64) {
        self.0 = (self.0.rotate_left(23) ^ x).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    }
}
pub type Map<K, T> = HashMap<K, T, BuildHasherDefault<Quick>>;

pub type I3 = [i64; 3];
type N3 = [i128; 3];
/// A plane through the integer point `a`, square to `n`.
#[derive(Clone, Copy)]
pub struct Plane {
    pub n: N3,
    pub a: I3,
}
pub fn to_int(p: V3) -> I3 {
    [(p.x * GRID) as i64, (p.y * GRID) as i64, (p.z * GRID) as i64]
}
fn cross_int(a: I3, b: I3, c: I3) -> N3 {
    let d = |p: I3, i: usize| (p[i] - a[i]) as i128;
    [
        d(b, 1) * d(c, 2) - d(b, 2) * d(c, 1),
        d(b, 2) * d(c, 0) - d(b, 0) * d(c, 2),
        d(b, 0) * d(c, 1) - d(b, 1) * d(c, 0),
    ]
}
impl Plane {
    pub fn of(a: I3, b: I3, c: I3) -> Plane {
        Plane { n: cross_int(a, b, c), a }
    }
    fn side(&self, p: I3) -> i128 {
        (0..3).map(|i| self.n[i] * (p[i] - self.a[i]) as i128).sum()
    }
    fn offset(&self) -> i128 {
        (0..3).map(|i| self.n[i] * self.a[i] as i128).sum()
    }
    /// The axis this plane faces most, used to flatten it.
    fn axis(&self) -> usize {
        let m = |i: usize| self.n[i].unsigned_abs();
        if m(0) > m(1) && m(0) > m(2) {
            0
        } else if m(1) > m(2) {
            1
        } else {
            2
        }
    }
}

enum Exact {
    Int(I3),
    Frac(Box<[Big; 4]>),
}
/// All points of one arrangement; equal points share one number.
#[derive(Default)]
pub struct Pool {
    pub near: Vec<[f64; 3]>,
    exact: Vec<Exact>,
    cells: Map<(i64, i64, i64), Vec<u32>>,
    err: f64,
}
const FLAT: [(usize, usize); 3] = [(1, 2), (2, 0), (0, 1)];
impl Pool {
    pub fn new(reach: f64) -> Pool {
        Pool { err: reach.max(1.) * 2f64.powi(-49), ..Default::default() }
    }
    fn hom(&self, i: u32, k: usize) -> Big {
        match &self.exact[i as usize] {
            Exact::Int(p) => Big::from(if k == 3 { 1 } else { p[k] as i128 }),
            Exact::Frac(h) => h[k],
        }
    }
    fn cmp_axis(&self, a: u32, b: u32, k: usize) -> Ordering {
        let d = self.near[a as usize][k] - self.near[b as usize][k];
        if d.abs() > 4. * self.err {
            return if d > 0. { Ordering::Greater } else { Ordering::Less };
        }
        if let (Exact::Int(p), Exact::Int(q)) = (&self.exact[a as usize], &self.exact[b as usize]) {
            return p[k].cmp(&q[k]);
        }
        self.hom(a, k).mul(&self.hom(b, 3)).cmp(&self.hom(b, k).mul(&self.hom(a, 3)))
    }
    /// Order by x, then y, then z: along any straight line this runs one way.
    pub fn cmp(&self, a: u32, b: u32) -> Ordering {
        if a == b {
            return Ordering::Equal;
        }
        (0..3).map(|k| self.cmp_axis(a, b, k)).find(|o| *o != Ordering::Equal).unwrap_or(Ordering::Equal)
    }
    fn intern(&mut self, f: [f64; 3], e: Exact) -> u32 {
        let id = self.near.len() as u32;
        self.near.push(f);
        self.exact.push(e);
        let lo = f.map(|x| ((x - 2. * self.err) / 4.).floor() as i64);
        let hi = f.map(|x| ((x + 2. * self.err) / 4.).floor() as i64);
        for x in lo[0]..=hi[0] {
            for y in lo[1]..=hi[1] {
                for z in lo[2]..=hi[2] {
                    if let Some(c) = self.cells.get(&(x, y, z)) {
                        for &o in c {
                            if self.cmp(id, o) == Ordering::Equal {
                                self.near.pop();
                                self.exact.pop();
                                return o;
                            }
                        }
                    }
                }
            }
        }
        let c = f.map(|x| (x / 4.).floor() as i64);
        self.cells.entry((c[0], c[1], c[2])).or_default().push(id);
        id
    }
    pub fn int(&mut self, p: I3) -> u32 {
        self.intern(p.map(|x| x as f64), Exact::Int(p))
    }
    /// Where the line p-q meets a plane that p and q are on different sides of.
    fn line_plane(&mut self, p: I3, q: I3, pl: &Plane) -> u32 {
        let (sp, sq) = (pl.side(p), pl.side(q));
        let (mut w, mut fp, mut fq) = (sq - sp, sq, -sp);
        if w < 0 {
            w = -w;
            fp = -fp;
            fq = -fq;
        }
        let t = sp as f64 / (sp as f64 - sq as f64);
        let near = [0, 1, 2].map(|i| p[i] as f64 + (q[i] - p[i]) as f64 * t);
        let (fp, fq) = (Big::from(fp), Big::from(fq));
        let c = |i: usize| Big::from(p[i] as i128).mul(&fp).add(&Big::from(q[i] as i128).mul(&fq));
        self.intern(near, Exact::Frac(Box::new([c(0), c(1), c(2), Big::from(w)])))
    }
    fn three_planes(&mut self, p: [&Plane; 3]) -> Option<u32> {
        let n = p.map(|q| q.n.map(Big::from));
        let d = p.map(|q| Big::from(q.offset()));
        let cr = |a: &[Big; 3], b: &[Big; 3]| {
            [(1, 2), (2, 0), (0, 1)].map(|(i, j)| a[i].mul(&b[j]).sub(&a[j].mul(&b[i])))
        };
        let c = [cr(&n[1], &n[2]), cr(&n[2], &n[0]), cr(&n[0], &n[1])];
        let mut h = [0, 1, 2].map(|k| d[0].mul(&c[0][k]).add(&d[1].mul(&c[1][k])).add(&d[2].mul(&c[2][k])));
        let mut w = n[0][0].mul(&c[0][0]).add(&n[0][1].mul(&c[0][1])).add(&n[0][2].mul(&c[0][2]));
        if w.sign() == 0 {
            return None;
        }
        if w.sign() < 0 {
            w = w.neg();
            h = h.map(|x| x.neg());
        }
        let near = [0, 1, 2].map(|k| h[k].ratio(&w));
        Some(self.intern(near, Exact::Frac(Box::new([h[0], h[1], h[2], w]))))
    }
    /// Turn direction of a, b, c seen down axis k: 1 is counter-clockwise.
    pub fn turn(&self, k: usize, a: u32, b: u32, c: u32) -> i32 {
        if a == b || b == c || a == c {
            return 0;
        }
        let (i, j) = FLAT[k];
        let (p, q, r) = (&self.near[a as usize], &self.near[b as usize], &self.near[c as usize]);
        let (ux, uy, vx, vy) = (q[i] - p[i], q[j] - p[j], r[i] - p[i], r[j] - p[j]);
        let det = ux * vy - uy * vx;
        let bound = 2.1 * self.err * (ux.abs() + uy.abs() + vx.abs() + vy.abs())
            + 1e-15 * ((ux * vy).abs() + (uy * vx).abs())
            + 8. * self.err * self.err;
        if det.abs() > bound {
            return if det > 0. { 1 } else { -1 };
        }
        if let (Exact::Int(p), Exact::Int(q), Exact::Int(r)) =
            (&self.exact[a as usize], &self.exact[b as usize], &self.exact[c as usize])
        {
            let d = |s: &I3, t: usize| (s[t] - p[t]) as i128;
            return (d(q, i) * d(r, j) - d(q, j) * d(r, i)).signum() as i32;
        }
        let h = [a, b, c].map(|x| [self.hom(x, i), self.hom(x, j), self.hom(x, 3)]);
        let m = |p: usize, q: usize, u: usize, v: usize| h[p][u].mul(&h[q][v]).sub(&h[p][v].mul(&h[q][u]));
        h[0][0].mul(&m(1, 2, 1, 2)).sub(&h[0][1].mul(&m(1, 2, 0, 2))).add(&h[0][2].mul(&m(1, 2, 0, 1))).sign()
    }
}

/// A triangulation inside one flat region that can take extra points and
/// edges that must be kept.
pub struct Plan<'a> {
    pub pool: &'a mut Pool,
    k: usize,
    sgn: i32,
    base: Plane,
    planes: &'a [Plane],
    pub t: Vec<[u32; 3]>,
    e: Map<(u32, u32), u32>,
    pub fixed: Map<(u32, u32), u32>,
    last: usize,
    /// Set when two kept edges crossed and a new point had to be made.
    pub crossed: bool,
}
fn key(a: u32, b: u32) -> (u32, u32) {
    (a.min(b), a.max(b))
}
impl<'a> Plan<'a> {
    pub fn new(pool: &'a mut Pool, base: Plane, planes: &'a [Plane], t: [u32; 3]) -> Plan<'a> {
        let k = base.axis();
        let sgn = base.n[k].signum() as i32;
        let mut p = Plan {
            pool,
            k,
            sgn,
            base,
            planes,
            t: vec![],
            e: Default::default(),
            fixed: Default::default(),
            last: 0,
            crossed: false,
        };
        p.put(0, t);
        p
    }
    pub fn turn(&self, a: u32, b: u32, c: u32) -> i32 {
        self.sgn * self.pool.turn(self.k, a, b, c)
    }
    fn put(&mut self, i: usize, t: [u32; 3]) {
        if i == self.t.len() {
            self.t.push(t);
        } else {
            self.t[i] = t;
        }
        for j in 0..3 {
            self.e.insert((t[j], t[(j + 1) % 3]), i as u32);
        }
    }
    fn far(&self, i: u32, a: u32, b: u32) -> u32 {
        *self.t[i as usize].iter().find(|x| **x != a && **x != b).unwrap()
    }
    fn locate(&self, p: u32) -> Option<(usize, [i32; 3])> {
        let look = |i: usize| {
            let t = self.t[i];
            [self.turn(t[0], t[1], p), self.turn(t[1], t[2], p), self.turn(t[2], t[0], p)]
        };
        let mut i = self.last.min(self.t.len() - 1);
        for step in 0..60 + self.t.len() / 4 {
            let o = look(i);
            let Some(j) = (0..3).map(|j| (j + step) % 3).find(|j| o[*j] < 0) else { return Some((i, o)) };
            let t = self.t[i];
            match self.e.get(&(t[(j + 1) % 3], t[j])) {
                Some(n) => i = *n as usize,
                None => break,
            }
        }
        (0..self.t.len()).map(|i| (i, look(i))).find(|(_, o)| o.iter().all(|x| *x >= 0))
    }
    pub fn insert(&mut self, p: u32) -> Result<(), String> {
        let Some((i, o)) = self.locate(p) else { return Err("point outside its face".into()) };
        let t = self.t[i];
        if t.contains(&p) {
            return Ok(());
        }
        self.last = i;
        let mut check = vec![];
        if let Some(j) = (0..3).find(|j| o[*j] == 0) {
            let (a, b, c) = (t[j], t[(j + 1) % 3], t[(j + 2) % 3]);
            let other = self.e.get(&(b, a)).copied();
            self.e.remove(&(a, b));
            self.e.remove(&(b, a));
            self.put(i, [a, p, c]);
            let n = self.t.len();
            self.put(n, [p, b, c]);
            check.extend([(c, a), (b, c)]);
            if let Some(m) = other {
                let d = self.far(m, a, b);
                self.put(m as usize, [b, p, d]);
                let n = self.t.len();
                self.put(n, [p, a, d]);
                check.extend([(d, b), (a, d)]);
            }
            if let Some(f) = self.fixed.remove(&key(a, b)) {
                self.fixed.insert(key(a, p), f);
                self.fixed.insert(key(p, b), f);
            }
        } else {
            self.put(i, [t[0], t[1], p]);
            let n = self.t.len();
            self.put(n, [t[1], t[2], p]);
            self.put(n + 1, [t[2], t[0], p]);
            check.extend([(t[0], t[1]), (t[1], t[2]), (t[2], t[0])]);
        }
        // swap edges that make thin triangles; only speed and shape depend on it
        let mut budget = 64;
        while let Some((a, b)) = check.pop() {
            budget -= 1;
            if budget == 0 {
                break;
            }
            if self.fixed.contains_key(&key(a, b)) {
                continue;
            }
            let (Some(x), Some(y)) = (self.e.get(&(a, b)), self.e.get(&(b, a))) else { continue };
            let (c, d) = (self.far(*x, a, b), self.far(*y, a, b));
            if (c == p || d == p) && self.in_circle(a, b, c, d) && self.flip(a, b) {
                let q = if c == p { d } else { c };
                check.extend([(a, q), (q, b), (b, q), (q, a)].into_iter().filter(|e| self.e.contains_key(e)));
            }
        }
        Ok(())
    }
    /// Swaps every free edge that still makes thin triangles.
    fn settle(&mut self) {
        let mut todo: Vec<(u32, u32)> = self.e.keys().copied().filter(|e| e.0 < e.1).collect();
        todo.sort();
        let mut budget = 40 * todo.len();
        while let Some((a, b)) = todo.pop() {
            if budget == 0 {
                break;
            }
            budget -= 1;
            if self.fixed.contains_key(&key(a, b)) {
                continue;
            }
            let (Some(x), Some(y)) = (self.e.get(&(a, b)), self.e.get(&(b, a))) else { continue };
            let (c, d) = (self.far(*x, a, b), self.far(*y, a, b));
            if self.in_circle(a, b, c, d) && self.flip(a, b) {
                todo.extend([key(a, c), key(c, b), key(b, d), key(d, a)]);
            }
        }
    }
    fn in_circle(&self, a: u32, b: u32, c: u32, d: u32) -> bool {
        let g = |i: u32| {
            let p = self.pool.near[i as usize];
            v(p[0], p[1], p[2])
        };
        let (a, b, c, d) = (g(a), g(b), g(c), g(d));
        let ang = |o: V3| (a - o).cross(b - o).len().atan2((a - o).dot(b - o));
        ang(c) + ang(d) > std::f64::consts::PI + 1e-9
    }
    fn flip(&mut self, a: u32, b: u32) -> bool {
        let (x, y) = (self.e[&(a, b)], self.e[&(b, a)]);
        let (c, d) = (self.far(x, a, b), self.far(y, a, b));
        if self.turn(d, b, c) <= 0 || self.turn(c, a, d) <= 0 {
            return false;
        }
        self.e.remove(&(a, b));
        self.e.remove(&(b, a));
        self.put(x as usize, [d, b, c]);
        self.put(y as usize, [c, a, d]);
        true
    }
    /// Makes the straight line a-b appear as edges, splitting where needed.
    pub fn keep(&mut self, a: u32, b: u32, plane: u32) -> Result<(), String> {
        let mut todo = vec![(a, b)];
        let mut rounds = 0;
        while let Some((a, b)) = todo.pop() {
            if a == b {
                continue;
            }
            rounds += 1;
            if rounds > 100_000 {
                return Err("could not settle a face outline".into());
            }
            if self.e.contains_key(&(a, b)) || self.e.contains_key(&(b, a)) {
                self.fixed.insert(key(a, b), plane);
                continue;
            }
            let ahead = self.pool.cmp(a, b);
            let mut start = None;
            for t in &self.t {
                let Some(j) = t.iter().position(|x| *x == a) else { continue };
                let (p, q) = (t[(j + 1) % 3], t[(j + 2) % 3]);
                let (op, oq) = (self.turn(a, b, p), self.turn(a, b, q));
                if let Some(w) = [(op, p), (oq, q)].iter().find(|(o, w)| *o == 0 && self.pool.cmp(a, *w) == ahead) {
                    start = Some((w.1, w.1));
                    break;
                }
                if op < 0 && oq > 0 {
                    start = Some((p, q));
                }
            }
            let Some((mut p, mut q)) = start else { return Err("lost an edge inside a face".into()) };
            if p == q {
                self.fixed.insert(key(a, p), plane);
                todo.push((p, b));
                continue;
            }
            let mut cross = std::collections::VecDeque::new();
            let mut end = b;
            let mut hit = None;
            loop {
                if let Some(f) = self.fixed.get(&key(p, q)) {
                    hit = Some(*f);
                    break;
                }
                cross.push_back((p, q));
                let Some(n) = self.e.get(&(q, p)) else { return Err("an edge leaves its face".into()) };
                let w = self.far(*n, p, q);
                if w == b {
                    break;
                }
                match self.turn(a, b, w) {
                    0 => {
                        end = w;
                        break;
                    }
                    o if o < 0 => p = w,
                    _ => q = w,
                }
            }
            if let Some(f) = hit {
                self.crossed = true;
                let pl = [&self.base, &self.planes[plane as usize], &self.planes[f as usize]];
                let x = self.pool.three_planes(pl).ok_or("two edges overlap inside a face")?;
                self.insert(x)?;
                todo.push((x, b));
                todo.push((a, x));
                continue;
            }
            let mut budget = 50 * (cross.len() + 4) * (cross.len() + 4);
            while let Some((p, q)) = cross.pop_front() {
                budget -= 1;
                if budget == 0 {
                    return Err("could not settle a face outline".into());
                }
                let (c, d) = (self.far(self.e[&(p, q)], p, q), self.far(self.e[&(q, p)], p, q));
                if !self.flip(p, q) {
                    cross.push_back((p, q));
                } else if ![a, end].contains(&c)
                    && ![a, end].contains(&d)
                    && self.turn(a, end, c) * self.turn(a, end, d) < 0
                {
                    // the flipped edge runs from d to c
                    let e = if self.turn(a, end, c) < 0 { (c, d) } else { (d, c) };
                    cross.push_back(e);
                }
            }
            self.fixed.insert(key(a, end), plane);
            todo.push((end, b));
        }
        Ok(())
    }
}

/// Triangles filling an outline with holes. Points are 2D millimetres on the
/// grid; loops may run either way. None when the outline crosses itself.
pub fn fill(loops: &[Vec<[f64; 2]>]) -> Option<Vec<[usize; 3]>> {
    let mut seen: Vec<[i64; 2]> = loops.iter().flatten().map(|p| [(p[0] * GRID) as i64, (p[1] * GRID) as i64]).collect();
    let n = seen.len();
    seen.sort();
    seen.dedup();
    if seen.len() < n {
        return None;
    }
    fill_with(loops, &[])
}
/// The same with loose points inside, numbered after the outline points. Here
/// outlines may touch at a point, and the first number given to it is used.
pub fn fill_with(loops: &[Vec<[f64; 2]>], loose: &[[f64; 2]]) -> Option<Vec<[usize; 3]>> {
    let mut pool = Pool::new(LIMIT * GRID * 4.);
    let r = (LIMIT * GRID) as i64;
    let far = [[-3 * r, -3 * r, 0], [3 * r, -3 * r, 0], [0, 3 * r, 0]];
    let base = Plane::of(far[0], far[1], far[2]);
    let ids: Vec<Vec<u32>> =
        loops.iter().map(|l| l.iter().map(|p| pool.int(to_int(v(p[0], p[1], 0.)))).collect()).collect();
    let mut back: Map<u32, usize> = Default::default();
    let mut n = 0;
    for l in &ids {
        for i in l {
            back.entry(*i).or_insert(n);
            n += 1;
        }
    }
    let corner = far.map(|p| pool.int(p));
    let planes = [base];
    let mut plan = Plan::new(&mut pool, base, &planes, corner);
    for i in ids.iter().flatten() {
        plan.insert(*i).ok()?;
    }
    for l in &ids {
        for i in 0..l.len() {
            let (a, b) = (l[i], l[(i + 1) % l.len()]);
            if plan.fixed.contains_key(&key(a, b)) || plan.keep(a, b, 0).is_err() {
                return None;
            }
            if !plan.fixed.contains_key(&key(a, b)) {
                return None; // it ran through another corner
            }
        }
    }
    for q in loose {
        let i = plan.pool.int(to_int(v(q[0], q[1], 0.)));
        if back.insert(i, n).is_some() {
            return None;
        }
        plan.insert(i).ok()?;
        n += 1;
    }
    plan.settle();
    // walk in from the outside, switching at every outline edge
    let mut inside = vec![-1i8; plan.t.len()];
    let first = plan.t.iter().position(|t| t.contains(&corner[0]))?;
    inside[first] = 0;
    let mut todo = vec![first];
    while let Some(i) = todo.pop() {
        let t = plan.t[i];
        for j in 0..3 {
            let (a, b) = (t[j], t[(j + 1) % 3]);
            if let Some(n) = plan.e.get(&(b, a)) {
                let s = inside[i] ^ plan.fixed.contains_key(&key(a, b)) as i8;
                if inside[*n as usize] < 0 {
                    inside[*n as usize] = s;
                    todo.push(*n as usize);
                }
            }
        }
    }
    let keep = plan.t.iter().zip(&inside).filter(|(_, s)| **s == 1);
    Some(keep.map(|(t, _)| t.map(|x| back[&x])).collect())
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Op {
    Fuse,
    Cut,
    Common,
}
#[derive(Default)]
struct Cell {
    pts: Vec<u32>,
    segs: Vec<(u32, u32, u32)>,
    flush: Vec<u32>,
}
struct Side {
    p: Vec<I3>,
    id: Vec<u32>,
    pl: Vec<Plane>,
}

/// Total solid angle of a mesh seen from p, as a winding number.
pub fn winding(s: &Solid, p: V3, skip: &[u32]) -> f64 {
    let mut sum = 0.;
    for (i, t) in s.t.iter().enumerate() {
        if skip.contains(&(i as u32)) {
            continue;
        }
        let [a, b, c] = t.map(|x| s.v[x as usize] - p);
        let (la, lb, lc) = (a.len(), b.len(), c.len());
        let n = a.dot(b.cross(c));
        let d = la * lb * lc + a.dot(b) * lc + b.dot(c) * la + c.dot(a) * lb;
        sum += n.atan2(d);
    }
    sum / (2. * std::f64::consts::PI)
}

pub fn boolean(a: &Solid, b: &Solid, op: Op) -> Result<Solid, String> {
    boolean_marked(a, b, op).map(|x| x.0)
}
/// Also tells which corners belong to triangles the operation touched.
pub fn boolean_marked(a: &Solid, b: &Solid, op: Op) -> Result<(Solid, Vec<bool>), String> {
    let m = [a, b];
    let reach = m.iter().flat_map(|s| s.v.iter()).fold(0f64, |r, p| r.max(p.x.abs()).max(p.y.abs()).max(p.z.abs()));
    if reach > LIMIT {
        return Err(format!("Parts must stay within {} mm of the origin", LIMIT));
    }
    let mut pool = Pool::new(reach * GRID);
    let side = m.map(|s| {
        let p: Vec<I3> = s.v.iter().map(|q| to_int(*q)).collect();
        let id = p.iter().map(|q| pool.int(*q)).collect();
        let pl = s.t.iter().map(|t| Plane::of(p[t[0] as usize], p[t[1] as usize], p[t[2] as usize])).collect();
        Side { p, id, pl }
    });
    let mut planes: Vec<Plane> = vec![];
    let mut cells: [Map<u32, Cell>; 2] = Default::default();
    let tree = Bvh::new(b);
    let mut near = vec![];
    for i in 0..a.t.len() {
        let (lo, hi) = a.tri_box(i);
        near.clear();
        tree.query(lo, hi, &mut near);
        for &j in &near {
            meet(&m, &side, &mut pool, &mut planes, &mut cells, i, j as usize);
        }
    }
    let mut kept: Map<(u32, u32), ()> = Default::default();
    let mut bits: [Vec<([u32; 3], u32)>; 2] = Default::default();
    for s in 0..2 {
        bits[s] = pieces(&side[s], m[s], &mut pool, &planes, &cells[s], &mut kept)?;
    }
    let at = |i: u32| {
        let p = pool.near[i as usize];
        v(p[0], p[1], p[2]) * (1. / GRID)
    };
    let has = |x: bool, y: bool| match op {
        Op::Fuse => x || y,
        Op::Cut => x && !y,
        Op::Common => x && y,
    };
    let mut out: Vec<([u32; 3], u32)> = vec![];
    let mut marks: Vec<bool> = vec![];
    for s in 0..2 {
        let mut set = patches(&bits[s], &kept);
        let mut groups: Map<u32, Vec<(f64, u32)>> = Default::default();
        for (i, (t, _)) in bits[s].iter().enumerate() {
            let [p, q, r] = t.map(at);
            let ar = (q - p).cross(r - p).len();
            // the middle of a fat triangle is the safest place to ask
            let l = (q - p).len().max((r - q).len()).max((p - r).len());
            let score = if l > 0. { ar / l } else { 0. };
            let g = groups.entry(set.find(i) as u32).or_default();
            g.push((score, i as u32));
            g.sort_by(|x, y| y.0.total_cmp(&x.0));
            g.truncate(3);
        }
        let other = m[1 - s];
        let mut verdict: Map<u32, i32> = Default::default();
        for (root, best) in &groups {
            let mut pick: Option<(f64, i32, bool, bool)> = None;
            for (_, i) in best {
                let (t, parent) = bits[s][*i as usize];
                let c = (at(t[0]) + at(t[1]) + at(t[2])) * (1. / 3.);
                let mut skip = vec![];
                let mut same = 0;
                if let Some(cell) = cells[s].get(&parent) {
                    let n = side[s].pl[parent as usize].n;
                    let k = side[s].pl[parent as usize].axis();
                    for f in &cell.flush {
                        if other.covers(*f as usize, k, c) {
                            skip.push(*f);
                            same = if (side[1 - s].pl[*f as usize].n[k] > 0) == (n[k] > 0) { 1 } else { -1 };
                        }
                    }
                }
                let w = winding(other, c, &skip);
                let (front, back) = (w - 0.5 * same as f64, w + 0.5 * same as f64);
                let off = (front - front.round()).abs();
                let better = pick.map_or(true, |(o, ..)| off < o);
                if better {
                    pick = Some((off, same, front.round() >= 1., back.round() >= 1.));
                }
                if off < 0.05 {
                    break;
                }
            }
            let (off, same, front, back) = pick.unwrap();
            if off > 0.3 && best[0].0 > 1e-4 {
                return Err("one of the shapes is not a closed solid".into());
            }
            let r = if s == 0 {
                has(true, back) as i32 - has(false, front) as i32
            } else if same != 0 {
                0
            } else {
                has(back, true) as i32 - has(front, false) as i32
            };
            verdict.insert(*root, r);
        }
        let shift = if s == 0 { 0 } else { a.s.len() as u32 };
        for (i, (t, parent)) in bits[s].iter().enumerate() {
            let f = m[s].f[*parent as usize] + shift;
            match verdict[&(set.find(i) as u32)] {
                1 => out.push((*t, f)),
                -1 => out.push(([t[0], t[2], t[1]], f + b.s.len() as u32)),
                _ => continue,
            }
            marks.push(cells[s].contains_key(parent));
        }
    }
    let mut surf = a.s.clone();
    surf.extend(b.s.iter().cloned());
    surf.extend(b.s.iter().map(|q| match q {
        Surf::Plane { n, d } => Surf::Plane { n: -*n, d: -d },
        q => *q,
    }));
    let pts: Vec<V3> = (0..pool.near.len() as u32).map(|i| snap(at(i))).collect();
    Solid::from_marked_soup(&pts, out, surf, &marks)
}

/// Cuts every touched triangle into pieces that respect the crossing lines.
fn pieces(
    side: &Side,
    m: &Solid,
    pool: &mut Pool,
    planes: &[Plane],
    cells: &Map<u32, Cell>,
    kept: &mut Map<(u32, u32), ()>,
) -> Result<Vec<([u32; 3], u32)>, String> {
    let mut bits = vec![];
    for (i, t) in m.t.iter().enumerate() {
        let c = t.map(|x| side.id[x as usize]);
        let Some(cell) = cells.get(&(i as u32)).filter(|_| side.pl[i].n != [0; 3]) else {
            bits.push((c, i as u32));
            continue;
        };
        let mut plan = Plan::new(pool, side.pl[i], planes, c);
        for p in &cell.pts {
            plan.insert(*p)?;
        }
        for (p, q, _) in &cell.segs {
            plan.insert(*p)?;
            plan.insert(*q)?;
        }
        for (p, q, l) in &cell.segs {
            plan.keep(*p, *q, *l)?;
        }
        for e in plan.fixed.keys() {
            kept.insert(*e, ());
        }
        bits.extend(plan.t.iter().map(|t| (*t, i as u32)));
    }
    Ok(bits)
}
/// Neighbouring pieces not parted by a crossing line share one answer.
fn patches(bits: &[([u32; 3], u32)], kept: &Map<(u32, u32), ()>) -> Dsu {
    let mut set = Dsu::new(bits.len());
    let mut half: Vec<(u32, u32, u32)> = Vec::with_capacity(bits.len() * 3);
    for (i, (t, _)) in bits.iter().enumerate() {
        for j in 0..3 {
            let k = key(t[j], t[(j + 1) % 3]);
            half.push((k.0, k.1, i as u32));
        }
    }
    half.sort_unstable();
    for l in half.chunk_by(|g, h| (g.0, g.1) == (h.0, h.1)) {
        if l.len() == 2 && !kept.contains_key(&(l[0].0, l[0].1)) {
            set.join(l[0].2 as usize, l[1].2 as usize);
        }
    }
    set
}

/// The outer skin of a solid whose own triangles run through each other,
/// which rounding to the grid can cause.
pub fn heal(s: &Solid) -> Result<Solid, String> {
    let m = [s, s];
    let reach = s.v.iter().fold(0f64, |r, p| r.max(p.x.abs()).max(p.y.abs()).max(p.z.abs()));
    let mut pool = Pool::new(reach * GRID);
    // corners that share a grid point become one, flattened triangles go
    let side = m.map(|s| {
        let p: Vec<I3> = s.v.iter().map(|q| to_int(*q)).collect();
        let id = p.iter().map(|q| pool.int(*q)).collect();
        let pl = s.t.iter().map(|t| Plane::of(p[t[0] as usize], p[t[1] as usize], p[t[2] as usize])).collect();
        Side { p, id, pl }
    });
    let mut planes: Vec<Plane> = vec![];
    let mut cells: [Map<u32, Cell>; 2] = Default::default();
    let tree = Bvh::new(s);
    let mut near = vec![];
    for i in 0..s.t.len() {
        let (lo, hi) = s.tri_box(i);
        near.clear();
        tree.query(lo, hi, &mut near);
        for &j in near.iter().filter(|j| **j as usize != i) {
            // neighbours only meet along their edge, unless folded flat
            let (g, h) = (s.t[i].map(|x| side[0].id[x as usize]), s.t[j as usize].map(|x| side[0].id[x as usize]));
            if g.iter().filter(|x| h.contains(x)).count() == 2 {
                let odd = (0..3).find(|k| !g.contains(&h[*k])).unwrap_or(0);
                if side[0].pl[i].side(side[0].p[s.t[j as usize][odd] as usize]).signum() != 0 {
                    continue;
                }
            }
            meet(&m, &side, &mut pool, &mut planes, &mut cells, i, j as usize);
        }
    }
    let mut kept: Map<(u32, u32), ()> = Default::default();
    let bits = pieces(&side[0], s, &mut pool, &planes, &cells[0], &mut kept)?;
    let at = |i: u32| {
        let p = pool.near[i as usize];
        v(p[0], p[1], p[2]) * (1. / GRID)
    };
    let mut set = patches(&bits, &kept);
    let mut best: Map<u32, (f64, u32)> = Default::default();
    for (i, (t, _)) in bits.iter().enumerate() {
        let [p, q, r] = t.map(at);
        let l = (q - p).len().max((r - q).len()).max((p - r).len());
        let score = if l > 0. { (q - p).cross(r - p).len() / l } else { 0. };
        let b = best.entry(set.find(i) as u32).or_insert((-1., 0));
        if score > b.0 {
            *b = (score, i as u32);
        }
    }
    let mut verdict: Map<u32, i32> = Default::default();
    for (root, (_, i)) in &best {
        let (t, parent) = bits[*i as usize];
        let pl = side[0].pl[parent as usize];
        if pl.n == [0; 3] {
            verdict.insert(*root, 1);
            continue;
        }
        let c = (at(t[0]) + at(t[1]) + at(t[2])) * (1. / 3.);
        let k = pl.axis();
        let mut skip = vec![parent];
        let mut sum = 1;
        if let Some(cell) = cells[0].get(&parent) {
            for f in &cell.flush {
                if !skip.contains(f) && s.covers(*f as usize, k, c) {
                    skip.push(*f);
                    sum += if (side[0].pl[*f as usize].n[k] > 0) == (pl.n[k] > 0) { 1 } else { -1 };
                }
            }
        }
        // of several sheets in one place, only the first is kept
        let first = skip.iter().all(|f| *f >= parent);
        let w = winding(s, c, &skip);
        let (front, back) = ((w - 0.5 * sum as f64).round() >= 1., (w + 0.5 * sum as f64).round() >= 1.);
        verdict.insert(*root, if first { back as i32 - front as i32 } else { 0 });
    }
    let mut out = vec![];
    for (i, (t, parent)) in bits.iter().enumerate() {
        let f = s.f[*parent as usize];
        match verdict[&(set.find(i) as u32)] {
            1 => out.push((*t, f)),
            -1 => out.push(([t[0], t[2], t[1]], f)),
            _ => {}
        }
    }
    let pts: Vec<V3> = (0..pool.near.len() as u32).map(|i| snap(at(i))).collect();
    Solid::from_soup(&pts, out, s.s.clone())
}

/// Pairs of triangles that run through each other within one solid, and how
/// many have shrunk to a line.
pub fn tangles(s: &Solid) -> (Vec<(u32, u32)>, usize) {
    let m = [s, s];
    let reach = s.v.iter().fold(0f64, |r, p| r.max(p.x.abs()).max(p.y.abs()).max(p.z.abs()));
    let mut pool = Pool::new(reach * GRID);
    let side = m.map(|s| {
        let p: Vec<I3> = s.v.iter().map(|q| to_int(*q)).collect();
        let id = p.iter().map(|q| pool.int(*q)).collect();
        let pl = s.t.iter().map(|t| Plane::of(p[t[0] as usize], p[t[1] as usize], p[t[2] as usize])).collect();
        Side { p, id, pl }
    });
    let tree = Bvh::new(s);
    let (mut out, mut near) = (vec![], vec![]);
    for i in 0..s.t.len() {
        let (lo, hi) = s.tri_box(i);
        near.clear();
        tree.query(lo, hi, &mut near);
        for &j in near.iter().filter(|j| **j as usize > i) {
            let ids = |k: usize| s.t[k].map(|x| side[0].id[x as usize]);
            let shared = ids(i).iter().filter(|x| ids(j as usize).contains(x)).count();
            let mut cells: [Map<u32, Cell>; 2] = Default::default();
            meet(&m, &side, &mut pool, &mut vec![], &mut cells, i, j as usize);
            if let Some(c) = cells[0].get(&(i as u32)) {
                let deep = if shared < 2 { !c.segs.is_empty() } else { !c.flush.is_empty() && {
                    // folded flat onto its neighbour
                    side[0].pl[i].n[side[0].pl[i].axis()] as f64 * side[0].pl[j as usize].n[side[0].pl[i].axis()] as f64 <= 0.
                } };
                if deep {
                    out.push((i as u32, j));
                }
            }
        }
    }
    (out, side[0].pl.iter().filter(|p| p.n == [0; 3]).count())
}

/// Records where triangle i of the first mesh and j of the second touch.
fn meet(
    m: &[&Solid; 2],
    side: &[Side; 2],
    pool: &mut Pool,
    planes: &mut Vec<Plane>,
    cells: &mut [Map<u32, Cell>; 2],
    i: usize,
    j: usize,
) {
    let pl = [side[0].pl[i], side[1].pl[j]];
    let t = [m[0].t[i], m[1].t[j]];
    let p = [0, 1].map(|s| t[s].map(|x| side[s].p[x as usize]));
    let id = [0, 1].map(|s| t[s].map(|x| side[s].id[x as usize]));
    if pl[0].n == [0; 3] || pl[1].n == [0; 3] {
        return;
    }
    let d = [p[0].map(|q| pl[1].side(q).signum()), p[1].map(|q| pl[0].side(q).signum())];
    for s in 0..2 {
        if d[s][0] != 0 && d[s][0] == d[s][1] && d[s][1] == d[s][2] {
            return;
        }
    }
    let which = [i as u32, j as u32];
    if d[1] == [0; 3] {
        flush(&pl, &p, &id, pool, planes, cells, which);
        return;
    }
    // both triangles cut the common line in a stretch; keep the overlap
    let mut span = [[0u32; 2]; 2];
    for s in 0..2 {
        let mut hits = vec![];
        for e in 0..3 {
            let g = (e + 1) % 3;
            if d[s][e] == 0 {
                hits.push(id[s][e]);
            }
            if d[s][e] * d[s][g] < 0 {
                hits.push(pool.line_plane(p[s][e], p[s][g], &pl[1 - s]));
            }
        }
        let (mut lo, mut hi) = (hits[0], hits[0]);
        for h in &hits[1..] {
            if pool.cmp(*h, lo) == Ordering::Less {
                lo = *h;
            }
            if pool.cmp(*h, hi) == Ordering::Greater {
                hi = *h;
            }
        }
        span[s] = [lo, hi];
    }
    let lo = if pool.cmp(span[0][0], span[1][0]) == Ordering::Less { span[1][0] } else { span[0][0] };
    let hi = if pool.cmp(span[0][1], span[1][1]) == Ordering::Greater { span[1][1] } else { span[0][1] };
    match pool.cmp(lo, hi) {
        Ordering::Greater => {}
        Ordering::Equal => {
            for s in 0..2 {
                cells[s].entry(which[s]).or_default().pts.push(lo);
            }
        }
        Ordering::Less => {
            for s in 0..2 {
                planes.push(pl[1 - s]);
                cells[s].entry(which[s]).or_default().segs.push((lo, hi, planes.len() as u32 - 1));
            }
        }
    }
}

/// The same for two triangles lying in one plane.
fn flush(
    pl: &[Plane; 2],
    p: &[[I3; 3]; 2],
    id: &[[u32; 3]; 2],
    pool: &mut Pool,
    planes: &mut Vec<Plane>,
    cells: &mut [Map<u32, Cell>; 2],
    which: [u32; 2],
) {
    let k = pl[0].axis();
    let mut found = vec![];
    let up = [0, 1].map(|s| pl[s].n[k].signum() as i32);
    for s in 0..2 {
        let o = 1 - s;
        for e in 0..3 {
            let g = (e + 1) % 3;
            let (a, b) = (id[s][e], id[s][g]);
            let mut on = vec![];
            for q in [a, b] {
                if (0..3).all(|x| up[o] * pool.turn(k, id[o][x], id[o][(x + 1) % 3], q) >= 0) {
                    on.push(q);
                }
            }
            let turns = [0, 1, 2].map(|x| pool.turn(k, a, b, id[o][x]));
            for x in 0..3 {
                let y = (x + 1) % 3;
                let (c, d) = (id[o][x], id[o][y]);
                if turns[x] == 0 && pool.cmp(a, c) != pool.cmp(b, c) {
                    on.push(c);
                }
                if turns[x] * turns[y] < 0 && pool.turn(k, c, d, a) * pool.turn(k, c, d, b) < 0 {
                    let mut lift = p[o][x];
                    lift[k] += 1 << 20;
                    let wall = Plane::of(p[o][x], p[o][y], lift);
                    on.push(pool.line_plane(p[s][e], p[s][g], &wall));
                }
            }
            if on.is_empty() {
                continue;
            }
            on.sort_by(|x, y| pool.cmp(*x, *y));
            let mut lift = p[s][e];
            lift[k] += 1 << 20;
            planes.push(Plane::of(p[s][e], p[s][g], lift));
            found.push((on[0], on[on.len() - 1], planes.len() as u32 - 1));
        }
    }
    for s in 0..2 {
        let c = cells[s].entry(which[s]).or_default();
        c.flush.push(which[1 - s]);
        for f in &found {
            if f.0 == f.1 {
                c.pts.push(f.0);
            } else {
                c.segs.push(*f);
            }
        }
    }
}
