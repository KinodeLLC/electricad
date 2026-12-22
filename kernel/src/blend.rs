//! Fillets and chamfers. A ball of the given radius is rolled along the edge,
//! touching both faces; the sliver between ball and edge is built as a solid
//! of its own and cut away (outside corners) or added (inside corners).
//! Background: Vida, Martin and Varady, "A survey of blending methods that use
//! parametric surfaces" (1994).
use crate::arrange::{winding, Op};
use crate::make::steps;
use crate::math::*;
use crate::measure::tri_tri;
use crate::ops::combine;
use crate::solid::{Edge, Solid};
use crate::surf::Surf;

/// Part of a face as seen from one point of an edge.
#[derive(Clone, Copy)]
struct Wall {
    surf: Surf,
    f: u32,
    /// outward normal at the edge point
    n: V3,
    p: V3,
}
impl Wall {
    /// Distance outside the wall and the outward direction there.
    fn out(&self, q: V3) -> (f64, V3) {
        match self.surf.dist(q) {
            Some((d, g)) => {
                let (_, at) = self.surf.dist(self.p).unwrap();
                let k = if at.dot(self.n) < 0. { -1. } else { 1. };
                (d * k, g * k)
            }
            None => (self.n.dot(q - self.p), self.n),
        }
    }
    fn drop_on(&self, q: V3) -> V3 {
        let (d, g) = self.out(q);
        q - g * d
    }
}
/// One cross-section of the sliver.
#[derive(Clone)]
struct Slice {
    p: V3,
    t: V3,
    w: [Wall; 2],
    c: V3,
    touch: [V3; 2],
}
struct Chain {
    path: Vec<u32>,
    /// faces left and right of each step
    side: Vec<[u32; 2]>,
    closed: bool,
}
struct Ctx<'a> {
    s: &'a Solid,
    face: Vec<u32>,
    at: Vec<Vec<u32>>,
    r: f64,
    round: bool,
}

