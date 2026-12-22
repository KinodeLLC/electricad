//! A solid is a closed triangle mesh in which every triangle knows the true
//! surface it stands for. Faces and edges in the CAD sense are read back from
//! where those surfaces change.
use crate::arrange::Map;
use crate::math::*;
use crate::surf::Surf;

pub struct Dsu(Vec<u32>);
impl Dsu {
    pub fn new(n: usize) -> Dsu {
        Dsu((0..n as u32).collect())
    }
    pub fn find(&mut self, mut i: usize) -> usize {
        while self.0[i] as usize != i {
            self.0[i] = self.0[self.0[i] as usize];
            i = self.0[i] as usize;
        }
        i
    }
    pub fn join(&mut self, a: usize, b: usize) {
        let (a, b) = (self.find(a), self.find(b));
        self.0[a.max(b)] = a.min(b) as u32;
    }
}

#[derive(Clone, Default, Debug)]
pub struct Solid {
    pub v: Vec<V3>,
    pub t: Vec<[u32; 3]>,
    /// surface number of each triangle
    pub f: Vec<u32>,
    pub s: Vec<Surf>,
}
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Shape {
    Line,
    Circle { o: V3, a: V3, r: f64 },
    Curve,
}
#[derive(Clone, Debug)]
pub struct Edge {
    /// vertices in order, running with the triangles of faces[0]
    pub path: Vec<u32>,
    pub closed: bool,
    pub faces: [u32; 2],
    pub shape: Shape,
}
/// Lengths below this are rounding noise and get cleaned away.
pub const TINY: f64 = 2e-5;

impl Solid {
    pub fn normal(&self, i: usize) -> V3 {
        let [a, b, c] = self.t[i].map(|x| self.v[x as usize]);
        (b - a).cross(c - a)
    }
    pub fn tri_box(&self, i: usize) -> (V3, V3) {
        let [a, b, c] = self.t[i].map(|x| self.v[x as usize]);
        (a.min(b).min(c), a.max(b).max(c))
    }
    pub fn bounds(&self) -> (V3, V3) {
        let big = v(f64::MAX, f64::MAX, f64::MAX);
        self.v.iter().fold((big, -big), |(l, h), p| (l.min(*p), h.max(*p)))
    }
    /// Is c, a point in the plane of triangle i, inside it? Flattened along axis k.
    pub fn covers(&self, i: usize, k: usize, c: V3) -> bool {
        let n = self.normal(i).get(k);
        let t = self.t[i].map(|x| self.v[x as usize]);
        (0..3).all(|j| (t[(j + 1) % 3] - t[j]).cross(c - t[j]).get(k) * n >= -1e-12 * n * n)
    }
    pub fn volume6(&self) -> f64 {
        let o = self.v.first().copied().unwrap_or(ZERO);
        self.t
            .iter()
            .map(|t| {
                let [a, b, c] = t.map(|x| self.v[x as usize] - o);
                a.dot(b.cross(c))
            })
            .sum()
    }

