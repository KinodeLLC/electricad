//! Clean-up after a boolean: drops needless points and slivers, then moves
//! points on curved edges onto the exact curve.
use crate::math::*;
use crate::solid::{Solid, TINY};

struct Work<'a> {
    s: &'a mut Solid,
    /// triangles round each vertex
    at: Vec<Vec<u32>>,
    dead: Vec<bool>,
    /// points to look at again, and all points looked at
    next: Vec<bool>,
    seen: Vec<bool>,
}

pub fn tidy(s: &mut Solid) {
    let all = vec![true; s.v.len()];
    tidy_near(s, all);
}
/// The same, looking only at the marked points and what changes round them.
pub fn tidy_near(s: &mut Solid, marks: Vec<bool>) {
    let mut at = vec![vec![]; s.v.len()];
    for (i, t) in s.t.iter().enumerate() {
        for x in t {
            at[*x as usize].push(i as u32);
        }
    }
    let n = s.t.len();
    let mut w = Work { s, at, dead: vec![false; n], next: marks.clone(), seen: marks.clone() };
    let mut now: Vec<u32> = (0..marks.len() as u32).filter(|i| marks[*i as usize]).collect();
    for _ in 0..12 {
        w.next = vec![false; marks.len()];
        let mut tris: Vec<u32> = now.iter().flat_map(|u| w.at[*u as usize].iter().copied()).collect();
        tris.sort_unstable();
        tris.dedup();
        for u in &now {
            w.pull_short(*u);
        }
        for i in &tris {
            w.fix_needle(*i as usize);
        }
        for u in &now {
            w.drop_flat(*u);
        }
        for i in &tris {
            w.swap(*i as usize);
        }
        now = (0..marks.len() as u32).filter(|i| w.next[*i as usize]).collect();
        if now.is_empty() {
            break;
        }
    }
    let seen = w.finish();
    s.merge_surfaces();
    sharpen(s, &seen);
}

