//! Hollowing: every face is moved inwards by the wall thickness, and the
//! resulting core is cut out.
use crate::arrange::{winding, Map, Op};
use crate::make::{revolve, sphere, sweep, Loop, Profile};
use crate::math::*;
use crate::measure::nearest;
use crate::ops::combine;
use crate::solid::{Bvh, Shape, Solid};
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
    // moving each face is quick and keeps corners sharp, but only works while
    // no face vanishes or runs into another; peeling off a skin always works
    let mut out = match moved_core(s, open, t, &face, count, &side) {
        Some(core) => combine(s, &core, Op::Cut)?,
        None => {
            // an unlucky near miss goes away with a very slightly thinner wall
            let tries = [(1., true), (0.9996, true), (1., false), (0.9987, false)];
            let core = tries.iter().find_map(|(k, first)| match peeled_core(s, open, t * k, &face, &side, *first) {
                Err(e) if e == EMPTY => Some(Err(too_thick())),
                r => r.ok().map(Ok),
            });
            let core = core.unwrap_or_else(|| Err("This shape is too intricate to hollow out".into()))?;
            combine(s, &core, Op::Cut)?
        }
    };
    if out.t.is_empty() || out.volume6() > s.volume6() * (1. - 1e-9) {
        return Err(too_thick());
    }
    out.merge_surfaces();
    Ok(out)
}

/// Is every part of the core at least t away from the faces that stay?
fn clear_of(core: &Solid, s: &Solid, open: &[u32], face: &[u32], t: f64) -> bool {
    let tree = Bvh::new(s);
    let mut near = vec![];
    let mut probe = |p: V3| {
        near.clear();
        let e = v(t, t, t);
        tree.query(p - e, p + e, &mut near);
        near.iter().all(|i| {
            open.contains(&face[*i as usize])
                || (nearest(p, s.t[*i as usize].map(|x| s.v[x as usize])) - p).len() > t - 0.03_f64.min(t / 4.)
        })
    };
    let inside = |p: V3| open.is_empty() || winding(s, p, &[]) > 0.5;
    core.t.iter().all(|q| {
        let [a, b, c] = q.map(|x| core.v[x as usize]);
        [a, (a + b) * 0.5, (b + c) * 0.5, (a + b + c) * (1. / 3.)].iter().all(|p| probe(*p) || !inside(*p))
    })
}

fn moved_core(s: &Solid, open: &[u32], t: f64, face: &[u32], count: usize, side: &[[u32; 3]]) -> Option<Solid> {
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
            return None;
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
            return None;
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
            return None;
        }
        core.v[x] = snap(p);
    }
    core.s = moved.clone();
    core.f = face.to_vec();
    // every sizeable triangle must still face the way it did
    for i in 0..s.t.len() {
        if gone[face[i] as usize] {
            continue;
        }
        let (a, b) = (s.normal(i), core.normal(i));
        if b.len() > 1e-3 * a.len().max(1e-3) && a.dot(b) < 0. {
            return None;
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
        return None;
    }
    clear_of(&core, s, open, face, t).then_some(core)
}