    /// Builds a solid from loose triangles that index shared points.
    pub fn from_soup(pts: &[V3], tris: Vec<([u32; 3], u32)>, s: Vec<Surf>) -> Result<Solid, String> {
        Self::from_marked_soup(pts, tris, s, &[]).map(|x| x.0)
    }
    /// The same, carrying a mark from triangles over to their corners.
    pub fn from_marked_soup(
        pts: &[V3],
        tris: Vec<([u32; 3], u32)>,
        s: Vec<Surf>,
        marks: &[bool],
    ) -> Result<(Solid, Vec<bool>), String> {
        // triangles that shrank to nothing still matter for how others join up
        let real = |t: &[u32; 3]| t[0] != t[1] && t[1] != t[2] && t[2] != t[0];
        // half edges as (low, high, triangle, slot, runs upwards)
        type Half = (u32, u32, u32, u8, bool);
        let mut half: Vec<Half> = Vec::with_capacity(tris.len() * 3);
        for (i, (t, _)) in tris.iter().enumerate() {
            if real(t) {
                for j in 0..3 {
                    let (a, b) = (t[j], t[(j + 1) % 3]);
                    half.push((a.min(b), a.max(b), i as u32, j as u8, a < b));
                }
            }
        }
        half.sort_unstable();
        let mut set = Dsu::new(tris.len() * 3);
        let mut join = |g: &Half, h: &Half| {
            let c = |h: &Half, end: usize| h.2 as usize * 3 + (h.3 as usize + end) % 3;
            set.join(c(g, 0), c(h, 1));
            set.join(c(g, 1), c(h, 0));
        };
        for list in half.chunk_by(|g, h| (g.0, g.1) == (h.0, h.1)) {
            if list.iter().filter(|h| h.4).count() * 2 != list.len() {
                return Err("the result would not be a closed solid".into());
            }
            if list.len() == 2 {
                join(&list[0], &list[1]);
                continue;
            }
            // several sheets meet here: pair up the two sides of each wedge
            let (pa, pb) = (pts[list[0].0 as usize], pts[list[0].1 as usize]);
            let d = (pb - pa).unit();
            let x = d.any_perp();
            let y = d.cross(x);
            let mut by: Vec<(f64, Half)> = list
                .iter()
                .map(|h| {
                    let c = tris[h.2 as usize].0[(h.3 as usize + 2) % 3];
                    let q = pts[c as usize] - pa;
                    (-q.dot(y).atan2(q.dot(x)), *h)
                })
                .collect();
            by.sort_by(|p, q| p.0.total_cmp(&q.0).then(q.1 .4.cmp(&p.1 .4)));
            let n = by.len();
            let mut used = vec![false; n];
            for i in 0..n {
                if by[i].1 .4 {
                    let k = (1..n).map(|k| (i + k) % n).find(|k| !by[*k].1 .4 && !used[*k]).unwrap();
                    used[k] = true;
                    join(&by[i].1, &by[k].1);
                }
            }
        }
        let mut name = vec![u32::MAX; tris.len() * 3];
        let mut out = Solid { s, ..Default::default() };
        let mut mark = vec![];
        for (i, (t, f)) in tris.iter().enumerate() {
            if !real(t) {
                continue;
            }
            let q = [0, 1, 2].map(|j| {
                let n = &mut name[set.find(i * 3 + j)];
                if *n == u32::MAX {
                    *n = out.v.len() as u32;
                    out.v.push(pts[t[j] as usize]);
                    mark.push(false);
                }
                mark[*n as usize] |= marks.get(i).copied().unwrap_or(false);
                *n
            });
            out.t.push(q);
            out.f.push(*f);
        }
        out.merge_surfaces();
        Ok((out, mark))
    }

    /// Gives equal surfaces one number and drops unused ones.
    pub fn merge_surfaces(&mut self) {
        let mut to = vec![u32::MAX; self.s.len()];
        let mut keep: Vec<Surf> = vec![];
        for f in &mut self.f {
            let i = *f as usize;
            if to[i] == u32::MAX {
                let q = self.s[i];
                to[i] = match keep.iter().position(|k| k.same(&q)) {
                    Some(k) => k as u32,
                    None => {
                        keep.push(q);
                        keep.len() as u32 - 1
                    }
                };
            }
            *f = to[i];
        }
        self.s = keep;
    }

    /// Triangle on the other side of each triangle edge.
    pub fn sides(&self) -> Vec<[u32; 3]> {
        let mut out = vec![[u32::MAX; 3]; self.t.len()];
        // triangles by their lowest corner on each edge, then a short scan
        let mut half: Vec<(u32, u32, u32)> = Vec::with_capacity(self.t.len() * 3);
        for (i, t) in self.t.iter().enumerate() {
            for j in 0..3 {
                let (a, b) = (t[j], t[(j + 1) % 3]);
                half.push((a.min(b), a.max(b), (i * 3 + j) as u32));
            }
        }
        half.sort_unstable();
        for w in half.windows(2) {
            if (w[0].0, w[0].1) == (w[1].0, w[1].1) {
                let (g, h) = (w[0].2 as usize, w[1].2 as usize);
                out[g / 3][g % 3] = (h / 3) as u32;
                out[h / 3][h % 3] = (g / 3) as u32;
            }
        }
        out
    }
    pub fn is_closed(&self) -> bool {
        let mut at: Map<(u32, u32), i32> = Default::default();
        for t in &self.t {
            for j in 0..3 {
                *at.entry((t[j], t[(j + 1) % 3])).or_default() += 1;
            }
        }
        at.iter().all(|((a, b), n)| *n == 1 && at.get(&(*b, *a)) == Some(&1))
    }

