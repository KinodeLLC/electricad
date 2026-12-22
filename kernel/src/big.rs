//! Fixed-size signed integers, large enough for every predicate in arrange.rs.
use std::cmp::Ordering;

const N: usize = 14;
#[derive(Clone, Copy, Debug)]
pub struct Big {
    neg: bool,
    n: usize,
    d: [u64; N],
}
impl Big {
    pub const ZERO: Big = Big { neg: false, n: 0, d: [0; N] };
    pub fn from(x: i128) -> Big {
        let m = x.unsigned_abs();
        let mut b = Big::ZERO;
        b.d[0] = m as u64;
        b.d[1] = (m >> 64) as u64;
        b.neg = x < 0;
        b.trim(2);
        b
    }
    fn trim(&mut self, from: usize) {
        let mut n = from.min(N);
        while n > 0 && self.d[n - 1] == 0 {
            n -= 1;
        }
        self.n = n;
        if n == 0 {
            self.neg = false;
        }
    }
    pub fn sign(&self) -> i32 {
        if self.n == 0 {
            0
        } else if self.neg {
            -1
        } else {
            1
        }
    }
    pub fn neg(mut self) -> Big {
        if self.n > 0 {
            self.neg = !self.neg;
        }
        self
    }
    fn cmp_mag(&self, o: &Big) -> Ordering {
        if self.n != o.n {
            return self.n.cmp(&o.n);
        }
        for i in (0..self.n).rev() {
            if self.d[i] != o.d[i] {
                return self.d[i].cmp(&o.d[i]);
            }
        }
        Ordering::Equal
    }
    pub fn add(&self, o: &Big) -> Big {
        let mut r = Big::ZERO;
        if self.neg == o.neg {
            let n = self.n.max(o.n);
            let mut c = 0u128;
            for i in 0..n {
                c += self.d[i] as u128 + o.d[i] as u128;
                r.d[i] = c as u64;
                c >>= 64;
            }
            if c > 0 {
                r.d[n] = c as u64;
            }
            r.neg = self.neg;
            r.trim(n + 1);
            return r;
        }
        let (a, b) = match self.cmp_mag(o) {
            Ordering::Equal => return r,
            Ordering::Greater => (self, o),
            Ordering::Less => (o, self),
        };
        let mut borrow = 0i128;
        for i in 0..a.n {
            let mut t = a.d[i] as i128 - b.d[i] as i128 - borrow;
            borrow = 0;
            if t < 0 {
                t += 1i128 << 64;
                borrow = 1;
            }
            r.d[i] = t as u64;
        }
        r.neg = a.neg;
        r.trim(a.n);
        r
    }
    pub fn sub(&self, o: &Big) -> Big {
        self.add(&o.neg())
    }
    pub fn mul(&self, o: &Big) -> Big {
        let mut r = Big::ZERO;
        for i in 0..self.n {
            let mut c = 0u128;
            for j in 0..o.n {
                c += self.d[i] as u128 * o.d[j] as u128 + r.d[i + j] as u128;
                r.d[i + j] = c as u64;
                c >>= 64;
            }
            if c > 0 {
                r.d[i + o.n] = c as u64;
            }
        }
        r.neg = self.neg != o.neg;
        r.trim(self.n + o.n);
        r
    }
    pub fn cmp(&self, o: &Big) -> Ordering {
        self.sub(o).sign().cmp(&0)
    }
    /// self / o, good to a couple of units in the last place.
    pub fn ratio(&self, o: &Big) -> f64 {
        let top = |b: &Big| {
            let mut m = 0f64;
            for k in (0..3.min(b.n)).rev() {
                m = m / 18446744073709551616.0 + b.d[b.n - 1 - k] as f64;
            }
            (if b.neg { -m } else { m }, b.n as i32)
        };
        if self.n == 0 {
            return 0.;
        }
        let (a, ea) = top(self);
        let (b, eb) = top(o);
        a / b * 2f64.powi(64 * (ea - eb))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn arithmetic() {
        let a = Big::from(i128::MAX - 5);
        let b = Big::from(-(1i128 << 90) + 77);
        let p = a.mul(&b);
        assert_eq!(p.sign(), -1);
        // (a+b)² - a² - b² = 2ab
        let s = a.add(&b);
        let l = s.mul(&s).sub(&a.mul(&a)).sub(&b.mul(&b));
        assert_eq!(l.cmp(&p.add(&p)), Ordering::Equal);
        assert!((p.ratio(&a) - (-(2f64.powi(90)) + 77.)).abs() < 1e12);
        assert!((Big::from(1).ratio(&Big::from(3)) - 1. / 3.).abs() < 1e-16);
    }
}
