//! Reads STEP files: the text format, the shape structure, and trimmed faces.
use crate::arrange::{fill_with, Map};
use crate::make::{angles, steps};
use crate::math::*;
use crate::solid::Solid;
use crate::surf::Surf;
use std::f64::consts::{PI, TAU};

#[derive(Clone, Debug)]
enum Arg {
    Ref(u32),
    Num(f64),
    Word(String),
    List(Vec<Arg>),
    Typed(Vec<Arg>),
    None,
}
type Entity = Vec<(String, Vec<Arg>)>;
struct Reader<'a> {
    b: &'a [u8],
    i: usize,
}
const BAD: &str = "This STEP file is damaged";
impl Reader<'_> {
    fn skip(&mut self) {
        while self.i < self.b.len() {
            if self.b[self.i].is_ascii_whitespace() {
                self.i += 1;
            } else if self.b[self.i..].starts_with(b"/*") {
                self.i += 2;
                while self.i < self.b.len() && !self.b[self.i..].starts_with(b"*/") {
                    self.i += 1;
                }
                self.i += 2;
            } else {
                break;
            }
        }
    }
    fn peek(&mut self) -> u8 {
        self.skip();
        *self.b.get(self.i).unwrap_or(&0)
    }
    fn eat(&mut self, c: u8) -> bool {
        let y = self.peek() == c;
        self.i += y as usize;
        y
    }
    fn name(&mut self) -> String {
        self.skip();
        let s = self.i;
        while self.i < self.b.len() && (self.b[self.i].is_ascii_alphanumeric() || b"_-!".contains(&self.b[self.i])) {
            self.i += 1;
        }
        String::from_utf8_lossy(&self.b[s..self.i]).to_ascii_uppercase()
    }
    fn list(&mut self, depth: usize) -> Result<Vec<Arg>, String> {
        let mut out = vec![];
        if !self.eat(b'(') || depth > 60 {
            return Err(BAD.into());
        }
        if self.eat(b')') {
            return Ok(out);
        }
        loop {
            out.push(self.arg(depth + 1)?);
            if self.eat(b')') {
                return Ok(out);
            }
            if !self.eat(b',') {
                return Err(BAD.into());
            }
        }
    }
    fn arg(&mut self, depth: usize) -> Result<Arg, String> {
        Ok(match self.peek() {
            b'#' => {
                self.i += 1;
                Arg::Ref(self.name().parse().map_err(|_| BAD)?)
            }
            b'(' => Arg::List(self.list(depth)?),
            b'\'' => {
                self.i += 1;
                let s = self.i;
                loop {
                    match self.b.get(self.i) {
                        None => return Err(BAD.into()),
                        Some(b'\'') if self.b.get(self.i + 1) == Some(&b'\'') => self.i += 2,
                        Some(b'\'') => break,
                        _ => self.i += 1,
                    }
                }
                self.i += 1;
                Arg::Word(String::from_utf8_lossy(&self.b[s..self.i - 1]).into())
            }
            b'.' => {
                self.i += 1;
                let n = self.name();
                self.eat(b'.');
                Arg::Word(n)
            }
            b'"' => {
                self.i += 1;
                while self.i < self.b.len() && self.b[self.i] != b'"' {
                    self.i += 1;
                }
                self.i += 1;
                Arg::None
            }
            b'$' | b'*' => {
                self.i += 1;
                Arg::None
            }
            c if c.is_ascii_digit() || c == b'-' || c == b'+' => {
                let s = self.i;
                while self.i < self.b.len() && (self.b[self.i].is_ascii_digit() || b"+-.eE".contains(&self.b[self.i])) {
                    self.i += 1;
                }
                let t = std::str::from_utf8(&self.b[s..self.i]).unwrap_or("");
                Arg::Num(t.parse().map_err(|_| BAD)?)
            }
            c if c.is_ascii_alphabetic() => {
                self.name();
                Arg::Typed(self.list(depth)?)
            }
            _ => return Err(BAD.into()),
        })
    }
}

struct File {
    e: Map<u32, Entity>,
    unit: f64,
    angle: f64,
}
type Res<T> = Result<T, String>;
fn lost<T>(o: Option<T>, what: &str) -> Res<T> {
    o.ok_or_else(|| format!("This STEP file has an incomplete {what}"))
}
impl File {
    fn get(&self, i: u32, ty: &str) -> Option<&[Arg]> {
        self.e.get(&i)?.iter().find(|x| x.0 == ty).map(|x| &x.1[..])
    }
    fn kind(&self, i: u32) -> &str {
        self.e.get(&i).map_or("", |x| &x[0].0)
    }
    fn args(&self, i: u32) -> &[Arg] {
        self.e.get(&i).map_or(&[], |x| &x[0].1)
    }
    fn point(&self, i: u32) -> Res<V3> {
        let n = lost(self.args(i).get(1), "point")?.nums();
        lost((n.len() == 3).then(|| v(n[0], n[1], n[2]) * self.unit), "point")
    }
    fn dir(&self, i: u32) -> Option<V3> {
        let n = self.args(i).get(1)?.nums();
        (n.len() == 3).then(|| v(n[0], n[1], n[2]).unit())
    }
    /// Origin, z and x of a placement.
    fn place(&self, i: u32) -> Res<Frame> {
        let a = self.args(i);
        let o = self.point(lost(a.get(1).and_then(Arg::id), "position")?)?;
        let z = a.get(2).and_then(Arg::id).and_then(|i| self.dir(i)).unwrap_or(v(0., 0., 1.));
        let x = a.get(3).and_then(Arg::id).and_then(|i| self.dir(i)).unwrap_or(z.any_perp());
        let mut x = x - z * z.dot(x);
        if x.len() < 1e-6 {
            x = z.any_perp();
        }
        let x = x.unit();
        Ok(Frame { o, x, y: z.cross(x), z })
    }
}
impl Arg {
    fn id(&self) -> Option<u32> {
        if let Arg::Ref(i) = self {
            Some(*i)
        } else {
            None
        }
    }
    fn num(&self) -> Option<f64> {
        match self {
            Arg::Num(x) => Some(*x),
            Arg::Typed(l) => l.first()?.num(),
            _ => None,
        }
    }
    fn list(&self) -> &[Arg] {
        match self {
            Arg::List(l) => l,
            _ => &[],
        }
    }
    fn nums(&self) -> Vec<f64> {
        self.list().iter().filter_map(Arg::num).collect()
    }
    fn ids(&self) -> Vec<u32> {
        self.list().iter().filter_map(Arg::id).collect()
    }
    fn yes(&self) -> bool {
        matches!(self, Arg::Word(w) if w == "T")
    }
}
#[derive(Clone, Copy, Debug)]
struct Frame {
    o: V3,
    x: V3,
    y: V3,
    z: V3,
}
impl Frame {
    fn at(&self, a: f64, b: f64, c: f64) -> V3 {
        self.o + self.x * a + self.y * b + self.z * c
    }
    fn local(&self, p: V3) -> V3 {
        let q = p - self.o;
        v(q.dot(self.x), q.dot(self.y), q.dot(self.z))
    }
}