    /// Splits the mesh into connected faces; returns the face of each triangle.
    pub fn faces(&self, side: &[[u32; 3]]) -> (Vec<u32>, usize) {
        self.flood(side, |a, b| self.f[a] == self.f[b])
    }
    pub fn bodies(&self, side: &[[u32; 3]]) -> (Vec<u32>, usize) {
        self.flood(side, |_, _| true)
    }
    fn flood(&self, side: &[[u32; 3]], same: impl Fn(usize, usize) -> bool) -> (Vec<u32>, usize) {
        let mut out = vec![u32::MAX; self.t.len()];
        let mut n = 0;
        for i in 0..out.len() {
            if out[i] != u32::MAX {
                continue;
            }
            out[i] = n;
            let mut todo = vec![i];
            while let Some(k) = todo.pop() {
                for &m in &side[k] {
                    if m != u32::MAX && out[m as usize] == u32::MAX && same(k, m as usize) {
                        out[m as usize] = n;
                        todo.push(m as usize);
                    }
                }
            }
            n += 1;
        }
        (out, n as usize)
    }

    pub fn edges(&self, side: &[[u32; 3]], face: &[u32]) -> Vec<Edge> {
        // half edges along face borders, from the lower numbered face
        let mut half: Vec<(u32, u32, [u32; 2])> = vec![];
        let mut touch: Vec<Vec<u32>> = vec![vec![]; self.v.len()];
        for (i, t) in self.t.iter().enumerate() {
            for j in 0..3 {
                let m = side[i][j];
                if m == u32::MAX || face[i] >= face[m as usize] {
                    continue;
                }
                let h = half.len() as u32;
                half.push((t[j], t[(j + 1) % 3], [face[i], face[m as usize]]));
                touch[t[j] as usize].push(h);
                touch[t[(j + 1) % 3] as usize].push(h);
            }
        }
        let next = |h: usize, at: u32| -> Option<usize> {
            let l = &touch[at as usize];
            if l.len() != 2 {
                return None;
            }
            let o = l[(l[0] as usize == h) as usize] as usize;
            (half[o].2 == half[h].2).then_some(o)
        };
        let mut done = vec![false; half.len()];
        let mut out = vec![];
        for h in 0..half.len() {
            if done[h] {
                continue;
            }
            // back up to where this edge begins
            let mut first = h;
            while let Some(p) = next(first, half[first].0) {
                if p == h || half[p].1 != half[first].0 {
                    first = h;
                    break;
                }
                first = p;
            }
            let mut path = vec![half[first].0];
            let mut k = first;
            loop {
                done[k] = true;
                path.push(half[k].1);
                match next(k, half[k].1) {
                    Some(n) if !done[n] && half[n].0 == half[k].1 => k = n,
                    _ => break,
                }
            }
            let closed = path.len() > 3 && path[0] == path[path.len() - 1];
            let faces = half[first].2;
            out.push(Edge { path, closed, faces, shape: Shape::Curve });
        }
        let mut surf = vec![0; face.iter().max().map_or(0, |m| *m as usize + 1)];
        for (i, f) in face.iter().enumerate() {
            surf[*f as usize] = self.f[i];
        }
        for e in &mut out {
            let q = e.faces.map(|f| self.s[surf[f as usize] as usize]);
            e.shape = self.classify(&e.path, &q);
        }
        out
    }
    fn classify(&self, path: &[u32], s: &[Surf; 2]) -> Shape {
        let p: Vec<V3> = path.iter().map(|i| self.v[*i as usize]).collect();
        let mut axes: Vec<(V3, V3)> = s.iter().filter_map(|q| q.axis()).collect();
        match (s[0], s[1]) {
            (Surf::Sphere { o, .. }, Surf::Plane { n, .. }) | (Surf::Plane { n, .. }, Surf::Sphere { o, .. }) => {
                axes.push((o, n))
            }
            (Surf::Sphere { o, .. }, Surf::Sphere { o: q, .. }) => axes.push((o, (q - o).unit())),
            _ => {}
        }
        for (q, r) in [(s[0], s[1]), (s[1], s[0])] {
            // a flat slice through the axis of a ring or cone tube
            if let (Surf::Torus { o, a, big, r }, Surf::Plane { n, d }) = (q, r) {
                if n.dot(a).abs() < 1e-7 && (n.dot(o) - d).abs() < 1e-5 {
                    let w = p[0] - o;
                    let c = o + (w - a * w.dot(a)).unit() * big;
                    if p.iter().all(|x| ((*x - c).len() - r).abs() < 2e-4) {
                        return Shape::Circle { o: c, a: n, r };
                    }
                }
            }
        }
        for (o, a) in axes {
            let polar = |q: V3| {
                let h = (q - o).dot(a);
                (h, (q - o - a * h).len())
            };
            let (h, r) = polar(p[0]);
            let level = p.iter().all(|q| {
                let (g, u) = polar(*q);
                (g - h).abs() < 2e-4 && (u - r).abs() < 2e-4
            });
            // two points can sit level by chance; both surfaces settle it
            if level && r > 1e-4 && (p.len() > 4 || s.iter().all(|q| q.unchanged_by_spin(o, a))) {
                return Shape::Circle { o: o + a * h, a, r };
            }
        }
        let (a, b) = (p[0], p[p.len() - 1]);
        let d = (b - a).unit();
        if d.len() > 0.5 && p.iter().all(|q| (*q - a).cross(d).len() < 1e-4) {
            return Shape::Line;
        }
        if s.iter().any(|q| q.is_plane()) && p.len() > 4 {
            // a sweep cut square can still leave a plain circle
            if let Some((o, n, r)) = circle_of(p[0], p[p.len() / 3], p[2 * p.len() / 3]) {
                if p.iter().all(|q| ((*q - o).len() - r).abs() < 2e-4 && (*q - o).dot(n).abs() < 2e-4) {
                    return Shape::Circle { o, a: n, r };
                }
            }
        }
        Shape::Curve
    }

