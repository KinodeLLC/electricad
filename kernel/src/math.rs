//! Vectors, small linear solves and rigid transforms.
use std::ops::{Add, Mul, Neg, Sub};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct V3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}
pub const fn v(x: f64, y: f64, z: f64) -> V3 {
    V3 { x, y, z }
}
pub const ZERO: V3 = v(0., 0., 0.);
impl Add for V3 {
    type Output = V3;
    fn add(self, o: V3) -> V3 {
        v(self.x + o.x, self.y + o.y, self.z + o.z)
    }
}
impl Sub for V3 {
    type Output = V3;
    fn sub(self, o: V3) -> V3 {
        v(self.x - o.x, self.y - o.y, self.z - o.z)
    }
}
impl Mul<f64> for V3 {
    type Output = V3;
    fn mul(self, k: f64) -> V3 {
        v(self.x * k, self.y * k, self.z * k)
    }
}
impl Neg for V3 {
    type Output = V3;
    fn neg(self) -> V3 {
        v(-self.x, -self.y, -self.z)
    }
}
impl V3 {
    pub fn dot(self, o: V3) -> f64 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }
    pub fn cross(self, o: V3) -> V3 {
        v(self.y * o.z - self.z * o.y, self.z * o.x - self.x * o.z, self.x * o.y - self.y * o.x)
    }
    pub fn len(self) -> f64 {
        self.dot(self).sqrt()
    }
    pub fn unit(self) -> V3 {
        let l = self.len();
        if l > 0. { self * (1. / l) } else { self }
    }
    pub fn get(self, i: usize) -> f64 {
        [self.x, self.y, self.z][i]
    }
    pub fn set(&mut self, i: usize, k: f64) {
        match i {
            0 => self.x = k,
            1 => self.y = k,
            _ => self.z = k,
        }
    }
    pub fn min(self, o: V3) -> V3 {
        v(self.x.min(o.x), self.y.min(o.y), self.z.min(o.z))
    }
    pub fn max(self, o: V3) -> V3 {
        v(self.x.max(o.x), self.y.max(o.y), self.z.max(o.z))
    }
    pub fn lerp(self, o: V3, t: f64) -> V3 {
        self + (o - self) * t
    }
    /// A unit vector square to this one, always the same for the same input.
    pub fn any_perp(self) -> V3 {
        let u = self.unit();
        let r = if u.z.abs() > 0.9 {
            v(1., 0., 0.)
        } else {
            v(0., 0., 1.)
        };
        (r - u * r.dot(u)).unit()
    }
    pub fn finite(self) -> bool {
        self.x.is_finite() && self.y.is_finite() && self.z.is_finite()
    }
}

/// Coordinates live on a grid of 2^-20 mm, so the exact arithmetic in the
/// boolean code can treat them as integers.
pub const GRID: f64 = 1048576.0;
pub const LIMIT: f64 = 8000.0;
pub fn snap(p: V3) -> V3 {
    v((p.x * GRID).round() / GRID, (p.y * GRID).round() / GRID, (p.z * GRID).round() / GRID)
}

/// Solves a 3x3 system given by rows; None when it is close to singular.
pub fn solve3(r: [V3; 3], b: [f64; 3]) -> Option<V3> {
    let c = r[1].cross(r[2]);
    let d = r[0].dot(c);
    if d.abs() < 1e-10 * r[0].len() * r[1].len() * r[2].len() || d == 0. {
        return None;
    }
    Some((c * b[0] + r[2].cross(r[0]) * b[1] + r[0].cross(r[1]) * b[2]) * (1. / d))
}