impl Ctx<'_> {
    fn wall(&self, x: u32, f: u32) -> Wall {
        let p = self.s.v[x as usize];
        let mut sum = ZERO;
        let mut k = 0;
        for i in &self.at[x as usize] {
            if self.face[*i as usize] == f {
                sum = sum + self.s.normal(*i as usize).unit();
                k = self.s.f[*i as usize];
            }
        }
        let surf = self.s.s[k as usize];
        Wall { surf, f: k, n: surf.normal(p, sum.unit()), p }
    }
    fn tangent(&self, x: u32, f: [u32; 2], way: V3) -> (V3, [Wall; 2]) {
        let w = f.map(|f| self.wall(x, f));
        let t = w[0].n.cross(w[1].n);
        let t = if t.len() < 1e-3 { way } else { t.unit() };
        (if t.dot(way) < 0. { -t } else { t }, w)
    }
    fn chains(&self, edges: &[Edge], ids: &[u32]) -> Result<Vec<Chain>, String> {
        let way = |e: &Edge, end: bool| {
            let p = |i: usize| self.s.v[e.path[i] as usize];
            let n = e.path.len();
            if end {
                (p(n - 1) - p(n - 2)).unit()
            } else {
                (p(1) - p(0)).unit()
            }
        };
        let corner = |e: &Edge, end: bool| {
            let x = if end { e.path[e.path.len() - 1] } else { e.path[0] };
            let (t, w) = self.tangent(x, e.faces, way(e, end));
            (x, t, w[0].n.cross(w[1].n).len() > 0.02)
        };
        let mut want: Vec<u32> = vec![];
        for i in ids {
            let e = edges.get(*i as usize).ok_or("There is no such edge")?;
            if !corner(e, false).2 && !corner(e, true).2 {
                return Err("That edge is already smooth".into());
            }
            if !want.contains(i) {
                want.push(*i);
            }
        }
        // edges that carry on in the same direction belong to the same blend
        let mut out: Vec<Chain> = vec![];
        let mut used = vec![false; edges.len()];
        for i in want {
            if std::mem::replace(&mut used[i as usize], true) {
                continue;
            }
            let e = &edges[i as usize];
            let mut c = Chain { path: e.path.clone(), side: vec![e.faces; e.path.len() - 1], closed: e.closed };
            for _ in 0..2 {
                while !c.closed {
                    let n = c.path.len();
                    let x = c.path[n - 1];
                    let step = (self.s.v[x as usize] - self.s.v[c.path[n - 2] as usize]).unit();
                    let (t, _) = self.tangent(x, c.side[n - 2], step);
                    let next = edges.iter().enumerate().find_map(|(k, e)| {
                        if used[k] || e.closed {
                            return None;
                        }
                        [false, true].into_iter().find_map(|end| {
                            let (y, u, sharp) = corner(e, end);
                            let u = if end { -u } else { u };
                            (y == x && sharp && u.dot(t) > 0.9999).then_some((k, end))
                        })
                    });
                    let Some((k, end)) = next else { break };
                    used[k] = true;
                    let e = &edges[k];
                    let mut path = e.path.clone();
                    let mut faces = e.faces;
                    if end {
                        path.reverse();
                        faces.reverse();
                    }
                    c.side.extend(vec![faces; path.len() - 1]);
                    c.path.extend(&path[1..]);
                    c.closed = c.path[0] == c.path[c.path.len() - 1];
                }
                c.path.reverse();
                c.side.reverse();
                c.side.iter_mut().for_each(|f| f.reverse());
            }
            out.push(c);
        }
        Ok(out)
    }
    fn slice(&self, p: V3, t: V3, w: [Wall; 2], bend: f64) -> Result<Slice, String> {
        let r = self.r;
        let fail = || Err(format!("A size of {r} mm does not fit on that edge"));
        if !self.round {
            let into = [w[0].n.cross(t).unit(), t.cross(w[1].n).unit()];
            let touch = [0, 1].map(|i| w[i].drop_on(p + into[i] * r));
            let c = p - (w[0].n + w[1].n) * (bend * r);
            return Ok(Slice { p, t, w, c, touch });
        }
        let co = 1. + w[0].n.dot(w[1].n);
        if co < 1e-3 {
            return fail();
        }
        let mut c = p - (w[0].n + w[1].n) * (bend * r / co);
        for _ in 0..30 {
            let (a, b) = (w[0].out(c), w[1].out(c));
            let Some(d) = solve3([a.1, b.1, t], [-bend * r - a.0, -bend * r - b.0, (p - c).dot(t)]) else {
                return fail();
            };
            c = c + d;
            if d.len() < 1e-11 {
                break;
            }
        }
        let (a, b) = (w[0].out(c), w[1].out(c));
        if !c.finite() || (a.0 + bend * r).abs() > 1e-6 || (b.0 + bend * r).abs() > 1e-6 {
            return fail();
        }
        Ok(Slice { p, t, w, c, touch: [c + a.1 * (bend * r), c + b.1 * (bend * r)] })
    }
    fn turn(&self, k: &Slice) -> f64 {
        let (a, b) = (k.touch[0] - k.c, k.touch[1] - k.c);
        a.cross(b).len().atan2(a.dot(b))
    }
    fn flats(&self, ang: f64) -> usize {
        if self.round {
            ((ang / std::f64::consts::TAU * steps(self.r) as f64).ceil() as usize).max(2)
        } else {
            1
        }
    }
    fn arc(&self, k: &Slice, n: usize) -> Vec<V3> {
        if !self.round {
            return k.touch.to_vec();
        }
        arc(k.c, k.touch[0], k.touch[1], n)
    }
    /// How far the sliver reaches past the faces, so it cuts them cleanly.
    fn spare(&self, k: &Slice) -> f64 {
        let bow = |i: usize| k.w[i].out(k.touch[i].lerp(k.p, 0.5)).0.abs();
        0.02 + 0.05 * self.r.min(4.) + 1.5 * bow(0).max(bow(1))
    }
    /// Outline of a slice: along the ball, then round the outside of the edge.
    fn ring(&self, k: &Slice, n: usize, bend: f64) -> Vec<V3> {
        let m = self.spare(k) * bend;
        let mut out = self.arc(k, n);
        let n2 = k.w[1].out(k.touch[1]).1;
        let n1 = k.w[0].out(k.touch[0]).1;
        out.push(k.touch[1] + n2 * m);
        out.push(k.p + (k.w[0].n + k.w[1].n) * (m / (1. + k.w[0].n.dot(k.w[1].n)).max(0.05)));
        out.push(k.touch[0] + n1 * m);
        out
    }
    fn skin(&self, a: &Slice, b: &Slice) -> Surf {
        let flat = a.w.iter().all(|w| w.surf.is_plane());
        let way = if flat { a.w[0].n.cross(a.w[1].n).unit() } else { a.t };
        if flat || (way.cross(b.t).len() < 1e-5 && (b.c - a.c).cross(way).len() < 1e-5) {
            return if self.round {
                Surf::Cyl { o: a.c, a: way, r: self.r }
            } else {
                Surf::plane((a.touch[1] - a.touch[0]).cross(way), a.touch[0])
            };
        }
        let mut axes: Vec<(V3, V3)> = a.w.iter().filter_map(|w| w.surf.axis()).collect();
        match (a.w[0].surf, a.w[1].surf) {
            (Surf::Sphere { o, .. }, Surf::Plane { n, .. }) | (Surf::Plane { n, .. }, Surf::Sphere { o, .. }) => {
                axes.push((o, n))
            }
            (Surf::Sphere { o, .. }, Surf::Sphere { o: q, .. }) => axes.push((o, (q - o).unit())),
            _ => {}
        }
        for (o, x) in axes {
            if !a.w.iter().all(|w| w.surf.unchanged_by_spin(o, x)) {
                continue;
            }
            let polar = |p: V3| {
                let h = (p - o).dot(x);
                (h, (p - o - x * h).len())
            };
            if self.round {
                let (h, big) = polar(a.c);
                return if big < 1e-6 {
                    Surf::Sphere { o: a.c, r: self.r }
                } else {
                    Surf::Torus { o: o + x * h, a: x, big, r: self.r }
                };
            }
            let ((h, r), (g, q)) = (polar(a.touch[0]), polar(a.touch[1]));
            let (dh, dr) = (g - h, q - r);
            if dh.abs() < 1e-7 {
                return Surf::plane(x, a.touch[0]);
            }
            if dr.abs() < 1e-7 {
                return Surf::Cyl { o, a: x, r };
            }
            let l = dh.hypot(dr);
            let up = if dh * dr > 0. { x } else { -x };
            return Surf::Cone { o: o + x * (h - r * dh / dr), a: up, s: dr.abs() / l, c: dh.abs() / l };
        }
        Surf::free()
    }
}
fn arc(c: V3, a: V3, b: V3, n: usize) -> Vec<V3> {
    let (u, w) = (a - c, b - c);
    let ang = u.cross(w).len().atan2(u.dot(w));
    let side = (w - u * (w.dot(u) / u.dot(u))).unit() * u.len();
    let mut out: Vec<V3> = (0..=n)
        .map(|i| {
            let t = ang * i as f64 / n as f64;
            c + u * t.cos() + side * t.sin()
        })
        .collect();
    out[0] = a;
    out[n] = b;
    out
}
/// Distance along d from q to a surface.
fn reach(q: V3, d: V3, s: &Surf) -> Option<f64> {
    let mut k = 0.;
    for _ in 0..30 {
        let (e, g) = s.dist(q + d * k)?;
        let z = g.dot(d);
        if z.abs() < 0.05 {
            return None;
        }
        k -= e / z;
        if (e / z).abs() < 1e-11 {
            return Some(k);
        }
    }
    None
}
fn slab(ring: &[Vec<V3>], closed: bool, skin: &[Surf], flats: usize) -> Solid {
    let m = ring[0].len();
    let mut s = Solid::default();
    for r in ring {
        s.v.extend(r.iter().map(|p| snap(*p)));
    }
    s.s = skin.to_vec();
    let (n, id) = (ring.len(), |k: usize, i: usize| (k % ring.len() * m + i % m) as u32);
    for k in 0..if closed { n } else { n - 1 } {
        for i in 0..m {
            // the thin sides beside a free-form blend count as part of it
            let beside = (i == flats || i + 1 == m) && skin[k].is_free();
            let f = if i < flats || beside {
                k as u32
            } else {
                s.s.push(Surf::free());
                s.s.len() as u32 - 1
            };
            let (a, b, c, d) = (id(k, i), id(k, i + 1), id(k + 1, i + 1), id(k + 1, i));
            s.t.extend([[a, b, c], [a, c, d]]);
            s.f.extend([f, f]);
        }
    }
    if !closed {
        let tip = flats + 2;
        for (k, flip) in [(0, true), (n - 1, false)] {
            let r = &ring[k];
            let mut sum = ZERO;
            for i in 0..m {
                sum = sum + (r[i] - r[tip]).cross(r[(i + 1) % m] - r[tip]);
            }
            s.s.push(Surf::plane(if flip { -sum } else { sum }, r[tip]));
            let f = s.s.len() as u32 - 1;
            for i in 0..m {
                let (a, b) = (id(k, i), id(k, i + 1));
                let t = id(k, tip);
                if a != t && b != t {
                    s.t.push(if flip { [t, b, a] } else { [t, a, b] });
                    s.f.push(f);
                }
            }
        }
    }
    outward(s)
}
fn outward(mut s: Solid) -> Solid {
    if s.volume6() < 0. {
        for t in &mut s.t {
            t.swap(1, 2);
        }
        for q in &mut s.s {
            if let Surf::Plane { n, d } = q {
                *n = -*n;
                *d = -*d;
            }
        }
    }
    s
}