    pub fn moved(&self, x: &Xf) -> Solid {
        let mut s = self.clone();
        for p in &mut s.v {
            *p = snap(x.at(*p));
        }
        for q in &mut s.s {
            *q = q.moved(x);
        }
        if x.flips() {
            for t in &mut s.t {
                t.swap(1, 2);
            }
        }
        s
    }
    pub fn append(&mut self, o: &Solid) {
        let (n, k) = (self.v.len() as u32, self.s.len() as u32);
        self.v.extend(&o.v);
        self.s.extend(&o.s);
        self.t.extend(o.t.iter().map(|t| t.map(|x| x + n)));
        self.f.extend(o.f.iter().map(|f| f + k));
        self.merge_surfaces();
    }

    /// Cuts every triangle in four, putting the new points on the true surfaces.
    pub fn finer(&self) -> Solid {
        let mut out = Solid { v: self.v.clone(), s: self.s.clone(), ..Default::default() };
        let side = self.sides();
        let mut done: Vec<[u32; 3]> = Vec::with_capacity(self.t.len());
        for (i, t) in self.t.iter().enumerate() {
            let m = [0, 1, 2].map(|j| {
                let (a, b) = (t[j], t[(j + 1) % 3]);
                let n = side[i][j] as usize;
                if n < i {
                    // the neighbour has made this point already
                    if let Some(k) = (0..3).find(|k| self.t[n][*k] == b && self.t[n][(*k + 1) % 3] == a) {
                        return done[n][k];
                    }
                }
                let mut p = self.v[a as usize].lerp(self.v[b as usize], 0.5);
                let mut on = vec![self.f[i]];
                if side[i][j] != u32::MAX && self.f[side[i][j] as usize] != self.f[i] {
                    on.push(self.f[side[i][j] as usize]);
                }
                if let ([_], Some((o, ax))) = (&on[..], self.s[self.f[i] as usize].axis()) {
                    // halve the turn round the axis, not the straight chord
                    let polar = |q: V3| {
                        let h = (q - o).dot(ax);
                        let w = q - o - ax * h;
                        (h, w.len(), w.unit())
                    };
                    let ((h, r, e), (g, u, w)) = (polar(self.v[a as usize]), polar(self.v[b as usize]));
                    let way = if r < 1e-6 { w } else if u < 1e-6 { e } else { (e + w).unit() };
                    let turned = o + ax * ((h + g) / 2.) + way * ((r + u) / 2.);
                    if (turned - p).len() < 0.1 * (self.v[a as usize] - self.v[b as usize]).len() {
                        p = turned;
                    }
                }
                let reach = (self.v[a as usize] - self.v[b as usize]).len();
                out.v.push(self.onto(p, &on, reach * 0.1).unwrap_or(p));
                out.v.len() as u32 - 1
            });
            done.push(m);
            for q in [[t[0], m[0], m[2]], [m[0], t[1], m[1]], [m[2], m[1], t[2]], m] {
                out.t.push(q);
                out.f.push(self.f[i]);
            }
        }
        out
    }
    /// The nearest point to p lying on all the given surfaces.
    pub fn onto(&self, p: V3, on: &[u32], reach: f64) -> Option<V3> {
        let list: Vec<&Surf> = on.iter().map(|f| &self.s[*f as usize]).collect();
        if list.iter().all(|s| s.is_plane() || s.is_free()) {
            return None;
        }
        let mut q = p;
        for _ in 0..12 {
            let rows: Vec<(V3, f64)> = list.iter().filter_map(|s| s.dist(q)).map(|(d, g)| (g, -d)).collect();
            let step = least_step(&rows);
            q = q + step;
            if step.len() < 1e-10 {
                break;
            }
        }
        let worst = list.iter().filter_map(|s| s.dist(q)).fold(0f64, |m, (d, _)| m.max(d.abs()));
        (q.finite() && worst < 1e-5 && (q - p).len() <= reach).then_some(q)
    }
}