#[derive(Clone, Debug)]
struct Spline {
    deg: usize,
    knot: Vec<f64>,
    /// control points times weight, and the weights
    p: Vec<V3>,
    w: Vec<f64>,
}
/// Basis function values that matter at t, and the first control point they use.
fn basis(knot: &[f64], deg: usize, n: usize, t: f64) -> (usize, Vec<f64>) {
    let t = t.clamp(knot[deg], knot[n]);
    let mut s = deg;
    while s + 1 < n && t >= knot[s + 1] {
        s += 1;
    }
    let mut b = vec![1.];
    for d in 1..=deg {
        let mut c = vec![0.; d + 1];
        for j in 0..d {
            let (lo, hi) = (knot[s + 1 + j - d], knot[s + 1 + j]);
            let k = if hi > lo { b[j] / (hi - lo) } else { 0. };
            c[j] += k * (hi - t);
            c[j + 1] += k * (t - lo);
        }
        b = c;
    }
    (s - deg, b)
}
fn knots(m: &[f64], k: &[f64]) -> Vec<f64> {
    m.iter().zip(k).flat_map(|(m, k)| vec![*k; (*m as usize).min(64)]).collect()
}
impl Spline {
    fn at(&self, t: f64) -> V3 {
        let (i, b) = basis(&self.knot, self.deg, self.p.len(), t);
        let mut s = ZERO;
        let mut w = 0.;
        for (j, b) in b.iter().enumerate() {
            s = s + self.p[i + j] * *b;
            w += self.w[i + j] * b;
        }
        s * (1. / w)
    }
    fn range(&self) -> (f64, f64) {
        (self.knot[self.deg], self.knot[self.p.len()])
    }
}
#[derive(Clone, Debug)]
enum Curve {
    Line { o: V3, d: V3 },
    /// an ellipse with half axes a and b; a circle when they are equal
    Round { f: Frame, a: f64, b: f64 },
    Spline(Spline),
    Poly(Vec<V3>),
}
impl Curve {
    fn at(&self, t: f64) -> V3 {
        match self {
            Curve::Line { o, d } => *o + *d * t,
            Curve::Round { f, a, b } => f.at(a * t.cos(), b * t.sin(), 0.),
            Curve::Spline(s) => s.at(t),
            Curve::Poly(p) => {
                let i = (t.max(0.) as usize).min(p.len() - 2);
                p[i].lerp(p[i + 1], t - i as f64)
            }
        }
    }
    fn range(&self) -> (f64, f64) {
        match self {
            Curve::Line { .. } => (-LIMIT, LIMIT),
            Curve::Round { .. } => (0., TAU),
            Curve::Spline(s) => s.range(),
            Curve::Poly(p) => (0., p.len() as f64 - 1.),
        }
    }
    fn find(&self, q: V3) -> f64 {
        match self {
            Curve::Line { o, d } => (q - *o).dot(*d) / d.dot(*d),
            Curve::Round { f, a, b } => {
                let l = f.local(q);
                (l.y / b).atan2(l.x / a)
            }
            _ => {
                let (lo, hi) = self.range();
                let n = match self {
                    Curve::Spline(s) => 12 * s.p.len(),
                    Curve::Poly(p) => 4 * p.len(),
                    _ => 64,
                };
                let far = |t: f64| (self.at(t) - q).len();
                let step = (hi - lo) / n as f64;
                let best = (0..=n).map(|i| lo + step * i as f64).min_by(|a, b| far(*a).total_cmp(&far(*b))).unwrap();
                let (mut a, mut b) = ((best - step).max(lo), (best + step).min(hi));
                for _ in 0..60 {
                    let (x, y) = (a + (b - a) / 3., b - (b - a) / 3.);
                    if far(x) < far(y) {
                        b = y;
                    } else {
                        a = x;
                    }
                }
                let t = (a + b) / 2.;
                if far(best) <= far(t) {
                    best
                } else {
                    t
                }
            }
        }
    }
    /// Points from p to q along the curve; `up` follows its own direction.
    fn trace(&self, p: V3, q: V3, up: bool) -> Vec<V3> {
        let whole = (p - q).len() < 1e-6;
        let mut out = vec![p];
        match self {
            Curve::Line { .. } => {}
            Curve::Round { a, b, .. } => {
                let (s, mut e) = (self.find(p), self.find(q));
                let least = if whole { 1e-3 } else { 1e-9 };
                if up {
                    while e <= s + least {
                        e += TAU;
                    }
                } else {
                    while e >= s - least {
                        e -= TAU;
                    }
                }
                let l = angles(s, e - s, steps(a.max(*b)));
                out.extend(l[1..l.len() - 1].iter().map(|t| self.at(*t)));
            }
            Curve::Spline(_) | Curve::Poly(_) => {
                let (lo, hi) = self.range();
                let (mut s, mut e) = (self.find(p), self.find(q));
                if whole {
                    (s, e) = if up { (lo, hi) } else { (hi, lo) };
                } else if (up && e <= s) || (!up && e >= s) {
                    // the piece runs over the joint of a closed curve
                    let l = hi - lo;
                    let two = if up { [(s, hi), (lo, e)] } else { [(s, lo), (hi, e)] };
                    for (i, (a, b)) in two.iter().enumerate() {
                        if (a - b).abs() > 1e-9 * l {
                            self.split(*a, *b, &mut out);
                            if i == 0 {
                                out.push(self.at(*b));
                            }
                        }
                    }
                    out.push(q);
                    return out;
                }
                self.split(s, e, &mut out);
            }
        }
        out.push(q);
        out
    }
    fn split(&self, s: f64, e: f64, out: &mut Vec<V3>) {
        if let Curve::Poly(p) = self {
            let mut k: Vec<usize> = (0..p.len()).filter(|i| (*i as f64 - s) * (*i as f64 - e) < -1e-9).collect();
            if e < s {
                k.reverse();
            }
            out.extend(k.iter().map(|i| p[*i]));
            return;
        }
        // cut at the knots, then halve until close to the curve
        let mut cut = vec![s, e];
        if let Curve::Spline(c) = self {
            cut.extend(c.knot.iter().copied().filter(|k| (k - s) * (k - e) < 0.));
        }
        cut.sort_by(f64::total_cmp);
        cut.dedup_by(|a, b| (*a - *b).abs() < 1e-9 * (e - s).abs());
        if e < s {
            cut.reverse();
        }
        for (i, w) in cut.windows(2).enumerate() {
            if i > 0 {
                out.push(self.at(w[0]));
            }
            self.halve(w[0], w[1], self.at(w[0]), self.at(w[1]), 0, out);
        }
    }
    fn halve(&self, s: f64, e: f64, a: V3, b: V3, depth: u32, out: &mut Vec<V3>) {
        let m = self.at((s + e) / 2.);
        let off = [0.25, 0.5, 0.75].iter().map(|k| (self.at(s + (e - s) * k) - a.lerp(b, *k)).len()).fold(0f64, f64::max);
        if depth < 9 && (off > 0.01 || (depth == 0 && off > 1e-5)) && (b - a).len() > 1e-3 {
            self.halve(s, (s + e) / 2., a, m, depth + 1, out);
            out.push(m);
            self.halve((s + e) / 2., e, m, b, depth + 1, out);
        }
    }
}