/// Smallest step x with rows·x = b, in the damped least squares sense.
pub fn least_step(rows: &[(V3, f64)]) -> V3 {
    let mut m = [[0f64; 3]; 3];
    let mut q = [0f64; 3];
    for (n, b) in rows {
        for i in 0..3 {
            for j in 0..3 {
                m[i][j] += n.get(i) * n.get(j);
            }
            q[i] += n.get(i) * b;
        }
    }
    // Jacobi eigen-solve of the symmetric matrix, dropping weak directions
    let mut e = [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
    for _ in 0..24 {
        let (mut p, mut r, mut best) = (0, 1, m[0][1].abs());
        for (i, j) in [(0, 2), (1, 2)] {
            if m[i][j].abs() > best {
                best = m[i][j].abs();
                p = i;
                r = j;
            }
        }
        if best < 1e-17 {
            break;
        }
        let th = 0.5 * (2. * m[p][r]).atan2(m[p][p] - m[r][r]);
        let (s, c) = th.sin_cos();
        for k in 0..3 {
            let (a, b) = (m[k][p], m[k][r]);
            m[k][p] = c * a + s * b;
            m[k][r] = -s * a + c * b;
        }
        for k in 0..3 {
            let (a, b) = (m[p][k], m[r][k]);
            m[p][k] = c * a + s * b;
            m[r][k] = -s * a + c * b;
        }
        for k in 0..3 {
            let (a, b) = (e[k][p], e[k][r]);
            e[k][p] = c * a + s * b;
            e[k][r] = -s * a + c * b;
        }
    }
    let mut out = ZERO;
    for k in 0..3 {
        if m[k][k] > 1e-6 {
            let a = v(e[0][k], e[1][k], e[2][k]);
            out = out + a * (a.dot(v(q[0], q[1], q[2])) / m[k][k]);
        }
    }
    out
}

/// x -> m·x + t, with m possibly mirrored and evenly scaled.
#[derive(Clone, Copy, Debug)]
pub struct Xf {
    pub r: [V3; 3],
    pub t: V3,
    pub k: f64,
}
impl Xf {
    pub fn dir(&self, p: V3) -> V3 {
        v(self.r[0].dot(p), self.r[1].dot(p), self.r[2].dot(p))
    }
    pub fn at(&self, p: V3) -> V3 {
        self.dir(p) * self.k + self.t
    }
    pub fn flips(&self) -> bool {
        self.r[0].dot(self.r[1].cross(self.r[2])) < 0.
    }
    pub fn moved(t: V3) -> Xf {
        Xf { r: [v(1., 0., 0.), v(0., 1., 0.), v(0., 0., 1.)], t, k: 1. }
    }
    pub fn scaled(k: f64, c: V3) -> Xf {
        Xf { k, t: c * (1. - k), ..Xf::moved(ZERO) }
    }
    pub fn turned(deg: f64, axis: V3, c: V3) -> Xf {
        let a = axis.unit();
        let q = deg.rem_euclid(360.);
        let (s, co) = if q == 0. {
            (0., 1.)
        } else if q == 90. {
            (1., 0.)
        } else if q == 180. {
            (0., -1.)
        } else if q == 270. {
            (-1., 0.)
        } else {
            q.to_radians().sin_cos()
        };
        let row = |i: usize| {
            let mut e = ZERO;
            e.set(i, 1.);
            // rows of c·I + (1-c)·aaᵀ + s·[a]×
            e * co + a * (a.get(i) * (1. - co)) + e.cross(a) * s
        };
        let mut x = Xf { r: [row(0), row(1), row(2)], t: ZERO, k: 1. };
        x.t = c - x.at(c);
        x
    }
    pub fn mirrored(n: V3, c: V3) -> Xf {
        let n = n.unit();
        let row = |i: usize| {
            let mut e = ZERO;
            e.set(i, 1.);
            e - n * (2. * n.get(i))
        };
        let mut x = Xf { r: [row(0), row(1), row(2)], t: ZERO, k: 1. };
        x.t = c - x.at(c);
        x
    }
    /// Turns the unit vectors a (and as far as possible b) onto z and x.
    pub fn frame(a: V3, b: V3) -> Xf {
        let z = a.unit();
        let x = (b - z * b.dot(z)).unit();
        Xf { r: [x, z.cross(x), z], t: ZERO, k: 1. }
    }
    pub fn inverse_rotation(&self) -> Xf {
        let c = |i: usize| v(self.r[0].get(i), self.r[1].get(i), self.r[2].get(i));
        Xf { r: [c(0), c(1), c(2)], t: ZERO, k: 1. }
    }
}