/// The solid less everything within t of the faces that stay.
fn peeled_core(s: &Solid, open: &[u32], t: f64, face: &[u32], side: &[[u32; 3]], faces_first: bool) -> Result<Solid, String> {
    let edges = s.edges(side, face);
    let mut at: Vec<Vec<u32>> = vec![vec![]; s.v.len()];
    for (i, q) in s.t.iter().enumerate() {
        for x in q {
            at[*x as usize].push(i as u32);
        }
    }
    let kept = |i: usize| !open.contains(&face[i]);
    let normal = |x: u32, f: u32| {
        let l = at[x as usize].iter().filter(|i| face[**i as usize] == f);
        let (sum, k) = l.fold((ZERO, 0), |(a, _), i| (a + s.normal(*i as usize).unit(), s.f[*i as usize]));
        s.s[k as usize].normal(s.v[x as usize], sum.unit())
    };
    // The tools are a hair smaller than the wall and differ from each other,
    // so that they cross cleanly where they would only just touch.
    let (thin, fat) = (t * 0.9985, t * 0.9992);
    let round = |c: [f64; 2]| Profile { outer: Loop::Circle { c, r: thin }, holes: vec![] };
    let tube = |p: &[V3]| {
        let mut out: Vec<Solid> = vec![];
        match sweep(&round([0., 0.]), &thinned(p, t * 0.008)) {
            Ok(x) => out.push(x),
            Err(_) => {
                for w in p.windows(2).filter(|w| (w[1] - w[0]).len() > 1e-4) {
                    out.push(sweep(&round([0., 0.]), w)?);
                    out.push(sphere(fat)?.moved(&Xf::moved(w[1] - v(0., 0., fat))));
                }
            }
        }
        Ok::<Vec<Solid>, String>(out)
    };
    let mut knobs: Vec<u32> = vec![];
    let mut parts: Vec<Solid> = vec![];
    // inside corners: everything within t of the edge
    for e in &edges {
        if e.faces.iter().any(|f| open.contains(f)) {
            continue;
        }
        let p: Vec<V3> = e.path.iter().map(|x| s.v[*x as usize]).collect();
        let hollow = (0..p.len() - 1).any(|i| {
            let (n, m) = (normal(e.path[i], e.faces[0]), normal(e.path[i], e.faces[1]));
            n.cross(m).dot((p[i + 1] - p[i]).unit()) < -0.02
        });
        if !hollow {
            continue;
        }
        match e.shape {
            Shape::Line => parts.extend(tube(&[p[0], p[p.len() - 1]])?),
            Shape::Circle { o, a, r } if e.closed && r > 1.1 * t => {
                let ring = revolve(&round([r, 0.]), 360.)?;
                parts.push(ring.moved(&Xf { t: o, ..Xf::frame(a, a.any_perp()).inverse_rotation() }));
                continue;
            }
            _ => parts.extend(tube(&p)?),
        }
        knobs.extend([e.path[0], e.path[p.len() - 1]]);
    }
    knobs.sort_unstable();
    knobs.dedup();
    for k in knobs {
        parts.push(sphere(fat)?.moved(&Xf::moved(s.v[k as usize] - v(0., 0., fat))));
    }
    // every face, thickened inwards; smoothly joined faces go together
    let tight = |i: usize| match s.s[s.f[i] as usize] {
        q @ (Surf::Cyl { r, .. } | Surf::Sphere { r, .. } | Surf::Torus { r, .. }) if r < t * 1.001 => {
            let c = s.t[i].iter().fold(ZERO, |a, x| a + s.v[*x as usize]) * (1. / 3.);
            (q.dist(c).unwrap().1.dot(s.normal(i)) > 0.).then_some(r * 0.98)
        }
        _ => None,
    };
    let mut group = vec![usize::MAX; s.t.len()];
    let mut count = 0;
    for i in 0..s.t.len() {
        if group[i] != usize::MAX || !kept(i) {
            continue;
        }
        group[i] = count;
        let mut todo = vec![i];
        while let Some(k) = todo.pop() {
            for j in 0..3 {
                let m = side[k][j] as usize;
                if group[m] != usize::MAX || !kept(m) || tight(k).is_some() != tight(m).is_some() {
                    continue;
                }
                let smooth = face[k] == face[m]
                    || [s.t[k][j], s.t[k][(j + 1) % 3]]
                        .iter()
                        .all(|x| normal(*x, face[k]).cross(normal(*x, face[m])).len() < 0.01);
                if smooth {
                    group[m] = count;
                    todo.push(m);
                }
            }
        }
        count += 1;
    }
    let mut core = s.clone();
    // Big faces first is much quicker, since the core shrinks early; edges
    // first gets through some shapes that the other order does not.
    let turns = if faces_first { [true, false] } else { [false, true] };
    for plates in turns {
        if !plates {
            for p in &parts {
                core = combine(&core, p, Op::Cut)?;
                if core.t.is_empty() {
                    return Err(EMPTY.into());
                }
            }
            continue;
        }
        for g in 0..count {
            let cut = |flush: bool| {
                let p = plate(s, open, t, face, side, &group, g, &at, &tight, &normal, flush)?;
                let r = combine(&core, &p, Op::Cut);
                    r
            };
            core = match cut(true) {
                Ok(c) => c,
                // ending flush with the opening folded it: go straight in instead,
                // and round off the wall along the opening
                Err(first) => {
                    let mut c = cut(false).map_err(|e| format!("group {g} of {count}: {first} / {e}"))?;
                    for e in &edges {
                        let [f, h] = e.faces;
                        let (mine, lip) = if open.contains(&h) { (f, h) } else { (h, f) };
                        if !open.contains(&lip) || (0..s.t.len()).all(|i| face[i] != mine || group[i] != g) {
                            continue;
                        }
                        if e.path.iter().any(|x| normal(*x, mine).dot(normal(*x, lip)) > 0.02) {
                            let p: Vec<V3> = e.path.iter().map(|x| s.v[*x as usize]).collect();
                            for x in tube(&p)? {
                                c = combine(&c, &x, Op::Cut)?;
                            }
                            for q in [p[0], p[p.len() - 1]] {
                                let x = sphere(fat)?.moved(&Xf::moved(q - v(0., 0., fat)));
                                c = combine(&c, &x, Op::Cut)?;
                            }
                        }
                    }
                    c
                }
            };
            if core.t.is_empty() {
                return Err(EMPTY.into());
            }
        }
    }
    // drop crumbs thinner than the clean-up size
    let side = core.sides();
    let (body, n) = core.bodies(&side);
    let mut size = vec![(0., 0.); n];
    for (i, b) in body.iter().enumerate() {
        let [a, b2, c] = core.t[i].map(|x| core.v[x as usize]);
        size[*b as usize].0 += a.dot(b2.cross(c)) / 6.;
        size[*b as usize].1 += core.normal(i).len() / 2.;
    }
    let keep: Vec<usize> = (0..core.t.len()).filter(|i| { let q = size[body[*i] as usize]; q.0.abs() > 0.005 * q.1 }).collect();
    core.t = keep.iter().map(|i| core.t[*i]).collect();
    core.f = keep.iter().map(|i| core.f[*i]).collect();
    if core.t.is_empty() {
        return Err(EMPTY.into());
    }
    Ok(core)
}