#[derive(Clone, Debug)]
enum Sheet {
    Plane(Frame),
    Cyl(Frame, f64),
    Cone(Frame, f64, f64),
    Sphere(Frame, f64),
    Torus(Frame, f64, f64),
    Spline { du: usize, dv: usize, ku: Vec<f64>, kv: Vec<f64>, p: Vec<Vec<V3>>, w: Vec<Vec<f64>> },
    Pulled(Curve, V3),
    Spun(Curve, V3, V3),
    /// another sheet moved along its normals
    Off(Box<Sheet>, f64),
}
impl Sheet {
    fn at(&self, u: f64, t: f64) -> V3 {
        match self {
            Sheet::Plane(f) => f.at(u, t, 0.),
            Sheet::Cyl(f, r) => f.at(r * u.cos(), r * u.sin(), t),
            Sheet::Cone(f, r, k) => f.at((r + t * k) * u.cos(), (r + t * k) * u.sin(), t),
            Sheet::Sphere(f, r) => f.at(r * t.cos() * u.cos(), r * t.cos() * u.sin(), r * t.sin()),
            Sheet::Torus(f, b, r) => {
                let q = b + r * t.cos();
                f.at(q * u.cos(), q * u.sin(), r * t.sin())
            }
            Sheet::Spline { du, dv, ku, kv, p, w } => {
                let (i, a) = basis(ku, *du, p.len(), u);
                let (j, b) = basis(kv, *dv, p[0].len(), t);
                let mut s = ZERO;
                let mut z = 0.;
                for (x, a) in a.iter().enumerate() {
                    for (y, b) in b.iter().enumerate() {
                        s = s + p[i + x][j + y] * (a * b);
                        z += w[i + x][j + y] * a * b;
                    }
                }
                s * (1. / z)
            }
            Sheet::Pulled(c, d) => c.at(u) + *d * t,
            Sheet::Spun(c, o, a) => Xf::turned(u.to_degrees(), *a, *o).at(c.at(t)),
            Sheet::Off(s, by) => {
                let (a, b, c, d) = s.window();
                let (hu, hv) = ((b - a) * 1e-5, (d - c) * 1e-5);
                // step inwards from the borders, where one side has no sheet
                let (x, y) = (u.clamp(a + hu, b - hu), t.clamp(c + hv, d - hv));
                let n = (s.at(x + hu, y) - s.at(x - hu, y)).cross(s.at(x, y + hv) - s.at(x, y - hv));
                s.at(u, t) + n.unit() * *by
            }
        }
    }
    /// Length of one full turn in u and v, where the sheet closes on itself.
    fn wraps(&self) -> [Option<f64>; 2] {
        let shut = |c: &Curve| {
            let (a, b) = c.range();
            let line = matches!(c, Curve::Line { .. });
            (!line && (c.at(a) - c.at(b)).len() < 1e-5).then_some(b - a)
        };
        match self {
            Sheet::Plane(_) => [None, None],
            Sheet::Cyl(..) | Sheet::Cone(..) | Sheet::Sphere(..) => [Some(TAU), None],
            Sheet::Torus(..) => [Some(TAU), Some(TAU)],
            Sheet::Pulled(c, _) => [shut(c), None],
            Sheet::Spun(c, ..) => [Some(TAU), shut(c)],
            Sheet::Off(s, _) => s.wraps(),
            Sheet::Spline { .. } => {
                let (a, b, c, d) = self.window();
                let same = |f: &dyn Fn(f64) -> (V3, V3)| {
                    (0..=8).all(|i| {
                        let (p, q) = f(i as f64 / 8.);
                        (p - q).len() < 1e-4
                    })
                };
                let u = same(&|k| (self.at(a, c + (d - c) * k), self.at(b, c + (d - c) * k)));
                let w = same(&|k| (self.at(a + (b - a) * k, c), self.at(a + (b - a) * k, d)));
                [u.then_some(b - a), w.then_some(d - c)]
            }
        }
    }
    fn window(&self) -> (f64, f64, f64, f64) {
        match self {
            Sheet::Spline { du, dv, ku, kv, p, .. } => (ku[*du], ku[p.len()], kv[*dv], kv[p[0].len()]),
            Sheet::Spun(c, ..) => {
                let (a, b) = c.range();
                (0., TAU, a, b)
            }
            Sheet::Pulled(c, _) => {
                let (a, b) = c.range();
                (a, b, -LIMIT, LIMIT)
            }
            Sheet::Sphere(..) => (0., TAU, -PI / 2., PI / 2.),
            Sheet::Off(s, _) => s.window(),
            _ => (0., TAU, 0., TAU),
        }
    }
    fn find(&self, q: V3, grid: &[(f64, f64, V3)]) -> (f64, f64) {
        match self {
            Sheet::Plane(f) => {
                let l = f.local(q);
                (l.x, l.y)
            }
            Sheet::Cyl(f, _) | Sheet::Cone(f, ..) => {
                let l = f.local(q);
                (l.y.atan2(l.x), l.z)
            }
            Sheet::Sphere(f, _) => {
                let l = f.local(q);
                (l.y.atan2(l.x), l.z.atan2(l.x.hypot(l.y)))
            }
            Sheet::Torus(f, b, _) => {
                let l = f.local(q);
                (l.y.atan2(l.x), l.z.atan2(l.x.hypot(l.y) - b))
            }
            Sheet::Pulled(c, d) => {
                // look along the pull direction
                let k = d.unit();
                let flat = |p: V3| p - k * p.dot(k);
                let (lo, hi) = c.range();
                let n = 200;
                let far = |t: f64| (flat(c.at(t)) - flat(q)).len();
                let h = (hi - lo) / n as f64;
                let best = (0..=n).map(|i| lo + h * i as f64).min_by(|a, b| far(*a).total_cmp(&far(*b))).unwrap();
                let (mut a, mut b) = ((best - h).max(lo), (best + h).min(hi));
                for _ in 0..60 {
                    let (x, y) = (a + (b - a) / 3., b - (b - a) / 3.);
                    if far(x) < far(y) {
                        b = y;
                    } else {
                        a = x;
                    }
                }
                let t = (a + b) / 2.;
                (t, (q - c.at(t)).dot(*d) / d.dot(*d))
            }
            _ => {
                let near = |g: &&(f64, f64, V3)| (g.2 - q).dot(g.2 - q);
                let g = grid.iter().min_by(|a, b| near(a).total_cmp(&near(b))).unwrap();
                let (a, b, c, d) = self.window();
                let (mut u, mut w) = (g.0, g.1);
                let (hu, hv) = ((b - a) * 1e-5, (d - c) * 1e-5);
                for _ in 0..25 {
                    let e = q - self.at(u, w);
                    let side = |x: f64, h: f64, hi: f64| if x + h > hi { -h } else { h };
                    let (su, sv) = (side(u, hu, b), side(w, hv, d));
                    let pu = (self.at(u + su, w) - self.at(u, w)) * (1. / su);
                    let pv = (self.at(u, w + sv) - self.at(u, w)) * (1. / sv);
                    let (aa, bb, ab) = (pu.dot(pu), pv.dot(pv), pu.dot(pv));
                    let det = aa * bb - ab * ab;
                    if det.abs() < 1e-14 * aa * bb || det == 0. {
                        break;
                    }
                    let (x, y) = (e.dot(pu), e.dot(pv));
                    let (du, dw) = ((x * bb - y * ab) / det, (y * aa - x * ab) / det);
                    let (nu, nw) = ((u + du).clamp(a, b), (w + dw).clamp(c, d));
                    let still = (nu - u).abs() < 1e-12 * (b - a) && (nw - w).abs() < 1e-12 * (d - c);
                    u = nu;
                    w = nw;
                    if still {
                        break;
                    }
                }
                (u, w)
            }
        }
    }
    /// Names the plain surface behind a pulled or spun curve. The flag tells
    /// whether the plain form faces the other way.
    fn plain(self) -> (Sheet, bool) {
        if let Sheet::Off(s, by) = self {
            let (base, back) = s.clone().plain();
            let k = if back { -by } else { by };
            let new = match base {
                Sheet::Plane(f) => Sheet::Plane(Frame { o: f.o + f.z * k, ..f }),
                Sheet::Cyl(f, r) if r + k > 0. => Sheet::Cyl(f, r + k),
                Sheet::Sphere(f, r) if r + k > 0. => Sheet::Sphere(f, r + k),
                Sheet::Torus(f, b, r) if r + k > 0. => Sheet::Torus(f, b, r + k),
                Sheet::Cone(f, r, t) => Sheet::Cone(f, r + k * t.hypot(1.), t),
                _ => return (Sheet::Off(s, by), false),
            };
            return (new, back);
        }
        let square = |o: V3, z: V3, x: V3| {
            let x = (x - z * z.dot(x)).unit();
            Frame { o, x, y: z.cross(x), z }
        };
        let new = match &self {
            Sheet::Pulled(Curve::Line { o, d }, w) if d.cross(*w).len() > 1e-6 => Some(Sheet::Plane(square(*o, d.cross(*w).unit(), *d))),
            Sheet::Pulled(Curve::Round { f, a, b }, w) if (a - b).abs() < 1e-9 && f.z.cross(*w).len() < 1e-9 => Some(Sheet::Cyl(*f, *a)),
            Sheet::Spun(c, o, z) => {
                let foot = |p: V3| *o + *z * (p - *o).dot(*z);
                match c {
                    Curve::Line { o: p, d } => {
                        let (h, out) = (foot(*p), *p - foot(*p));
                        let (up, slope) = (d.dot(*z), *d - *z * d.dot(*z));
                        if slope.len() < 1e-9 && out.len() > 1e-6 {
                            Some(Sheet::Cyl(square(h, *z, out), out.len()))
                        } else if up.abs() < 1e-9 {
                            Some(Sheet::Plane(square(h, *z, *d)))
                        } else if out.len() < 1e-7 || out.unit().cross(slope.unit()).len() < 1e-7 {
                            // measure the cone where it is wide enough to tell
                            let q = [1., -1.].map(|k| *p + *d * k);
                            let q = if (q[0] - foot(q[0])).len() > (q[1] - foot(q[1])).len() { q[0] } else { q[1] };
                            let (r, k) = (q - foot(q), slope.len() / up.abs());
                            let up = if slope.dot(r) * up > 0. { 1. } else { -1. };
                            Some(Sheet::Cone(square(foot(q), *z, r), r.len(), k * up))
                        } else {
                            None
                        }
                    }
                    Curve::Round { f, a, b } if (a - b).abs() < 1e-9 && f.z.dot(*z).abs() < 1e-9 && (f.o - *o).dot(f.z).abs() < 1e-6 => {
                        let h = foot(f.o);
                        let big = (f.o - h).len();
                        if big < 1e-6 {
                            Some(Sheet::Sphere(square(h, *z, f.z), *a))
                        } else {
                            Some(Sheet::Torus(square(h, *z, f.o - h), big, *a))
                        }
                    }
                    _ => None,
                }
            }
            _ => None,
        };
        let Some(new) = new else { return (self, false) };
        let (a, _, c, d) = self.window();
        let (u, w) = (a + 0.3, if d - c > 100. { 1. } else { c + (d - c) * 0.37 });
        let e = 1e-4;
        let n = (self.at(u + e, w) - self.at(u - e, w)).cross(self.at(u, w + e) - self.at(u, w - e));
        let g = new.surf().dist(self.at(u, w)).map_or(ZERO, |g| g.1);
        (new, g.dot(n) < 0.)
    }
    fn surf(&self) -> Surf {
        match *self {
            Sheet::Plane(ref f) => Surf::plane(f.z, f.o),
            Sheet::Cyl(ref f, r) => Surf::Cyl { o: f.o, a: f.z, r },
            Sheet::Cone(ref f, r, k) => {
                let up = if k > 0. { 1. } else { -1. };
                let l = k.hypot(1.);
                Surf::Cone { o: f.o - f.z * (r / k), a: f.z * up, s: k.abs() / l, c: 1. / l }
            }
            Sheet::Sphere(ref f, r) => Surf::Sphere { o: f.o, r },
            Sheet::Torus(ref f, big, r) => Surf::Torus { o: f.o, a: f.z, big, r },
            _ => Surf::free(),
        }
    }
}

