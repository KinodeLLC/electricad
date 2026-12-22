//! Hollowing: every face is moved inwards by the wall thickness, and the
//! resulting core is cut out.
use crate::arrange::Op;
use crate::math::*;
use crate::ops::combine;
use crate::solid::Solid;
use crate::surf::Surf;
use crate::tidy::tidy;

pub fn shell(s: &Solid, open: &[u32], t: f64) -> Result<Solid, String> {
    if !(t > 1e-3) {
        return Err("The wall must be thicker than zero".into());
    }
    let side = s.sides();
    let (face, count) = s.faces(&side);
    if open.iter().any(|f| *f as usize >= count) {
        return Err("There is no such face".into());
    }
    let too_thick = || format!("A {t} mm wall is too thick for this shape");
    let past = 0.5 + t;
    // each face: its surface, which way is out, and how far it moves
    let mut sample = vec![usize::MAX; count];
    let mut touch: Vec<Vec<u32>> = vec![vec![]; count];
    for (i, f) in face.iter().enumerate() {
        let k = &mut sample[*f as usize];
        if *k == usize::MAX || s.normal(i).len() > s.normal(*k).len() {
            *k = i;
        }
        for m in side[i] {
            let g = face[m as usize];
            if g != *f && !touch[*f as usize].contains(&g) {
                touch[*f as usize].push(g);
            }
        }
    }
    let mut sign = vec![1.; count];
    let mut gone = vec![false; count];
    let mut moved = vec![Surf::Free(0); count];
    for f in 0..count {
        let i = sample[f];
        let q = s.s[s.f[i] as usize];
        let c = s.t[i].iter().fold(ZERO, |a, x| a + s.v[*x as usize]) * (1. / 3.);
        let Some((_, g)) = q.dist(c) else {
            return Err("Hollowing needs faces with a simple shape; this one has a free-form face".into());
        };
        sign[f] = if g.dot(s.normal(i)) < 0. { -1. } else { 1. };
        let by = sign[f] * if open.contains(&(f as u32)) { past } else { -t };
        moved[f] = match q {
            Surf::Plane { n, d } => Surf::Plane { n, d: d + by },
            Surf::Cyl { o, a, r } => Surf::Cyl { o, a, r: r + by },
            Surf::Cone { o, a, s, c } => Surf::Cone { o: o - a * (by / s), a, s, c },
            Surf::Sphere { o, r } => Surf::Sphere { o, r: r + by },
            Surf::Torus { o, a, big, r } => Surf::Torus { o, a, big, r: r + by },
            q => q,
        };
        // a rounding tighter than the wall turns into a sharp inside corner
        gone[f] = match moved[f] {
            Surf::Cyl { r, .. } | Surf::Sphere { r, .. } | Surf::Torus { r, .. } => r < 1e-4,
            _ => false,
        };
    }
    // the faces that meet where a vanished one was; a vanished corner patch
    // looks past the vanished roundings beside it
    let stay = |f: usize| touch[f].iter().copied().filter(|g| !gone[*g as usize]).collect::<Vec<u32>>();
    let heirs: Vec<Vec<u32>> = (0..count)
        .map(|f| {
            let mut l = stay(f);
            if l.len() < 2 {
                for g in touch[f].iter().filter(|g| gone[**g as usize]) {
                    l.extend(stay(*g as usize));
                }
            }
            l
        })
        .collect();
    let mut on: Vec<Vec<u32>> = vec![vec![]; s.v.len()];
    for (i, tri) in s.t.iter().enumerate() {
        let f = face[i];
        for x in tri {
            let l = &mut on[*x as usize];
            let mut add = |g: u32| {
                if !l.contains(&g) {
                    l.push(g);
                }
            };
            if gone[f as usize] {
                // roundings are smaller than the wall, so true heirs are close by
                let near = |g: &&u32| {
                    let q = s.s[s.f[sample[**g as usize]] as usize];
                    q.dist(s.v[*x as usize]).is_some_and(|(d, _)| d.abs() <= t)
                };
                heirs[f as usize].iter().filter(near).for_each(|g| add(*g));
            } else {
                add(f);
            }
        }
    }
    let mut core = s.clone();
    for (x, l) in on.iter().enumerate() {
        if l.is_empty() {
            return Err(too_thick());
        }
        let mut p = s.v[x];
        let mut worst = 0f64;
        for _ in 0..60 {
            let rows: Vec<(V3, f64)> =
                l.iter().filter_map(|f| moved[*f as usize].dist(p)).map(|(d, g)| (g, -d)).collect();
            worst = rows.iter().fold(0f64, |m, r| m.max(r.1.abs()));
            if worst < 1e-10 {
                break;
            }
            p = p + least_step(&rows);
        }
        if worst > 1e-3 || !p.finite() {
            return Err(too_thick());
        }
        core.v[x] = snap(p);
    }
    core.s = moved.clone();
    core.f = face.clone();
    // every sizeable triangle must still face the way it did
    for i in 0..s.t.len() {
        if gone[face[i] as usize] {
            continue;
        }
        let (a, b) = (s.normal(i), core.normal(i));
        if b.len() > 1e-3 * a.len().max(1e-3) && a.dot(b) < 0. {
            return Err(too_thick());
        }
    }
    for f in 0..count {
        if gone[f] {
            core.s[f] = Surf::free();
        }
    }
    core.merge_surfaces();
    tidy(&mut core);
    if core.t.is_empty() || core.volume6() <= 0. || !core.is_closed() {
        return Err(too_thick());
    }
    let out = combine(s, &core, Op::Cut)?;
    if out.t.is_empty() {
        return Err(too_thick());
    }
    Ok(out)
}
