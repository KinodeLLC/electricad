//! STL in, both kinds.
use crate::arrange::Map;
use crate::math::*;
use crate::solid::Solid;
use crate::surf::Surf;
use crate::tidy::tidy;

pub fn read(b: &[u8]) -> Result<Solid, String> {
    let mut p: Vec<V3> = vec![];
    let n = if b.len() >= 84 { u32::from_le_bytes([b[80], b[81], b[82], b[83]]) as usize } else { 0 };
    if n > 0 && b.len() >= 84 + n * 50 && (b.len() == 84 + n * 50 || !b.starts_with(b"solid")) {
        for t in b[84..84 + n * 50].chunks(50) {
            for k in 0..3 {
                let f = |i: usize| {
                    let o = 12 + k * 12 + i * 4;
                    f32::from_le_bytes([t[o], t[o + 1], t[o + 2], t[o + 3]]) as f64
                };
                p.push(v(f(0), f(1), f(2)));
            }
        }
    } else {
        let text = String::from_utf8_lossy(b);
        let mut w = text.split_ascii_whitespace();
        while let Some(k) = w.next() {
            if k.eq_ignore_ascii_case("vertex") {
                let mut f = || w.next().and_then(|x| x.parse::<f64>().ok()).ok_or("This STL file is damaged");
                p.push(v(f()?, f()?, f()?));
            }
        }
    }
    if p.len() < 12 {
        return Err("There are no triangles in this STL file".into());
    }
    if !p.iter().all(|q| q.finite() && q.x.abs().max(q.y.abs()).max(q.z.abs()) < LIMIT) {
        return Err("This model is larger than the 8 m limit".into());
    }
    weld(&p, 0.).or_else(|_| weld(&p, 1e-3)).or_else(|_| weld(&p, 1e-2)).map_err(|_| {
        "This mesh has holes or loose sheets, so it cannot be used as a solid".to_string()
    })
}
/// Joins points closer than e and groups the triangles into faces.
fn weld(p: &[V3], e: f64) -> Result<Solid, String> {
    let mut cell: Map<(i64, i64, i64), Vec<u32>> = Default::default();
    let mut pts: Vec<V3> = vec![];
    let g = e.max(1e-6);
    let id: Vec<u32> = p
        .iter()
        .map(|q| {
            let q = snap(*q);
            let c = |x: f64| (x / g / 4.).floor() as i64;
            for x in c(q.x - g)..=c(q.x + g) {
                for y in c(q.y - g)..=c(q.y + g) {
                    for z in c(q.z - g)..=c(q.z + g) {
                        if let Some(l) = cell.get(&(x, y, z)) {
                            if let Some(i) = l.iter().find(|i| (pts[**i as usize] - q).len() <= e) {
                                return *i;
                            }
                        }
                    }
                }
            }
            pts.push(q);
            let i = pts.len() as u32 - 1;
            cell.entry((c(q.x), c(q.y), c(q.z))).or_default().push(i);
            i
        })
        .collect();
    let tris: Vec<([u32; 3], u32)> = id.chunks_exact(3).enumerate().map(|(i, t)| ([t[0], t[1], t[2]], i as u32)).collect();
    let s: Vec<Surf> = tris.iter().map(|_| Surf::free()).collect();
    let mut out = Solid::from_soup(&pts, tris, s)?;
    if out.volume6() < 0. {
        out.t.iter_mut().for_each(|t| t.swap(1, 2));
    }
    group(&mut out);
    tidy(&mut out);
    Ok(out)
}
/// Flat areas become planes, and gently turning areas one free-form face.
pub fn group(s: &mut Solid) {
    let side = s.sides();
    let n: Vec<V3> = (0..s.t.len()).map(|i| s.normal(i).unit()).collect();
    let mut f = vec![u32::MAX; s.t.len()];
    let mut order: Vec<usize> = (0..s.t.len()).collect();
    order.sort_by(|a, b| s.normal(*b).len().total_cmp(&s.normal(*a).len()));
    s.s.clear();
    for flat in [true, false] {
        for &i in &order {
            if f[i] != u32::MAX {
                continue;
            }
            let at = s.v[s.t[i][0] as usize];
            let mut list = vec![i];
            let k = s.s.len() as u32;
            f[i] = k;
            let mut j = 0;
            while j < list.len() {
                let c = list[j];
                j += 1;
                for &m in &side[c] {
                    let m = m as usize;
                    if f[m] != u32::MAX {
                        continue;
                    }
                    let near = if flat {
                        n[m].dot(n[i]) > 1. - 1e-6
                            && s.t[m].iter().all(|x| (s.v[*x as usize] - at).dot(n[i]).abs() < 2e-3)
                    } else {
                        n[m].dot(n[c]) > 0.85
                    };
                    if near {
                        f[m] = k;
                        list.push(m);
                    }
                }
            }
            // a pair of triangles on a curve is not a flat face
            if flat && list.len() < 3 && list.iter().any(|t| side[*t].iter().any(|m| f[*m as usize] != k && n[*m as usize].dot(n[i]) > 0.9)) {
                list.iter().for_each(|t| f[*t] = u32::MAX);
                continue;
            }
            s.s.push(if flat { Surf::plane(n[i], at) } else { Surf::free() });
        }
    }
    s.f = f;
}