impl Work<'_> {
    fn stir(&mut self, i: u32) {
        for x in self.s.t[i as usize] {
            self.next[x as usize] = true;
            self.seen[x as usize] = true;
        }
    }
    fn p(&self, i: u32) -> V3 {
        self.s.v[i as usize]
    }
    fn area_dir(&self, t: [u32; 3]) -> V3 {
        let [a, b, c] = t.map(|x| self.p(x));
        (b - a).cross(c - a)
    }
    /// Neighbours of u in order, each with the triangle that follows it.
    fn fan(&self, u: u32) -> Option<Vec<(u32, u32)>> {
        let list = &self.at[u as usize];
        if list.is_empty() {
            return None;
        }
        let step: Vec<(u32, u32, u32)> = list
            .iter()
            .map(|i| {
                let t = self.s.t[*i as usize];
                let j = t.iter().position(|x| *x == u).unwrap();
                (t[(j + 1) % 3], t[(j + 2) % 3], *i)
            })
            .collect();
        let mut out = vec![(step[0].0, step[0].2)];
        let mut end = step[0].1;
        while end != step[0].0 {
            let n = step.iter().find(|x| x.0 == end)?;
            out.push((n.0, n.2));
            end = n.1;
            if out.len() > step.len() {
                return None;
            }
        }
        (out.len() == step.len()).then_some(out)
    }
    /// Neighbours of u where the surface changes.
    fn creases(&self, fan: &[(u32, u32)]) -> Vec<u32> {
        let n = fan.len();
        let f = |i: usize| self.s.f[fan[i].1 as usize];
        (0..n).filter(|i| f(*i) != f((*i + n - 1) % n)).map(|i| fan[i].0).collect()
    }
    fn can_link(&self, u: u32, w: u32, fan: &[(u32, u32)]) -> bool {
        let mut shared = 0;
        for (q, _) in fan {
            if *q != w && self.at[w as usize].iter().any(|i| self.s.t[*i as usize].contains(q)) {
                shared += 1;
            }
        }
        shared == 2 && self.at[u as usize].len() + self.at[w as usize].len() > 6
    }
    fn collapse(&mut self, u: u32, w: u32) {
        for i in std::mem::take(&mut self.at[u as usize]) {
            let t = self.s.t[i as usize];
            if t.contains(&w) {
                self.stir(i);
                self.dead[i as usize] = true;
                for x in t {
                    if x != u {
                        self.at[x as usize].retain(|k| *k != i);
                    }
                }
            } else {
                self.s.t[i as usize] = t.map(|x| if x == u { w } else { x });
                self.at[w as usize].push(i);
                self.stir(i);
            }
        }
    }
    fn pull_short(&mut self, u: u32) -> bool {
        let Some(fan) = self.fan(u) else { return false };
        let p = self.p(u);
        let mine = self.creases(&fan).len();
        for (w, _) in &fan {
            if (self.p(*w) - p).len() >= TINY || !self.can_link(u, *w, &fan) {
                continue;
            }
            let theirs = self.fan(*w).map_or(0, |f| self.creases(&f).len());
            if mine > theirs {
                continue;
            }
            let ok = fan.iter().all(|(_, i)| {
                let t = self.s.t[*i as usize];
                if t.contains(w) {
                    return true;
                }
                let (n, m) = (self.area_dir(t), self.area_dir(t.map(|x| if x == u { *w } else { x })));
                n.len() < 4. * TINY * TINY || self.height(t) < 2. * TINY || n.unit().dot(m.unit()) > 0.5
            });
            if ok {
                self.collapse(u, *w);
                return true;
            }
        }
        false
    }
    fn height(&self, t: [u32; 3]) -> f64 {
        let l = (0..3).map(|j| (self.p(t[j]) - self.p(t[(j + 1) % 3])).len()).fold(0f64, f64::max);
        if l > 0. {
            self.area_dir(t).len() / l
        } else {
            0.
        }
    }
    fn across(&self, i: usize, a: u32, b: u32) -> Option<u32> {
        self.at[a as usize].iter().copied().find(|k| *k as usize != i && self.s.t[*k as usize].contains(&b))
    }
    fn linked(&self, a: u32, b: u32) -> bool {
        self.at[a as usize].iter().any(|k| self.s.t[*k as usize].contains(&b))
    }
    fn turn_edge(&mut self, i: usize, m: usize, a: u32, b: u32, c: u32, d: u32) {
        self.s.t[i] = [a, d, c];
        self.s.t[m] = [d, b, c];
        self.at[b as usize].retain(|k| *k as usize != i);
        self.at[a as usize].retain(|k| *k as usize != m);
        self.at[d as usize].push(i as u32);
        self.at[c as usize].push(m as u32);
        self.stir(i as u32);
        self.stir(m as u32);
    }
    /// A triangle with next to no height: give it to its neighbour.
    fn fix_needle(&mut self, i: usize) -> bool {
        if self.dead[i] {
            return false;
        }
        let t = self.s.t[i];
        if self.height(t) >= TINY * 0.5 {
            return false;
        }
        let len = |j: usize| (self.p(t[j]) - self.p(t[(j + 1) % 3])).len();
        let j = (0..3).max_by(|x, y| len(*x).total_cmp(&len(*y))).unwrap();
        let (a, b, c) = (t[j], t[(j + 1) % 3], t[(j + 2) % 3]);
        let Some(m) = self.across(i, a, b) else { return false };
        let o = self.s.t[m as usize];
        let d = *o.iter().find(|x| **x != a && **x != b).unwrap();
        if d == c || self.linked(c, d) || self.height(o) < TINY {
            return false;
        }
        let n = self.area_dir(o).unit();
        let fine = |q: [u32; 3]| self.height(q) < TINY * 0.5 || self.area_dir(q).unit().dot(n) > 0.9;
        if !fine([a, d, c]) || !fine([d, b, c]) {
            return false;
        }
        self.s.f[i] = self.s.f[m as usize];
        self.turn_edge(i, m as usize, a, b, c, d);
        true
    }
    fn flat_way(&self, i: u32) -> Option<V3> {
        match self.s.s[self.s.f[i as usize] as usize] {
            crate::surf::Surf::Plane { n, .. } => Some(n),
            _ => None,
        }
    }
    /// Removes u when the shape is the same without it.
    fn drop_flat(&mut self, u: u32) -> bool {
        let Some(fan) = self.fan(u) else { return false };
        let crease = self.creases(&fan);
        let p = self.p(u);
        let mut to: Vec<u32> = match crease.len() {
            0 => fan.iter().map(|x| x.0).collect(),
            2 => {
                let (a, b) = (self.p(crease[0]), self.p(crease[1]));
                let d = b - a;
                if d.len() < TINY || (p - a).cross(d).len() / d.len() > 2e-6 || (a - p).dot(b - p) > 0. {
                    return false;
                }
                crease
            }
            _ => return false,
        };
        to.sort_by(|a, b| (self.p(*a) - p).len().total_cmp(&(self.p(*b) - p).len()));
        for w in to {
            let ok = fan.iter().all(|(_, i)| {
                let t = self.s.t[*i as usize];
                if t.contains(&w) {
                    return true;
                }
                let q = t.map(|x| if x == u { w } else { x });
                if self.height(q) < TINY {
                    return false;
                }
                let m = self.area_dir(q).unit();
                match self.flat_way(*i) {
                    Some(n) => m.dot(n) > 0.9,
                    None => self.height(t) > TINY && m.dot(self.area_dir(t).unit()) > 1. - 1e-9,
                }
            });
            if ok && self.can_link(u, w, &fan) {
                self.collapse(u, w);
                return true;
            }
        }
        false
    }
    /// Swaps a flat pair's shared edge when that makes fatter triangles.
    fn swap(&mut self, i: usize) -> bool {
        if self.dead[i] {
            return false;
        }
        let t = self.s.t[i];
        for j in 0..3 {
            let (a, b, c) = (t[j], t[(j + 1) % 3], t[(j + 2) % 3]);
            let Some(m) = self.across(i, a, b) else { continue };
            if self.s.f[i] != self.s.f[m as usize] {
                continue;
            }
            let o = self.s.t[m as usize];
            let d = *o.iter().find(|x| **x != a && **x != b).unwrap();
            let ang = |x: u32| {
                let (g, h) = (self.p(a) - self.p(x), self.p(b) - self.p(x));
                g.cross(h).len().atan2(g.dot(h))
            };
            if ang(c) + ang(d) < std::f64::consts::PI + 1e-6 || c == d {
                continue;
            }
            let n = match self.flat_way(i as u32) {
                Some(n) => n,
                None => {
                    let (x, y) = (self.area_dir(t).unit(), self.area_dir(o).unit());
                    if x.dot(y) < 1. - 1e-9 {
                        continue;
                    }
                    x
                }
            };
            let fine = |q: [u32; 3]| {
                let m = self.area_dir(q);
                m.dot(n) > 0. && self.height(q) > TINY * 0.1
            };
            if fine([a, d, c]) && fine([d, b, c]) && !self.linked(c, d) {
                self.turn_edge(i, m as usize, a, b, c, d);
                return true;
            }
        }
        false
    }
    /// Packs what is left; returns the marks of the remaining points.
    fn finish(self) -> Vec<bool> {
        let s = self.s;
        let mut name = vec![u32::MAX; s.v.len()];
        let mut vv = vec![];
        let mut seen = vec![];
        let mut n = 0;
        for i in 0..s.t.len() {
            if self.dead[i] {
                continue;
            }
            s.t[n] = s.t[i].map(|x| {
                if name[x as usize] == u32::MAX {
                    name[x as usize] = vv.len() as u32;
                    vv.push(s.v[x as usize]);
                    seen.push(self.seen[x as usize]);
                }
                name[x as usize]
            });
            s.f[n] = s.f[i];
            n += 1;
        }
        s.t.truncate(n);
        s.f.truncate(n);
        s.v = vv;
        seen
    }
}

/// Moves points where curved faces meet others onto the true intersection.
fn sharpen(s: &mut Solid, seen: &[bool]) {
    let mut at: Vec<Vec<u32>> = vec![vec![]; s.v.len()];
    for (i, t) in s.t.iter().enumerate() {
        for x in t {
            at[*x as usize].push(i as u32);
        }
    }
    for u in (0..s.v.len()).filter(|u| seen[*u]) {
        let mut on: Vec<u32> = at[u].iter().map(|i| s.f[*i as usize]).collect();
        on.sort();
        on.dedup();
        let p = s.v[u];
        let Some(q) = s.onto(p, &on, 0.06) else { continue };
        let q = snap(q);
        if q == p {
            continue;
        }
        let before: Vec<V3> = at[u].iter().map(|i| s.normal(*i as usize)).collect();
        s.v[u] = q;
        let bad = at[u].iter().zip(&before).any(|(i, n)| {
            let m = s.normal(*i as usize);
            m.dot(*n) <= 0. || m.unit().dot(n.unit()) < 0.7
        });
        if bad {
            s.v[u] = p;
        }
    }
}
