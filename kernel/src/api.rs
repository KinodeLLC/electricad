//! What JavaScript sees: numbered shapes, and calls that take and return
//! plain arrays. Every call leaves its answer or its error text in OUT.
use crate::arrange::Op;
use crate::blend::blend;
use crate::make::*;
use crate::math::*;
use crate::measure::*;
use crate::ops::combine;
use crate::shell::shell;
use crate::solid::{Shape, Solid};
use crate::step_out::{bodies, write, Part};
use std::cell::UnsafeCell;

#[derive(Default)]
struct State {
    shapes: Vec<Option<Solid>>,
    spare: Vec<u32>,
    out: Vec<u8>,
}
thread_local!(static STATE: UnsafeCell<State> = UnsafeCell::new(State::default()));
/// Calls never overlap, and a plain cell stays usable if one of them traps.
fn state<T>(f: impl FnOnce(&mut State) -> T) -> T {
    STATE.with(|s| f(unsafe { &mut *s.get() }))
}

struct In<'a> {
    a: &'a [f64],
    i: usize,
}
impl In<'_> {
    fn n(&mut self) -> f64 {
        self.i += 1;
        self.a.get(self.i - 1).copied().unwrap_or(f64::NAN)
    }
    fn v(&mut self) -> V3 {
        v(self.n(), self.n(), self.n())
    }
    fn count(&mut self) -> usize {
        let n = self.n();
        if n >= 0. { (n as usize).min(self.a.len()) } else { 0 }
    }
    fn ids(&mut self) -> Vec<u32> {
        (0..self.count()).map(|_| self.n() as u32).collect()
    }
    fn outline(&mut self) -> Loop {
        match self.count() {
            0 => Loop::Circle { c: [self.n(), self.n()], r: self.n() },
            n => Loop::Pts((0..n).map(|_| [self.n(), self.n(), self.n()]).collect()),
        }
    }
    fn profile(&mut self) -> Profile {
        let outer = self.outline();
        Profile { outer, holes: (0..self.count()).map(|_| self.outline()).collect() }
    }
}
fn bytes(l: &[f64]) -> Vec<u8> {
    l.iter().flat_map(|x| x.to_le_bytes()).collect()
}
enum Ans {
    New(Solid),
    Nums(Vec<f64>),
    Raw(Vec<u8>),
}

#[no_mangle]
pub extern "C" fn room(n: usize) -> *mut u8 {
    // f64 storage, so the block suits both numbers and bytes
    Box::leak(vec![0f64; n.div_ceil(8).max(1)].into_boxed_slice()).as_mut_ptr() as *mut u8
}
/// # Safety
/// `p` must come from `room` with the same size.
#[no_mangle]
pub unsafe extern "C" fn unroom(p: *mut u8, n: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(p as *mut f64, n.div_ceil(8).max(1))));
}
#[no_mangle]
pub extern "C" fn out_at() -> *const u8 {
    state(|s| s.out.as_ptr())
}
#[no_mangle]
pub extern "C" fn out_len() -> usize {
    state(|s| s.out.len())
}
#[no_mangle]
pub extern "C" fn free_shape(i: u32) {
    state(|s| {
        if s.shapes.get_mut(i as usize).and_then(|x| x.take()).is_some() {
            s.spare.push(i);
        }
    });
}
/// Runs one operation. Returns 0 or more for a new shape's number, -1 when
/// the answer is in the output block, -2 when an error message is.
///
/// # Safety
/// Both pointers must cover the stated lengths.
#[no_mangle]
pub unsafe extern "C" fn call(op: u32, a: *const f64, n: usize, b: *const u8, m: usize) -> i32 {
    let a = std::slice::from_raw_parts(a, n);
    let b = std::slice::from_raw_parts(b, m);
    state(|s| {
        let (code, out) = match run(&s.shapes, op, a, b) {
            Ok(Ans::New(x)) => {
                let i = s.spare.pop().unwrap_or_else(|| {
                    s.shapes.push(None);
                    s.shapes.len() as u32 - 1
                });
                s.shapes[i as usize] = Some(x);
                (i as i32, vec![])
            }
            Ok(Ans::Nums(l)) => (-1, bytes(&l)),
            Ok(Ans::Raw(b)) => (-1, b),
            Err(e) => (-2, e.into_bytes()),
        };
        s.out = out;
        code
    })
}