/// One smooth patch of the outside, with the same patch t further in as its back.
#[allow(clippy::too_many_arguments)]
fn plate(
    s: &Solid,
    open: &[u32],
    t: f64,
    face: &[u32],
    side: &[[u32; 3]],
    group: &[usize],
    g: usize,
    at: &[Vec<u32>],
    tight: &dyn Fn(usize) -> Option<f64>,
    normal: &dyn Fn(u32, u32) -> V3,
    flush: bool,
) -> Result<Solid, String> {
    let mut out = Solid { s: s.s.clone(), ..Default::default() };
    let mut name: Map<u32, u32> = Default::default();
    let mut top: Vec<V3> = vec![];
    let mut low: Vec<V3> = vec![];
    let mine: Vec<usize> = (0..s.t.len()).filter(|i| group[*i] == g).collect();
    let depth = mine.iter().filter_map(|i| tight(*i)).fold(t, f64::min);
    let mut back: Map<u32, u32> = Default::default();
    for &i in &mine {
        let q = s.t[i].map(|x| {
            *name.entry(x).or_insert_with(|| {
                let p = s.v[x as usize];
                let n = normal(x, face[i]);
                let mut b = p - n * depth;
                // next to an opening, end flush with it
                for k in at[x as usize].iter().filter(|_| flush) {
                    if open.contains(&face[*k as usize]) {
                        let m = normal(x, face[*k as usize]);
                        let along = m - n * m.dot(n);
                        if along.len() > 0.05 {
                            b = b - along * ((b - p).dot(m) / along.dot(along));
                            break;
                        }
                    }
                }
                top.push(p + n * 0.02);
                low.push(b);
                top.len() as u32 - 1
            })
        });
        out.t.push(q);
        out.f.push(s.f[i]);
        let f = *back.entry(s.f[i]).or_insert_with(|| {
            let c = s.t[i].iter().fold(ZERO, |a, x| a + s.v[*x as usize]) * (1. / 3.);
            let q = s.s[s.f[i] as usize];
            let up = q.dist(c).map_or(1., |d| if d.1.dot(s.normal(i)) < 0. { -1. } else { 1. });
            out.s.push(match q {
                Surf::Plane { n, d } => Surf::Plane { n: -n, d: depth - d },
                Surf::Cyl { o, a, r } => Surf::Cyl { o, a, r: r - up * depth },
                Surf::Sphere { o, r } => Surf::Sphere { o, r: r - up * depth },
                Surf::Torus { o, a, big, r } => Surf::Torus { o, a, big, r: r - up * depth },
                Surf::Cone { o, a, s, c } => Surf::Cone { o: o + a * (up * depth / s), a, s, c },
                Surf::Free(_) => Surf::free(),
            });
            out.s.len() as u32 - 1
        });
        out.t.push([q[0], q[2], q[1]].map(|x| x | BACK));
        out.f.push(f);
        for j in 0..3 {
            if group[side[i][j] as usize] != g {
                let (a, b) = (q[j], q[(j + 1) % 3]);
                out.s.push(Surf::free());
                let k = out.s.len() as u32 - 1;
                out.t.extend([[b, a, a | BACK], [b, a | BACK, b | BACK]]);
                out.f.extend([k, k]);
            }
        }
    }
    let n = top.len() as u32;
    for q in &mut out.t {
        *q = q.map(|x| if x & BACK != 0 { (x & !BACK) + n } else { x });
    }
    out.v = top.into_iter().chain(low).map(snap).collect();
    for &i in &mine {
        let q = s.t[i].map(|x| out.v[(name[&x] + n) as usize]);
        let m = (q[1] - q[0]).cross(q[2] - q[0]);
        if m.dot(s.normal(i)) < 0. && m.len() > 1e-3 * s.normal(i).len() {
            return Err("a face folds over".into());
        }
    }
    if !out.is_closed() || out.volume6() <= 0. {
        return Err("a face folds over".into());
    }
    Ok(out)
}
const EMPTY: &str = "nothing left";
const BACK: u32 = 1 << 31;

/// The path without the points that lie within e of a straight line.
fn thinned(p: &[V3], e: f64) -> Vec<V3> {
    let (a, b) = (p[0], p[p.len() - 1]);
    let d = (b - a).unit();
    let off = |q: &V3| if (b - a).len() < 1e-6 { (*q - a).len() } else { (*q - a).cross(d).len() };
    let far = (1..p.len() - 1).max_by(|i, j| off(&p[*i]).total_cmp(&off(&p[*j])));
    match far.filter(|i| off(&p[*i]) > e) {
        None => vec![a, b],
        Some(i) => {
            let mut l = thinned(&p[..=i], e);
            l.pop();
            l.extend(thinned(&p[i..], e));
            l
        }
    }
}