impl File {
    fn curve(&self, i: u32) -> Res<Curve> {
        let a = self.args(i);
        let id = |k: usize| lost(a.get(k).and_then(Arg::id), "curve");
        let num = |k: usize| lost(a.get(k).and_then(Arg::num), "curve");
        match self.kind(i) {
            "LINE" => {
                let d = self.args(id(2)?);
                let d = lost(d.get(1).and_then(Arg::id).and_then(|i| self.dir(i)), "line")?;
                Ok(Curve::Line { o: self.point(id(1)?)?, d })
            }
            "CIRCLE" => Ok(Curve::Round { f: self.place(id(1)?)?, a: num(2)? * self.unit, b: num(2)? * self.unit }),
            "ELLIPSE" => Ok(Curve::Round { f: self.place(id(1)?)?, a: num(2)? * self.unit, b: num(3)? * self.unit }),
            "SURFACE_CURVE" | "SEAM_CURVE" | "INTERSECTION_CURVE" | "TRIMMED_CURVE" => self.curve(id(1)?),
            "POLYLINE" => {
                let p: Res<Vec<V3>> = lost(a.get(1), "curve")?.ids().iter().map(|i| self.point(*i)).collect();
                let p = p?;
                lost((p.len() > 1).then_some(Curve::Poly(p)), "curve")
            }
            _ => {
                let parts = lost(self.e.get(&i), "curve")?;
                let find = |n: &str| parts.iter().find(|p| p.0 == n).map(|p| &p.1);
                // the one-line form carries everything, the long form splits it up
                let (deg, pts, m, k) = if let (Some(b), Some(c)) = (find("B_SPLINE_CURVE"), find("B_SPLINE_CURVE_WITH_KNOTS")) {
                    (b.first(), b.get(1), c.first(), c.get(1))
                } else if parts[0].0 == "B_SPLINE_CURVE_WITH_KNOTS" {
                    (a.get(1), a.get(2), a.get(6), a.get(7))
                } else {
                    return Err(format!("This STEP file uses a curve type that is not supported yet ({})", parts[0].0));
                };
                let deg = lost(deg.and_then(Arg::num), "curve")? as usize;
                let p: Res<Vec<V3>> = lost(pts, "curve")?.ids().iter().map(|i| self.point(*i)).collect();
                let p = p?;
                let knot = knots(&lost(m, "curve")?.nums(), &lost(k, "curve")?.nums());
                let w = find("RATIONAL_B_SPLINE_CURVE").and_then(|r| r.first()).map_or(vec![1.; p.len()], |r| r.nums());
                if deg < 1 || p.len() <= deg || knot.len() != p.len() + deg + 1 || w.len() != p.len() {
                    return lost(None, "curve");
                }
                let p = p.iter().zip(&w).map(|(p, w)| *p * *w).collect();
                Ok(Curve::Spline(Spline { deg, knot, p, w }))
            }
        }
    }
    fn sheet(&self, i: u32) -> Res<Sheet> {
        let a = self.args(i);
        let id = |k: usize| lost(a.get(k).and_then(Arg::id), "surface");
        let num = |k: usize| lost(a.get(k).and_then(Arg::num), "surface");
        let u = self.unit;
        Ok(match self.kind(i) {
            "PLANE" => Sheet::Plane(self.place(id(1)?)?),
            "CYLINDRICAL_SURFACE" => Sheet::Cyl(self.place(id(1)?)?, num(2)? * u),
            "CONICAL_SURFACE" => {
                let k = (num(3)? * self.angle).tan();
                let f = self.place(id(1)?)?;
                if k.abs() < 1e-9 {
                    Sheet::Cyl(f, num(2)? * u)
                } else {
                    Sheet::Cone(f, num(2)? * u, k)
                }
            }
            "SPHERICAL_SURFACE" => Sheet::Sphere(self.place(id(1)?)?, num(2)? * u),
            "TOROIDAL_SURFACE" | "DEGENERATE_TOROIDAL_SURFACE" => Sheet::Torus(self.place(id(1)?)?, num(2)? * u, num(3)? * u),
            "SURFACE_OF_LINEAR_EXTRUSION" => {
                let d = self.args(id(2)?);
                Sheet::Pulled(self.curve(id(1)?)?, lost(d.get(1).and_then(Arg::id).and_then(|i| self.dir(i)), "surface")?)
            }
            "SURFACE_OF_REVOLUTION" => {
                let f = self.place(id(2)?)?;
                Sheet::Spun(self.curve(id(1)?)?, f.o, f.z)
            }
            "OFFSET_SURFACE" => {
                Sheet::Off(Box::new(self.sheet(id(1)?)?), num(2)? * u)
            }
            _ => {
                let parts = lost(self.e.get(&i), "surface")?;
                let find = |n: &str| parts.iter().find(|p| p.0 == n).map(|p| &p.1);
                let (b, o, k, ko) = if let (Some(b), Some(k)) = (find("B_SPLINE_SURFACE"), find("B_SPLINE_SURFACE_WITH_KNOTS")) {
                    (b, 0, k, 0)
                } else if parts[0].0 == "B_SPLINE_SURFACE_WITH_KNOTS" {
                    (&parts[0].1, 1, &parts[0].1, 8)
                } else {
                    return Err(format!("This STEP file uses a surface type that is not supported yet ({})", parts[0].0));
                };
                let deg = |j: usize| lost(b.get(o + j).and_then(Arg::num), "surface").map(|x| x as usize);
                let (du, dv) = (deg(0)?, deg(1)?);
                let mut p = vec![];
                for r in lost(b.get(o + 2), "surface")?.list() {
                    let r: Res<Vec<V3>> = r.ids().iter().map(|i| self.point(*i)).collect();
                    p.push(r?);
                }
                let l = |j: usize| k.get(ko + j).map(Arg::nums).unwrap_or_default();
                let (ku, kv) = (knots(&l(0), &l(2)), knots(&l(1), &l(3)));
                let w: Vec<Vec<f64>> = find("RATIONAL_B_SPLINE_SURFACE")
                    .and_then(|r| r.first())
                    .map_or(p.iter().map(|r| vec![1.; r.len()]).collect(), |r| r.list().iter().map(Arg::nums).collect());
                let m = p.first().map_or(0, |r: &Vec<V3>| r.len());
                if p.len() <= du || m <= dv || ku.len() != p.len() + du + 1 || kv.len() != m + dv + 1
                    || p.iter().any(|r| r.len() != m) || w.len() != p.len() || w.iter().any(|r| r.len() != m)
                {
                    return lost(None, "surface");
                }
                for (r, w) in p.iter_mut().zip(&w) {
                    for (p, w) in r.iter_mut().zip(w) {
                        *p = *p * *w;
                    }
                }
                Sheet::Spline { du, dv, ku, kv, p, w }
            }
        })
    }
}