/// Centre, axis and radius of the circle through three points.
pub fn circle_of(a: V3, b: V3, c: V3) -> Option<(V3, V3, f64)> {
    let (u, w) = (b - a, c - a);
    let n = u.cross(w);
    let nn = n.dot(n);
    if nn < 1e-14 {
        return None;
    }
    let o = (n.cross(u) * w.dot(w) + w.cross(n) * u.dot(u)) * (0.5 / nn);
    Some((a + o, n.unit(), o.len()))
}

/// Bounding boxes in a tree, for finding close triangles fast.
pub struct Bvh<'a> {
    pub solid: &'a Solid,
    pub order: Vec<u32>,
    /// box, then either two children or a run of `order`
    pub nodes: Vec<(V3, V3, u32, u32)>,
}
const LEAF: u32 = 1 << 31;
impl<'a> Bvh<'a> {
    pub fn new(solid: &'a Solid) -> Bvh<'a> {
        let mut b = Bvh { solid, order: (0..solid.t.len() as u32).collect(), nodes: vec![] };
        if !solid.t.is_empty() {
            let boxes: Vec<(V3, V3)> = (0..solid.t.len()).map(|i| solid.tri_box(i)).collect();
            b.build(&boxes, 0, solid.t.len());
        }
        b
    }
    fn build(&mut self, boxes: &[(V3, V3)], from: usize, to: usize) -> u32 {
        let (mut lo, mut hi) = boxes[self.order[from] as usize];
        for i in &self.order[from + 1..to] {
            lo = lo.min(boxes[*i as usize].0);
            hi = hi.max(boxes[*i as usize].1);
        }
        let me = self.nodes.len();
        self.nodes.push((lo, hi, from as u32, LEAF | (to - from) as u32));
        if to - from > 4 {
            let d = hi - lo;
            let k = if d.x > d.y && d.x > d.z {
                0
            } else if d.y > d.z {
                1
            } else {
                2
            };
            let mid = (from + to) / 2;
            let c = |i: &u32| boxes[*i as usize].0.get(k) + boxes[*i as usize].1.get(k);
            self.order[from..to].select_nth_unstable_by(mid - from, |a, b| c(a).total_cmp(&c(b)));
            let l = self.build(boxes, from, mid);
            let r = self.build(boxes, mid, to);
            self.nodes[me].2 = l;
            self.nodes[me].3 = r;
        }
        me as u32
    }
    pub fn query(&self, lo: V3, hi: V3, out: &mut Vec<u32>) {
        if self.nodes.is_empty() {
            return;
        }
        let mut todo = vec![0u32];
        while let Some(i) = todo.pop() {
            let (l, h, a, b) = self.nodes[i as usize];
            if l.x > hi.x || l.y > hi.y || l.z > hi.z || h.x < lo.x || h.y < lo.y || h.z < lo.z {
                continue;
            }
            if b & LEAF != 0 {
                out.extend(&self.order[a as usize..(a + (b & !LEAF)) as usize]);
            } else {
                todo.push(a);
                todo.push(b);
            }
        }
    }
    pub fn children(&self, i: u32) -> Result<(u32, u32), &[u32]> {
        let (_, _, a, b) = self.nodes[i as usize];
        if b & LEAF != 0 {
            Err(&self.order[a as usize..(a + (b & !LEAF)) as usize])
        } else {
            Ok((a, b))
        }
    }
}
