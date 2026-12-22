//! The true surfaces behind the triangles.
use crate::math::*;
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Clone, Copy, Debug)]
pub enum Surf {
    /// n·p = d, n pointing out of the solid
    Plane { n: V3, d: f64 },
    Cyl { o: V3, a: V3, r: f64 },
    /// tip at o, opening along a; s and c are sine and cosine of the half angle
    Cone { o: V3, a: V3, s: f64, c: f64 },
    Sphere { o: V3, r: f64 },
    Torus { o: V3, a: V3, big: f64, r: f64 },
    /// no formula, only its triangles
    Free(u64),
}
static NEXT: AtomicU64 = AtomicU64::new(1);
fn close(a: V3, b: V3, e: f64) -> bool {
    (a - b).len() < e
}
impl Surf {
    pub fn free() -> Surf {
        Surf::Free(NEXT.fetch_add(1, Ordering::Relaxed))
    }
    pub fn plane(n: V3, at: V3) -> Surf {
        let n = n.unit();
        Surf::Plane { n, d: n.dot(at) }
    }
    pub fn is_plane(&self) -> bool {
        matches!(self, Surf::Plane { .. })
    }
    pub fn is_free(&self) -> bool {
        matches!(self, Surf::Free(_))
    }
    /// Signed distance and the direction it grows in.
    pub fn dist(&self, p: V3) -> Option<(f64, V3)> {
        let split = |o: V3, a: V3| {
            let q = p - o;
            let h = q.dot(a);
            let r = q - a * h;
            (h, r.len(), r.unit())
        };
        Some(match *self {
            Surf::Plane { n, d } => (n.dot(p) - d, n),
            Surf::Cyl { o, a, r } => {
                let (_, q, e) = split(o, a);
                (q - r, e)
            }
            Surf::Cone { o, a, s, c } => {
                let (h, q, e) = split(o, a);
                (q * c - h * s, e * c - a * s)
            }
            Surf::Sphere { o, r } => ((p - o).len() - r, (p - o).unit()),
            Surf::Torus { o, a, big, r } => {
                let (h, q, e) = split(o, a);
                let w = e * (q - big) + a * h;
                (w.len() - r, w.unit())
            }
            Surf::Free(_) => return None,
        })
    }
    /// Unit normal at p on the same side as `like`.
    pub fn normal(&self, p: V3, like: V3) -> V3 {
        match self.dist(p) {
            Some((_, g)) if g.len() > 0.5 => {
                if g.dot(like) < 0. {
                    -g
                } else {
                    g
                }
            }
            _ => like,
        }
    }
    pub fn moved(&self, x: &Xf) -> Surf {
        let u = |d: V3| x.dir(d);
        match *self {
            Surf::Plane { n, d } => {
                let m = u(n);
                Surf::Plane { n: m, d: m.dot(x.at(n * d)) }
            }
            Surf::Cyl { o, a, r } => Surf::Cyl { o: x.at(o), a: u(a), r: r * x.k },
            Surf::Cone { o, a, s, c } => Surf::Cone { o: x.at(o), a: u(a), s, c },
            Surf::Sphere { o, r } => Surf::Sphere { o: x.at(o), r: r * x.k },
            Surf::Torus { o, a, big, r } => Surf::Torus { o: x.at(o), a: u(a), big: big * x.k, r: r * x.k },
            Surf::Free(_) => *self,
        }
    }
    pub fn same(&self, q: &Surf) -> bool {
        const E: f64 = 1e-5;
        let axis = |o: V3, a: V3, p: V3, b: V3| {
            a.cross(b).len() < 1e-7 && {
                let w = p - o;
                (w - a * w.dot(a)).len() < E
            }
        };
        match (*self, *q) {
            (Surf::Plane { n, d }, Surf::Plane { n: m, d: e }) => close(n, m, 1e-7) && (d - e).abs() < E,
            (Surf::Cyl { o, a, r }, Surf::Cyl { o: p, a: b, r: q }) => (r - q).abs() < E && axis(o, a, p, b),
            (Surf::Cone { o, a, s, .. }, Surf::Cone { o: p, a: b, s: t, .. }) => {
                (s - t).abs() < 1e-7 && close(a, b, 1e-7) && close(o, p, E)
            }
            (Surf::Sphere { o, r }, Surf::Sphere { o: p, r: q }) => close(o, p, E) && (r - q).abs() < E,
            (Surf::Torus { o, a, big, r }, Surf::Torus { o: p, a: b, big: c, r: q }) => {
                close(o, p, E) && a.cross(b).len() < 1e-7 && (big - c).abs() < E && (r - q).abs() < E
            }
            (Surf::Free(a), Surf::Free(b)) => a == b,
            _ => false,
        }
    }
    /// The axis this surface can be spun round, if it has one.
    pub fn axis(&self) -> Option<(V3, V3)> {
        match *self {
            Surf::Cyl { o, a, .. } | Surf::Cone { o, a, .. } | Surf::Torus { o, a, .. } => Some((o, a)),
            _ => None,
        }
    }
    pub fn unchanged_by_spin(&self, o: V3, a: V3) -> bool {
        let on = |p: V3| {
            let w = p - o;
            (w - a * w.dot(a)).len() < 1e-5
        };
        match *self {
            Surf::Plane { n, .. } => n.cross(a).len() < 1e-7,
            Surf::Sphere { o: p, .. } => on(p),
            Surf::Free(_) => false,
            _ => {
                let (p, b) = self.axis().unwrap();
                b.cross(a).len() < 1e-7 && on(p)
            }
        }
    }
}