pub fn blend(s: &Solid, ids: &[u32], r: f64, round: bool) -> Result<Solid, String> {
    if !(r > 1e-3) {
        return Err("The size must be above zero".into());
    }
    if ids.is_empty() {
        return Ok(s.clone());
    }
    let side = s.sides();
    let (face, _) = s.faces(&side);
    let edges = s.edges(&side, &face);
    let mut at = vec![vec![]; s.v.len()];
    for (i, t) in s.t.iter().enumerate() {
        for x in t {
            at[*x as usize].push(i as u32);
        }
    }
    let cx = Ctx { s, face, at, r, round };
    let chains = cx.chains(&edges, ids)?;
    // how many blends end at each corner
    let mut ends: std::collections::HashMap<u32, Vec<(usize, bool)>> = Default::default();
    for (i, c) in chains.iter().enumerate() {
        if !c.closed {
            ends.entry(c.path[0]).or_default().push((i, false));
            ends.entry(c.path[c.path.len() - 1]).or_default().push((i, true));
        }
    }
    let mut parts: Vec<(f64, Solid, Vec<(V3, u32)>)> = vec![];
    let mut info = vec![];
    for c in &chains {
        let p = |i: usize| s.v[c.path[i] as usize];
        let n = c.path.len();
        let count = if c.closed { n - 1 } else { n };
        let mut list = vec![];
        let mut bend = 0.;
        for i in 0..count {
            let k = i.min(n - 2);
            let way = (p(k + 1) - p(k)).unit();
            let (t, w) = cx.tangent(c.path[i], c.side[k], way);
            let b = if w[0].n.cross(w[1].n).dot(way) > 0. { 1. } else { -1. };
            if bend * b < 0. {
                return Err("That edge turns from an outside to an inside corner".into());
            }
            bend = b;
            list.push(cx.slice(p(i), t, w, b)?);
        }
        info.push((list, bend));
    }
    let round_corner = |x: u32| -> Option<(V3, Vec<Wall>)> {
        let e = ends.get(&x)?;
        if e.len() != 3 || !round || e.iter().any(|(i, _)| info[*i].1 != info[e[0].0].1) {
            return None;
        }
        let mut walls: Vec<Wall> = vec![];
        for (i, end) in e {
            let l = &info[*i].0;
            for w in l[if *end { l.len() - 1 } else { 0 }].w {
                if !walls.iter().any(|q| q.f == w.f) {
                    walls.push(w);
                }
            }
        }
        if walls.len() != 3 || walls.iter().any(|w| !w.surf.is_plane()) {
            return None;
        }
        let b = -info[e[0].0].1 * r;
        let c = solve3([walls[0].n, walls[1].n, walls[2].n], [b, b, b])?;
        Some((s.v[x as usize] + c, walls))
    };
    for (ci, c) in chains.iter().enumerate() {
        let (list, bend) = &info[ci];
        let bend = *bend;
        let flats = cx.flats(list.iter().map(|k| cx.turn(k)).fold(0., f64::max));
        let mut ring: Vec<Vec<V3>> = list.iter().map(|k| cx.ring(k, flats, bend)).collect();
        let mut skin: Vec<Surf> = vec![];
        for i in 0..c.side.len() {
            let (mut a, mut b) = (list[i].clone(), list[(i + 1) % list.len()].clone());
            // where two faces join smoothly, use the walls of this very step
            for k in [&mut a, &mut b] {
                let x = if (k.p - list[i].p).len() < 1e-12 { c.path[i] } else { c.path[i + 1] };
                k.w = c.side[i].map(|f| cx.wall(x, f));
            }
            // one face for as long as the same surface carries on
            let on = |q: &Surf| {
                let mids = [&a, &b].map(|k| if round { k.c + ((k.touch[0] + k.touch[1]) * 0.5 - k.c).unit() * r } else { k.touch[0] });
                let all = [a.touch, b.touch, mids];
                all.iter().flatten().all(|p| q.dist(*p).is_some_and(|d| d.0.abs() < 5e-6))
            };
            let new = cx.skin(&a, &b);
            let old = [skin.last(), skin.first()].into_iter().flatten().find(|q: &&Surf| {
                std::mem::discriminant(*q) == std::mem::discriminant(&new) && (new.is_free() || on(q))
            });
            skin.push(old.copied().unwrap_or(new));
        }
        // points where the ball must really touch the faces
        let mut must = vec![];
        let inner: Vec<&Slice> = if c.closed { list.iter().collect() } else { list[1..list.len() - 1].iter().collect() };
        for k in inner {
            must.extend([0, 1].map(|i| (k.touch[i], k.w[i].f)));
        }
        if must.is_empty() {
            let (a, b) = (&list[0], &list[list.len() - 1]);
            must.extend([0, 1].map(|i| (a.touch[i].lerp(b.touch[i], 0.5), a.w[i].f)));
        }
        if !c.closed {
            for end in [false, true] {
                let i = if end { list.len() - 1 } else { 0 };
                let k = &list[i];
                let x = c.path[if end { c.path.len() - 1 } else { 0 }];
                let d = if end { k.t } else { -k.t };
                if let Some((q, _)) = round_corner(x) {
                    let skew = [k.w[0].n, k.w[1].n].iter().all(|n| n.x.abs().max(n.y.abs()).max(n.z.abs()) > 1. - 1e-12);
                    let by = (q - k.p).dot(d) + if skew { 0. } else { 1e-5 };
                    ring[i].iter_mut().for_each(|p| *p = *p + d * by);
                    continue;
                }
                let n = ends[&x].len();
                let mid = (k.w[0].n + k.w[1].n).unit() * (-0.004 * bend);
                let solid_at = |h: f64| winding(s, k.p + mid + d * h, &[]) > 0.5;
                let through = solid_at(0.004) != (bend > 0.);
                // surfaces that close off the edge here
                let mut stop: Vec<Surf> = vec![];
                for t in &cx.at[x as usize] {
                    let f = s.f[*t as usize];
                    let q = s.s[f as usize];
                    if f != k.w[0].f && f != k.w[1].f && !q.is_free() && !stop.iter().any(|o| o.same(&q)) {
                        stop.push(q);
                    }
                }
                let spare = cx.spare(k);
                if through {
                    let need = |p: &V3| stop.iter().filter_map(|q| reach(*p, d, q)).fold(0f64, f64::max);
                    let mut l = ring[i].iter().map(need).fold(0f64, f64::max).min(4. * r) + spare;
                    if bend > 0. {
                        // do not run on into something beyond the gap
                        if let Some(j) = (1..=8).find(|j| solid_at(l * *j as f64 / 8.)) {
                            l *= (j - 1) as f64 / 8.;
                            l = l.max(0.004);
                        }
                    }
                    ring[i].iter_mut().for_each(|p| *p = *p + d * l);
                } else if n >= 2 {
                    // meet the neighbouring blend half way
                    let (oi, oe) = *ends[&x].iter().find(|e| **e != (ci, end)).unwrap();
                    let o = &info[oi].0[if oe { info[oi].0.len() - 1 } else { 0 }];
                    let od = if oe { o.t } else { -o.t };
                    let cut = (d - od).unit();
                    if d.dot(cut) < 0.05 {
                        return Err("Two of those edges meet too sharply to blend".into());
                    }
                    ring[i].iter_mut().for_each(|p| *p = *p + d * ((k.p - *p).dot(cut) / d.dot(cut) + 1e-5));
                } else if stop.len() == 1 {
                    for p in &mut ring[i] {
                        let l = reach(*p, d, &stop[0]).filter(|l| l.abs() < 4. * r + spare);
                        *p = *p + d * l.unwrap_or(0.);
                    }
                }
            }
            for w in ring.windows(2) {
                if w[0].iter().zip(&w[1]).any(|(a, b)| (*b - *a).dot(list[0].t + list[list.len() - 1].t) <= 0.) && list.len() == 2 {
                    return Err(format!("A size of {r} mm is too large for those edges"));
                }
            }
        }
        parts.push((bend, slab(&ring, c.closed, &skin, flats), must));
    }
    for (x, e) in &ends {
        if let Some((c, w)) = round_corner(*x) {
            let bend = info[e[0].0].1;
            let l = &info[e[0].0].0;
            let m = cx.spare(&l[if e[0].1 { l.len() - 1 } else { 0 }]) * bend;
            parts.push((bend, ball_corner(&cx, s.v[*x as usize], c, &w, m, bend), vec![]));
        }
    }
    // fill inside corners before cutting outside ones
    parts.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut out = s.clone();
    let full = out.volume6();
    for (bend, part, must) in &parts {
        for (p, f) in must {
            let q = [*p; 3];
            let want = s.s[*f as usize];
            let hit = (0..out.t.len()).any(|i| {
                let (lo, hi) = out.tri_box(i);
                let e = v(0.03, 0.03, 0.03);
                let (l, h) = (lo - e, hi + e);
                p.x >= l.x && p.y >= l.y && p.z >= l.z && p.x <= h.x && p.y <= h.y && p.z <= h.z
                    && out.s[out.f[i] as usize].same(&want)
                    && tri_tri(q, out.t[i].map(|x| out.v[x as usize])) < 0.03
            });
            if !hit {
                return Err(format!("A size of {r} mm is too large for that edge"));
            }
        }
        out = combine(&out, part, if *bend > 0. { Op::Cut } else { Op::Fuse })?;
    }
    if out.t.is_empty() || !out.volume6().is_finite() || out.volume6() <= 0.05 * full {
        return Err(format!("A size of {r} mm is too large for those edges"));
    }
    Ok(out)
}