/// Points of an outline in sheet coordinates, with their mesh numbers.
type Ring = Vec<([f64; 2], u32)>;
/// Starts an outline that runs once round the sheet at its i-th point.
fn turned(o: &Ring, i: usize) -> Ring {
    let n = o.len() - 1;
    let step = [o[n].0[0] - o[0].0[0], o[n].0[1] - o[0].0[1]];
    (i..=i + n)
        .map(|j| {
            let (q, x) = o[j % n];
            let c = (j / n) as f64;
            ([q[0] + step[0] * c, q[1] + step[1] * c], x)
        })
        .collect()
}
fn cross(a: [f64; 2], b: [f64; 2], c: [f64; 2], d: [f64; 2]) -> bool {
    let t = |p: [f64; 2], q: [f64; 2], r: [f64; 2]| (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    t(a, b, c) * t(a, b, d) <= 0. && t(c, d, a) * t(c, d, b) <= 0.
}
fn holds(r: &[[f64; 2]], p: [f64; 2]) -> bool {
    let mut c = false;
    for i in 0..r.len() {
        let (a, b) = (r[i], r[(i + 1) % r.len()]);
        if (a[1] > p[1]) != (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0] {
            c = !c;
        }
    }
    c
}

#[derive(Default)]
struct Mesh {
    p: Vec<V3>,
    vert: Map<u32, u32>,
    edge: Map<u32, Vec<u32>>,
    t: Vec<([u32; 3], u32)>,
    s: Vec<Surf>,
}
impl Mesh {
    fn add(&mut self, p: V3) -> u32 {
        self.p.push(snap(p));
        self.p.len() as u32 - 1
    }
    fn vertex(&mut self, f: &File, i: u32) -> Res<u32> {
        if let Some(x) = self.vert.get(&i) {
            return Ok(*x);
        }
        let p = f.point(lost(f.args(i).get(1).and_then(Arg::id), "corner")?)?;
        let x = self.add(p);
        self.vert.insert(i, x);
        Ok(x)
    }
    fn trace(&mut self, f: &File, i: u32) -> Res<Vec<u32>> {
        if let Some(l) = self.edge.get(&i) {
            return Ok(l.clone());
        }
        let a = f.args(i);
        let id = |k: usize| lost(a.get(k).and_then(Arg::id), "edge");
        let (x, y) = (self.vertex(f, id(1)?)?, self.vertex(f, id(2)?)?);
        let c = f.curve(id(3)?)?;
        let pts = c.trace(self.p[x as usize], self.p[y as usize], a.get(4).map_or(true, Arg::yes));
        let mut l = vec![x];
        for p in &pts[1..pts.len() - 1] {
            let q = snap(*p);
            if (q - self.p[l[l.len() - 1] as usize]).len() > 1e-5 && (q - self.p[y as usize]).len() > 1e-5 {
                l.push(self.add(q));
            }
        }
        l.push(y);
        self.edge.insert(i, l.clone());
        Ok(l)
    }
    fn face(&mut self, f: &File, i: u32, flip: bool) -> Res<()> {
        let a = f.args(i);
        if f.kind(i) == "ORIENTED_FACE" {
            let k = lost(a.get(3).and_then(Arg::id), "face")?;
            return self.face(f, k, flip != !a.get(4).map_or(true, Arg::yes));
        }
        let (sheet, back) = f.sheet(lost(a.get(2).and_then(Arg::id), "face")?)?.plain();
        let sense = a.get(3).map_or(true, Arg::yes) != back;
        let mut loops: Vec<Vec<u32>> = vec![];
        for b in lost(a.get(1), "face")?.ids() {
            let b = f.args(b);
            let l = lost(b.get(1).and_then(Arg::id), "face outline")?;
            if f.kind(l) != "EDGE_LOOP" {
                continue;
            }
            let mut pts: Vec<u32> = vec![];
            for e in lost(f.args(l).get(1), "face outline")?.ids() {
                let e = f.args(e);
                let mut p = self.trace(f, lost(e.get(3).and_then(Arg::id), "edge")?)?;
                if !e.get(4).map_or(true, Arg::yes) {
                    p.reverse();
                }
                pts.extend(&p[..p.len() - 1]);
            }
            if !b.get(2).map_or(true, Arg::yes) {
                pts.reverse();
            }
            // drop seams that go out and straight back
            loop {
                let n = pts.len();
                let Some(k) = (0..n).find(|k| n > 2 && pts[*k] == pts[(k + 2) % n]) else { break };
                let (x, y) = ((k + 1) % n, (k + 2) % n);
                pts.remove(x.max(y));
                pts.remove(x.min(y));
            }
            if pts.len() > 2 {
                loops.push(pts);
            }
        }
        // from here on, outlines run anticlockwise in the sheet's own terms
        if !sense {
            loops.iter_mut().for_each(|l| l.reverse());
        }
        let from = self.t.len();
        self.patch(&sheet, loops)?;
        if sense == flip {
            self.t[from..].iter_mut().for_each(|t| t.0.swap(1, 2));
        }
        let mut q = sheet.surf();
        if let Surf::Plane { n, d } = q {
            if sense == flip {
                q = Surf::Plane { n: -n, d: -d };
            }
        }
        self.s.push(q);
        Ok(())
    }
    fn patch(&mut self, sheet: &Sheet, loops: Vec<Vec<u32>>) -> Res<()> {
        let tag = self.s.len() as u32;
        let oops = || "This STEP file has a face that could not be filled in".to_string();
        let wrap = sheet.wraps();
        let win = sheet.window();
        let grid: Vec<(f64, f64, V3)> = if matches!(sheet, Sheet::Spline { .. } | Sheet::Spun(..) | Sheet::Off(..)) {
            let (a, b, c, d) = win;
            let n = 40;
            (0..=n * n + 2 * n)
                .map(|k| (a + (b - a) * (k / (n + 1)) as f64 / n as f64, c + (d - c) * (k % (n + 1)) as f64 / n as f64))
                .map(|(u, w)| (u, w, sheet.at(u, w)))
                .collect()
        } else {
            vec![]
        };
        // a point where the sheet shrinks to nothing has no single u
        let pole = |u: f64, w: f64| -> bool {
            wrap[0].is_some_and(|t| {
                !matches!(sheet, Sheet::Cyl(..) | Sheet::Torus(..)) && (sheet.at(u, w) - sheet.at(u + t * 0.37, w)).len() < 1e-4
            })
        };
        let mut flat: Vec<Ring> = vec![];
        let mut open: [Vec<(Ring, f64)>; 2] = Default::default();
        for l in &loops {
            let raw: Vec<(f64, f64)> = l.iter().map(|x| sheet.find(self.p[*x as usize], &grid)).collect();
            let start = raw.iter().position(|q| !pole(q.0, q.1)).ok_or_else(oops)?;
            let mut ring: Ring = vec![];
            let mut at = [raw[start].0, raw[start].1];
            for k in 0..=l.len() {
                let i = (start + k) % l.len();
                let (mut u, mut w) = raw[i];
                let tip = pole(u, w);
                if tip {
                    u = at[0];
                }
                for (x, t, prev) in [(&mut u, wrap[0], at[0]), (&mut w, wrap[1], at[1])] {
                    if let Some(t) = t {
                        *x += ((prev - *x) / t).round() * t;
                    }
                }
                if !tip && ring.last().is_some_and(|r| pole(r.0[0], r.0[1])) {
                    // leave the tip straight below the next point
                    let r = ring[ring.len() - 1];
                    if (u - r.0[0]).abs() > 1e-9 {
                        ring.push(([u, r.0[1]], r.1));
                    }
                }
                ring.push(([u, w], l[i]));
                at = [u, w];
            }
            let end = ring.pop().unwrap().0;
            let gone = [end[0] - ring[0].0[0], end[1] - ring[0].0[1]];
            let k = (0..2).find(|k| wrap[*k].is_some_and(|t| gone[*k].abs() > t / 2.));
            match k {
                Some(k) => {
                    ring.push((end, ring[0].1));
                    open[k].push((ring, gone[k]));
                }
                None => flat.push(ring),
            }
        }
        // step sizes that keep the mesh close to the sheet
        let (su, sv) = match sheet {
            Sheet::Plane(_) => (1., 1.),
            Sheet::Cyl(_, r) => (TAU / steps(*r) as f64, r * 1.5),
            Sheet::Cone(f, r, k) => {
                let big = self.reach(&loops, f, *r);
                (TAU / steps(big) as f64, (big / k.hypot(1.)).max(0.1))
            }
            Sheet::Sphere(_, r) => (TAU / steps(*r) as f64, TAU / steps(*r) as f64),
            Sheet::Torus(_, b, r) => (TAU / steps(b + r) as f64, TAU / steps(*r) as f64),
            _ => {
                let (a, b, c, d) = win;
                let bow = |f: &dyn Fn(f64) -> V3, lo: f64, hi: f64| {
                    let mut n = 1;
                    while n < 128 {
                        let h = (hi - lo) / n as f64;
                        let ok = (0..n).all(|i| {
                            let s = lo + h * i as f64;
                            (f(s + h / 2.) - f(s).lerp(f(s + h), 0.5)).len() < 0.01
                                && (f(s + h / 4.) - f(s).lerp(f(s + h), 0.25)).len() < 0.01
                        });
                        if ok {
                            break;
                        }
                        n *= 2;
                    }
                    (hi - lo) / n as f64
                };
                let mut u = f64::MAX;
                let mut w = f64::MAX;
                let tall = if let Sheet::Pulled(..) = sheet { (0., 1.) } else { (c, d) };
                for k in 0..=6 {
                    let k = k as f64 / 6.;
                    u = u.min(bow(&|x| sheet.at(x, tall.0 + (tall.1 - tall.0) * k), a, b));
                    if !matches!(sheet, Sheet::Pulled(..)) {
                        w = w.min(bow(&|x| sheet.at(a + (b - a) * k, x), c, d));
                    }
                }
                // a twisted sheet is straight both ways but bent across
                let twisted = !matches!(sheet, Sheet::Pulled(..));
                while twisted && w > (d - c) / 64. {
                    let bent = (0..5).any(|i| {
                        let (x, y) = (a + (b - a - u).max(0.) * i as f64 / 4., c + (d - c - w).max(0.) * i as f64 / 4.);
                        let (p, q) = (sheet.at(x, y), sheet.at(x + u, y + w));
                        (sheet.at(x + u / 2., y + w / 2.) - p.lerp(q, 0.5)).len() > 0.012
                    });
                    if !bent {
                        break;
                    }
                    w /= 2.;
                    u = u.min((b - a) / 8.);
                }
                (u, w.min(LIMIT))
            }
        };
        // cut a closed band open along a seam both sides share
        let seam = |m: &mut Mesh, a: [f64; 2], b: [f64; 2]| -> Vec<([f64; 2], u32)> {
            let n = (((b[0] - a[0]) / su).abs().max(((b[1] - a[1]) / sv).abs()).ceil() as usize).clamp(1, 200);
            (1..n)
                .map(|i| {
                    let k = i as f64 / n as f64;
                    let q = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
                    (q, m.add(sheet.at(q[0], q[1])))
                })
                .collect()
        };
        let holes = flat.len();
        for k in 0..2 {
            let mut list = std::mem::take(&mut open[k]);
            let t = wrap[k].unwrap_or(1.);
            while let Some((up, way)) = list.pop() {
                let other = list.iter().position(|o| o.1 * way < 0.).map(|o| list.swap_remove(o).0);
                let tip = if other.is_some() {
                    None
                } else if k == 0 {
                    // one outline round a tip
                    let w = match sheet {
                        Sheet::Cone(_, r, k) => -r / k,
                        _ if way > 0. => win.3,
                        _ => win.2,
                    };
                    if !pole(0., w) {
                        return Err(oops());
                    }
                    Some((w, self.add(sheet.at(0., w))))
                } else {
                    return Err(oops());
                };
                // try places for the seam until one clears every hole
                let n = up.len() - 1;
                let mut pick = None;
                for i in 0..n {
                    let near = turned(&up, i);
                    let (first, last) = (near[0].0, near[n].0);
                    let far: Ring = if let Some((w, x)) = tip {
                        vec![([last[0], w], x), ([first[0], w], x)]
                    } else {
                        // start the far side next to where this one ends
                        let o = other.as_ref().unwrap();
                        let gap = |i: usize| {
                            let d = (o[i].0[k] - last[k]) / t;
                            (d - d.round()).abs()
                        };
                        let s = (0..o.len() - 1).min_by(|a, b| gap(*a).total_cmp(&gap(*b))).unwrap();
                        let mut r = turned(o, s);
                        for a in 0..2 {
                            if let Some(t) = wrap[a] {
                                let mut m = ((last[a] - r[0].0[a]) / t).round() * t;
                                if a != k {
                                    // the band lies to the left of its outlines
                                    let left = if a == 1 { way.signum() } else { -way.signum() };
                                    while (r[0].0[a] + m - last[a]) * left <= 1e-9 {
                                        m += t * left;
                                    }
                                    while (r[0].0[a] + m - last[a]) * left > t + 1e-9 {
                                        m -= t * left;
                                    }
                                }
                                r.iter_mut().for_each(|q| q.0[a] += m);
                            }
                        }
                        r
                    };
                    let clear = flat[..holes].iter().all(|h| {
                        (-2..=2).all(|m| {
                            let by = |q: [f64; 2]| {
                                let mut q = q;
                                q[k] += m as f64 * t;
                                q
                            };
                            (0..h.len()).all(|i| !cross(last, far[0].0, by(h[i].0), by(h[(i + 1) % h.len()].0)))
                        })
                    });
                    if clear || i == 0 {
                        pick = Some((near, far));
                    }
                    if clear {
                        break;
                    }
                }
                let (near, far) = pick.unwrap();
                let (first, last) = (near[0].0, near[n].0);
                let shift = [first[0] - last[0], first[1] - last[1]];
                let mut ring = near;
                let join = seam(self, last, far[0].0);
                ring.extend(&join);
                ring.extend(&far);
                ring.extend(join.iter().rev().map(|(q, x)| ([q[0] + shift[0], q[1] + shift[1]], *x)));
                flat.push(ring);
            }
        }
        // an outline that runs clockwise is a hole in the whole closed sheet
        let spin = |r: &Ring| {
            let n = r.len();
            (0..n).map(|i| (r[i].0, r[(i + 1) % n].0)).map(|(a, b)| a[0] * b[1] - a[1] * b[0]).sum::<f64>()
        };
        // (one that uses a seam twice already spans the sheet)
        let once = |r: &Ring| {
            let mut l: Vec<u32> = r.iter().map(|q| q.1).collect();
            l.sort();
            l.windows(2).all(|w| w[0] != w[1])
        };
        let widest = flat.iter().max_by(|a, b| spin(a).abs().total_cmp(&spin(b).abs()));
        let shut = match sheet {
            Sheet::Plane(_) | Sheet::Cyl(..) | Sheet::Cone(..) | Sheet::Pulled(..) => false,
            _ => wrap[0].is_some() && (wrap[1].is_some() || (pole(win.0, win.2) && pole(win.0, win.3))),
        };
        if flat.is_empty() && !shut {
            return Err(oops());
        }
        if flat.is_empty() || (shut && flat.len() == holes && widest.is_some_and(|r| spin(r) < 0. && once(r))) {
            let (mut a, mut b, c, d) = win;
            // turn the seam to where it clears the holes
            let t = b - a;
            let clear = |u: f64| {
                flat.iter().all(|h| {
                    (0..h.len()).all(|i| {
                        let (p, q) = (h[i].0, h[(i + 1) % h.len()].0);
                        (-2..=2).all(|m| !cross([u + m as f64 * t, c], [u + m as f64 * t, d], p, q))
                    })
                })
            };
            let by = (0..64).map(|i| t * i as f64 / 64.).find(|x| clear(a + x)).unwrap_or(0.);
            a += by;
            b += by;
            let corner = self.add(sheet.at(a, c));
            let low = pole(a, c);
            let high = if pole(a, d) { self.add(sheet.at(a, d)) } else { corner };
            let side = seam(self, [a, c], [a, d]);
            let mut ring: Ring = vec![([a, c], corner)];
            let across = if low { vec![] } else { seam(self, [a, c], [b, c]) };
            ring.extend(&across);
            ring.push(([b, c], corner));
            ring.extend(side.iter().map(|(q, x)| ([b, q[1]], *x)));
            ring.push(([b, d], high));
            ring.extend(across.iter().rev().map(|(q, x)| ([q[0], d], *x)));
            ring.push(([a, d], high));
            ring.extend(side.iter().rev());
            flat.push(ring);
        }
        // bring holes into the stretch the opened bands cover
        let mut bands: Vec<Ring> = flat[holes..].to_vec();
        let mut inner = 0..holes;
        if bands.is_empty() && flat.len() > 1 && wrap.iter().any(|w| w.is_some()) {
            // the outline is the ring with the largest area
            let size = |i: usize| spin(&flat[i]).abs();
            let big = (0..flat.len()).max_by(|a, b| size(*a).total_cmp(&size(*b))).unwrap();
            flat.swap(0, big);
            bands.push(flat[0].clone());
            inner = 1..holes;
        }
        if !bands.is_empty() {
            for h in &mut flat[inner] {
                let q = h[0].0;
                let tries = (-2..=2).flat_map(|i| (-2..=2).map(move |j| [i as f64, j as f64]));
                for m in tries {
                    let by = [0, 1].map(|a| m[a] * wrap[a].unwrap_or(0.));
                    let p = [q[0] + by[0], q[1] + by[1]];
                    if bands.iter().any(|b| holds(&b.iter().map(|x| x.0).collect::<Vec<_>>(), p)) {
                        h.iter_mut().for_each(|x| x.0 = [x.0[0] + by[0], x.0[1] + by[1]]);
                        break;
                    }
                }
            }
        }
        // fill in true-to-scale coordinates, with extra points where it bends
        let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
        for (q, _) in flat.iter().flatten() {
            for a in 0..2 {
                lo[a] = lo[a].min(q[a]);
                hi[a] = hi[a].max(q[a]);
            }
        }
        let mid = [(lo[0] + hi[0]) / 2., (lo[1] + hi[1]) / 2.];
        let scale = if let Sheet::Plane(_) = sheet {
            [1., 1.]
        } else {
            // bent directions need short steps, so stretch them
            [0, 1].map(|a| (20. / [su, sv][a]).min(3000. / (hi[a] - lo[a]).max(1e-9)))
        };
        let to = |q: [f64; 2]| [(q[0] - mid[0]) * scale[0], (q[1] - mid[1]) * scale[1]];
        let outline: Vec<Vec<[f64; 2]>> = flat.iter().map(|r| r.iter().map(|q| to(q.0)).collect()).collect();
        let mut ids: Vec<u32> = flat.iter().flatten().map(|q| q.1).collect();
        let mut loose = vec![];
        if !matches!(sheet, Sheet::Plane(_)) {
            let n = [0, 1].map(|a| (((hi[a] - lo[a]) / [su, sv][a]).ceil() as usize).clamp(1, 300));
            let h = [0, 1].map(|a| (hi[a] - lo[a]) / n[a] as f64);
            let clear = 0.35 * (h[0] * scale[0]).min(h[1] * scale[1]);
            for i in 1..n[0] {
                for j in 1..n[1] {
                    let q = [lo[0] + h[0] * i as f64, lo[1] + h[1] * j as f64];
                    let p = to(q);
                    let inside = outline.iter().fold(false, |c, r| c != holds(r, p));
                    let close = outline.iter().any(|r| {
                        (0..r.len()).any(|k| {
                            let (a, b) = (r[k], r[(k + 1) % r.len()]);
                            let d = [b[0] - a[0], b[1] - a[1]];
                            let l = d[0] * d[0] + d[1] * d[1];
                            let t = (((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l.max(1e-18)).clamp(0., 1.);
                            (a[0] + d[0] * t - p[0]).hypot(a[1] + d[1] * t - p[1]) < clear
                        })
                    });
                    if inside && !close {
                        loose.push(p);
                        ids.push(self.add(sheet.at(q[0], q[1])));
                    }
                }
            }
        }
        let tris = fill_with(&outline, &loose).ok_or_else(oops)?;
        self.t.extend(tris.iter().map(|t| (t.map(|x| ids[x]), tag)));
        Ok(())
    }
    fn reach(&self, loops: &[Vec<u32>], f: &Frame, r: f64) -> f64 {
        loops.iter().flatten().map(|x| f.local(self.p[*x as usize])).fold(if loops.is_empty() { r } else { 0. }, |m, l| m.max(l.x.hypot(l.y)))
    }
    fn shell(&mut self, f: &File, i: u32, flip: bool) -> Res<()> {
        let a = f.args(i);
        if f.kind(i).starts_with("ORIENTED_") {
            let up = a.get(3).map_or(true, Arg::yes);
            return self.shell(f, lost(a.get(2).and_then(Arg::id), "shell")?, flip != !up);
        }
        for k in lost(a.get(1), "shell")?.ids() {
            self.face(f, k, flip)?;
        }
        Ok(())
    }
}

pub fn read(b: &[u8]) -> Res<Solid> {
    if !b[..b.len().min(400)].windows(12).any(|w| w == b"ISO-10303-21") {
        return Err("This is not a STEP file".into());
    }
    let mut r = Reader { b, i: 0 };
    r.i = b.windows(5).position(|w| w == b"DATA;").ok_or(BAD)? + 5;
    let mut f = File { e: Default::default(), unit: 1., angle: 1. };
    while r.eat(b'#') {
        let id: u32 = r.name().parse().map_err(|_| BAD)?;
        if !r.eat(b'=') {
            return Err(BAD.into());
        }
        let mut e = vec![];
        if r.eat(b'(') {
            while !r.eat(b')') {
                let n = r.name();
                if n.is_empty() {
                    return Err(BAD.into());
                }
                e.push((n, r.list(0)?));
            }
        } else {
            let n = r.name();
            e.push((n, r.list(0)?));
        }
        if !r.eat(b';') || e.is_empty() {
            return Err(BAD.into());
        }
        f.e.insert(id, e);
    }
    let mut ids: Vec<u32> = f.e.keys().copied().collect();
    ids.sort();
    // units in use
    let si = |i: u32| -> Option<f64> {
        let a = f.get(i, "SI_UNIT")?;
        let k = match a.first()? {
            Arg::Word(w) => match &w[..] {
                "MILLI" => 1e-3,
                "CENTI" => 1e-2,
                "DECI" => 0.1,
                "MICRO" => 1e-6,
                "KILO" => 1e3,
                _ => return None,
            },
            _ => 1.,
        };
        Some(k)
    };
    let size = |i: u32| -> Option<f64> {
        si(i).or_else(|| {
            let m = f.get(i, "CONVERSION_BASED_UNIT")?.get(1)?.id()?;
            let a = f.args(m);
            let base = a.get(1)?.id()?;
            Some(a.first()?.num()? * si(base)?)
        })
    };
    let used: Vec<u32> = ids
        .iter()
        .filter_map(|i| f.get(*i, "GLOBAL_UNIT_ASSIGNED_CONTEXT"))
        .flat_map(|a| a.first().map(Arg::ids).unwrap_or_default())
        .collect();
    let of = |ty: &str| used.iter().find(|i| f.get(**i, ty).is_some()).and_then(|i| size(*i));
    let (unit, angle) = (of("LENGTH_UNIT").map_or(1., |m| m * 1000.), of("PLANE_ANGLE_UNIT").unwrap_or(1.));
    f.unit = unit;
    f.angle = angle;

    // which representation holds which solids, and how they are placed
    let is_rep = |i: u32| f.kind(i).ends_with("REPRESENTATION") && f.args(i).len() >= 2;
    let mut above: Map<u32, Vec<(u32, Option<(u32, u32)>)>> = Default::default();
    for &i in &ids {
        if let Some(a) = f.get(i, "REPRESENTATION_RELATIONSHIP").or(f.get(i, "SHAPE_REPRESENTATION_RELATIONSHIP").filter(|a| a.len() >= 4)) {
            let (Some(c), Some(p)) = (a.get(2).and_then(Arg::id), a.get(3).and_then(Arg::id)) else { continue };
            let t = f
                .get(i, "REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION")
                .and_then(|a| a.first()?.id())
                .and_then(|t| Some((f.args(t).get(2)?.id()?, f.args(t).get(3)?.id()?)));
            if t.is_some() {
                above.entry(c).or_default().push((p, t));
            } else {
                // two names for one thing
                above.entry(c).or_default().push((p, None));
                above.entry(p).or_default().push((c, None));
            }
        }
    }
    let frame = |i: u32| -> Res<Xf> {
        let p = f.place(i)?;
        let c = |k: usize| v(p.x.get(k), p.y.get(k), p.z.get(k));
        Ok(Xf { r: [c(0), c(1), c(2)], t: p.o, k: 1. })
    };
    let chain = |a: &Xf, b: &Xf| -> Xf {
        let col = |k: usize| {
            let mut e = ZERO;
            e.set(k, 1.);
            a.dir(b.dir(e))
        };
        let (x, y, z) = (col(0), col(1), col(2));
        let row = |k: usize| v(x.get(k), y.get(k), z.get(k));
        Xf { r: [row(0), row(1), row(2)], t: a.at(b.t), k: 1. }
    };
    let undo = |a: &Xf| -> Xf {
        let mut b = a.inverse_rotation();
        b.t = -b.dir(a.t);
        b
    };
    let mut spots: Vec<(u32, Xf)> = vec![];
    for &r in ids.iter().filter(|i| is_rep(**i)) {
        let items = f.args(r).get(1).map(Arg::ids).unwrap_or_default();
        let solid: Vec<u32> = items
            .into_iter()
            .filter(|i| ["MANIFOLD_SOLID_BREP", "BREP_WITH_VOIDS", "SHELL_BASED_SURFACE_MODEL"].contains(&f.kind(*i)))
            .collect();
        if solid.is_empty() {
            continue;
        }
        // follow the assembly up to its top, along every path
        let mut todo = vec![(r, Xf::moved(ZERO), vec![r])];
        while let Some((at, x, seen)) = todo.pop() {
            let mut top = true;
            for (p, t) in above.get(&at).map_or(&[][..], |l| &l[..]) {
                if seen.contains(p) {
                    continue;
                }
                top = false;
                let y = match t {
                    Some((from, to)) => chain(&chain(&frame(*to)?, &undo(&frame(*from)?)), &x),
                    None => x,
                };
                let mut s = seen.clone();
                s.push(*p);
                todo.push((*p, y, s));
            }
            if top {
                spots.extend(solid.iter().map(|s| (*s, x)));
            }
            if spots.len() > 5000 {
                return Err("This STEP assembly has too many parts".into());
            }
        }
    }
    if spots.is_empty() {
        for &i in &ids {
            if ["MANIFOLD_SOLID_BREP", "BREP_WITH_VOIDS"].contains(&f.kind(i)) {
                spots.push((i, Xf::moved(ZERO)));
            }
        }
    }
    if spots.is_empty() {
        return Err("There are no solids in this STEP file".into());
    }
    let mut done: Map<u32, Solid> = Default::default();
    let mut out = Solid::default();
    for (i, x) in spots {
        if !done.contains_key(&i) {
            let mut m = Mesh::default();
            let a = f.args(i);
            match f.kind(i) {
                "SHELL_BASED_SURFACE_MODEL" => {
                    for s in lost(a.get(1), "solid")?.ids() {
                        m.shell(&f, s, false)?;
                    }
                }
                k => {
                    m.shell(&f, lost(a.get(1).and_then(Arg::id), "solid")?, false)?;
                    if k == "BREP_WITH_VOIDS" {
                        for s in lost(a.get(2), "solid")?.ids() {
                            m.shell(&f, s, false)?;
                        }
                    }
                }
            }
            if m.p.iter().any(|p| !p.finite() || p.x.abs().max(p.y.abs()).max(p.z.abs()) > LIMIT) {
                return Err("This model is larger than the 8 m limit".into());
            }
            done.insert(i, close(m)?);
        }
        let s = &done[&i];
        let same = x.t.len() == 0. && (0..3).all(|k| x.r[k].get(k) == 1.);
        if same {
            out.append(s);
        } else {
            out.append(&s.moved(&x));
        }
    }
    Ok(out)
}
fn close(m: Mesh) -> Res<Solid> {
    let mut last = String::new();
    for e in [0., 1e-4, 1e-3, 1e-2] {
        // join corners that several faces list separately
        let mut cell: Map<(i64, i64, i64), Vec<u32>> = Default::default();
        let g = f64::max(e, 1e-6) * 4.;
        let c = |x: f64| (x / g).floor() as i64;
        let to: Vec<u32> = (0..m.p.len())
            .map(|i| {
                let p = m.p[i];
                for x in c(p.x - e)..=c(p.x + e) {
                    for y in c(p.y - e)..=c(p.y + e) {
                        for z in c(p.z - e)..=c(p.z + e) {
                            if let Some(k) = cell.get(&(x, y, z)).and_then(|l| l.iter().find(|k| (m.p[**k as usize] - p).len() <= e)) {
                                return *k;
                            }
                        }
                    }
                }
                cell.entry((c(p.x), c(p.y), c(p.z))).or_default().push(i as u32);
                i as u32
            })
            .collect();
        let t = m.t.iter().map(|(t, f)| (t.map(|x| to[x as usize]), *f)).collect();
        match Solid::from_soup(&m.p, t, m.s.clone()) {
            Ok(mut s) => {
                if s.volume6() < 0. {
                    s = s.moved(&Xf::moved(ZERO));
                    s.t.iter_mut().for_each(|t| t.swap(1, 2));
                    for q in &mut s.s {
                        if let Surf::Plane { n, d } = q {
                            *q = Surf::Plane { n: -*n, d: -*d };
                        }
                    }
                }
                crate::tidy::tidy(&mut s);
                return Ok(s);
            }
            Err(e) => last = e,
        }
    }
    Err(format!("A part in this STEP file is not a closed solid ({last})"))
}