fn run(shapes: &[Option<Solid>], op: u32, a: &[f64], b: &[u8]) -> Result<Ans, String> {
    let mut q = In { a, i: 0 };
    let shape = |i: f64| -> Result<&Solid, String> {
        shapes.get(i as usize).and_then(|x| x.as_ref()).ok_or_else(|| "That shape is no longer there".to_string())
    };
    let checked = |s: Solid| {
        let (lo, hi) = if s.v.is_empty() { (ZERO, ZERO) } else { s.bounds() };
        let far = lo.len().max(hi.len());
        if far.is_finite() && far < 2. * LIMIT {
            Ok(Ans::New(s))
        } else {
            Err("That would place the shape outside the 8 m work space".to_string())
        }
    };
    match op {
        1 => block(q.n(), q.n(), q.n()).map(Ans::New),
        2 => cylinder(q.n(), q.n()).map(Ans::New),
        3 => sphere(q.n()).map(Ans::New),
        4 => cone(q.n(), q.n(), q.n()).map(Ans::New),
        5 => {
            let p = q.profile();
            extrude(&p, q.n()).map(Ans::New)
        }
        6 => {
            let p = q.profile();
            revolve(&p, q.n()).map(Ans::New)
        }
        7 => {
            let p = q.profile();
            let path: Vec<V3> = (0..q.count()).map(|_| q.v()).collect();
            sweep(&p, &path).map(Ans::New)
        }
        8 => {
            let l: Vec<(Profile, f64)> = (0..q.count()).map(|_| (q.profile(), q.n())).collect();
            loft(&l).map(Ans::New)
        }
        10 => checked(shape(q.n())?.moved(&Xf::moved(q.v()))),
        11 => {
            let s = shape(q.n())?;
            let deg = q.n();
            let axis = q.v();
            if !(axis.len() > 0.) {
                return Err("A turn needs an axis".into());
            }
            checked(s.moved(&Xf::turned(deg, axis, q.v())))
        }
        12 => {
            let s = shape(q.n())?;
            let n = q.v();
            if !(n.len() > 0.) {
                return Err("A mirror needs a direction".into());
            }
            checked(s.moved(&Xf::mirrored(n, q.v())))
        }
        13 => {
            let s = shape(q.n())?;
            let k = q.n();
            if !(k > 0.) {
                return Err("A scale must be above zero".into());
            }
            checked(s.moved(&Xf::scaled(k, q.v())))
        }
        20 | 21 | 22 => {
            let (x, y) = (shape(q.n())?, shape(q.n())?);
            combine(x, y, [Op::Fuse, Op::Cut, Op::Common][op as usize - 20]).map(Ans::New)
        }
        23 => {
            let mut out = Solid::default();
            for i in q.ids() {
                out.append(shape(i as f64)?);
            }
            Ok(Ans::New(out))
        }
        30 | 31 => {
            let s = shape(q.n())?;
            let r = q.n();
            blend(s, &q.ids(), r, op == 30).map(Ans::New)
        }
        32 => {
            let s = shape(q.n())?;
            let t = q.n();
            shell(s, &q.ids(), t).map(Ans::New)
        }
        40 => {
            // edges: shape, closed, start, end, middle, length, centre, axis, radius, two faces
            let s = shape(q.n())?;
            let side = s.sides();
            let mut out = vec![];
            for e in s.edges(&side, &s.faces(&side).0) {
                let (k, o, x, r) = match e.shape {
                    Shape::Line => (0., ZERO, ZERO, 0.),
                    Shape::Circle { o, a, r } => (1., o, a, r),
                    Shape::Curve => (2., ZERO, ZERO, 0.),
                };
                out.extend([k, e.closed as u32 as f64]);
                let ends = [s.v[e.path[0] as usize], s.v[e.path[e.path.len() - 1] as usize], middle(s, &e)];
                for p in ends {
                    out.extend([p.x, p.y, p.z]);
                }
                out.push(length(s, &e));
                for p in [o, x] {
                    out.extend([p.x, p.y, p.z]);
                }
                out.extend([r, e.faces[0] as f64, e.faces[1] as f64]);
            }
            Ok(Ans::Nums(out))
        }
        41 => {
            // faces: kind, centre, normal, area, surface point, axis, radius
            let s = shape(q.n())?;
            let side = s.sides();
            let (face, n) = s.faces(&side);
            let m = mass(s);
            let mut area = vec![0.; n];
            let mut sum = vec![ZERO; n];
            for (i, f) in face.iter().enumerate() {
                let c = s.t[i].iter().fold(ZERO, |a, x| a + s.v[*x as usize]) * (1. / 3.);
                area[*f as usize] += m.patch[i];
                sum[*f as usize] = sum[*f as usize] + c * m.patch[i];
            }
            let mut best = vec![(f64::MAX, 0usize, ZERO); n];
            for (i, f) in face.iter().enumerate() {
                let f = *f as usize;
                let c = sum[f] * (1. / area[f].max(1e-12));
                // the spot on the face nearest its average point
                let t = s.t[i].map(|x| s.v[x as usize]);
                let near = nearest(c, t);
                let d = (near - c).len();
                if d < best[f].0 {
                    best[f] = (d, i, near);
                }
            }
            let mut out = vec![];
            for f in 0..n {
                let (_, i, mut p) = best[f];
                let g = s.s[s.f[i] as usize];
                if let Some((d, w)) = g.dist(p) {
                    p = p - w * d;
                }
                let w = g.normal(p, s.normal(i).unit());
                let (k, o, x, r) = describe(&g);
                out.extend([k as f64, p.x, p.y, p.z, w.x, w.y, w.z, area[f], o.x, o.y, o.z, x.x, x.y, x.z, r]);
            }
            Ok(Ans::Nums(out))
        }
        42 => {
            // volume, area, centre, bounds, solids
            let s = shape(q.n())?;
            let m = mass(s);
            let (lo, hi) = if s.t.is_empty() { (ZERO, ZERO) } else { bounds(s) };
            let c = m.centre;
            let n = bodies(s, &s.sides()).len();
            Ok(Ans::Nums(vec![m.volume, m.area, c.x, c.y, c.z, lo.x, lo.y, lo.z, hi.x, hi.y, hi.z, n as f64]))
        }
        43 => Ok(Ans::Nums(vec![distance(shape(q.n())?, shape(q.n())?)])),
        44 => {
            let s = shape(q.n())?;
            let w = view(s, q.n());
            let mut out: Vec<u8> = vec![];
            for n in [w.p.len(), w.i.len(), w.face.len(), w.line.len(), w.edge.len()] {
                out.extend((n as u32).to_le_bytes());
            }
            for l in [&w.p, &w.n] {
                out.extend(l.iter().flat_map(|x| x.to_le_bytes()));
            }
            out.extend(w.i.iter().flat_map(|x| x.to_le_bytes()));
            out.extend(w.face.iter().flatten().flat_map(|x| x.to_le_bytes()));
            out.extend(w.line.iter().flat_map(|x| x.to_le_bytes()));
            out.extend(w.edge.iter().flatten().flat_map(|x| x.to_le_bytes()));
            Ok(Ans::Raw(out))
        }
        50 => crate::step_in::read(b).map(Ans::New),
        51 => crate::stl::read(b).map(Ans::New),
        52 => {
            // text block: time stamp and names, one per line
            let text = String::from_utf8_lossy(b);
            let mut line = text.split('\n');
            let stamp = line.next().unwrap_or("");
            let mut parts = vec![];
            for _ in 0..q.count() {
                let solid = shape(q.n())?;
                let c = [q.n(), q.n(), q.n()];
                let color = c.iter().all(|x| *x >= 0.).then_some(c);
                parts.push(Part { solid, name: line.next().unwrap_or("part").into(), color });
            }
            write(&parts, stamp).map(|t| Ans::Raw(t.into_bytes()))
        }
        _ => Err("Unknown operation".into()),
    }
}