/// The piece outside a ball tucked into a corner of three flat faces.
fn ball_corner(cx: &Ctx, p: V3, c: V3, w: &[Wall], m: f64, bend: f64) -> Solid {
    let r = cx.r;
    let mut s = Solid { s: vec![Surf::Sphere { o: c, r }], ..Default::default() };
    fn add(s: &mut Solid, p: V3) -> u32 {
        s.v.push(snap(p));
        s.v.len() as u32 - 1
    }
    let touch = [0, 1, 2].map(|i| c + w[i].n * (bend * r));
    let mut loop_: Vec<V3> = vec![];
    let mut first = [0usize; 4];
    for i in 0..3 {
        let j = (i + 1) % 3;
        let (a, b) = (touch[i] - c, touch[j] - c);
        let n = cx.flats(a.cross(b).len().atan2(a.dot(b)));
        first[i] = loop_.len();
        // edges draw this arc from either end, so always run it the same way
        let pts = arc(c, touch[i], touch[j], n);
        loop_.extend(&pts[..n]);
    }
    first[3] = loop_.len();
    let n = loop_.len();
    let rim: Vec<u32> = loop_.iter().map(|q| add(&mut s, *q)).collect();
    let mid = (touch[0] + touch[1] + touch[2] - c * 3.).unit();
    let levels = n / 6 + 1;
    let mut last = rim.clone();
    for l in 1..levels {
        let k = l as f64 / levels as f64;
        let row: Vec<u32> = loop_.iter().map(|q| add(&mut s, c + ((*q - c).unit().lerp(mid, k)).unit() * r)).collect();
        for i in 0..n {
            let j = (i + 1) % n;
            s.t.extend([[last[i], last[j], row[j]], [last[i], row[j], row[i]]]);
        }
        last = row;
    }
    let top = add(&mut s, c + mid * r);
    for i in 0..n {
        s.t.push([last[i], last[(i + 1) % n], top]);
    }
    s.f = vec![0; s.t.len()];
    let out = [0, 1, 2].map(|i| add(&mut s, touch[i] + w[i].n * m));
    let tip = p + solve3([w[0].n, w[1].n, w[2].n], [m, m, m]).unwrap_or(ZERO);
    let tip = add(&mut s, tip);
    let edge = [0, 1, 2].map(|i| {
        let (a, b) = (w[i].n, w[(i + 1) % 3].n);
        let d = a.cross(b).unit();
        add(&mut s, p + (a + b) * (m / (1. + a.dot(b)).max(0.05)) + d * (c - p).dot(d))
    });
    let poly = |s: &mut Solid, list: Vec<u32>, hub: usize| {
        let k = s.s.len() as u32;
        let q = |i: u32| s.v[i as usize];
        let h = list[hub];
        let mut sum = ZERO;
        for i in 0..list.len() {
            sum = sum + (q(list[i]) - q(h)).cross(q(list[(i + 1) % list.len()]) - q(h));
        }
        let plane = Surf::plane(sum, q(h));
        for i in 0..list.len() {
            let j = (i + 1) % list.len();
            if i != hub && j != hub {
                s.t.push([h, list[i], list[j]]);
                s.f.push(k);
            }
        }
        s.s.push(plane);
    };
    for i in 0..3 {
        let j = (i + 1) % 3;
        let mut l = vec![out[i], edge[i], out[j], rim[first[i + 1] % n]];
        l.extend((first[i]..first[i + 1]).rev().map(|k| rim[k]));
        poly(&mut s, l, 1);
        poly(&mut s, vec![out[i], edge[(i + 2) % 3], tip, edge[i]], 0);
    }
    outward(s)
}
